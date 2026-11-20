import Anthropic from "@anthropic-ai/sdk";
import type {
  LLMProvider,
  ModelInfo,
  ProviderCapabilities,
  ProviderTarget,
  StreamEvent,
  StreamRequest,
  StructuredRequest,
  Usage,
} from "../types";
import { classifyError, failureSentence } from "../errors";
import { toJsonSchema, validateOutput } from "../json";

const TOOL_NAME = "submit_result";
const DEFAULT_TIMEOUT_MS = 60_000;
// The Messages API requires max_tokens; this is only a fallback when the org sets none.
const DEFAULT_MAX_TOKENS = 8192;

/** Anthropic: structured output via forced tool use; prompt caching via cache_control. */
export class AnthropicProvider implements LLMProvider {
  readonly id = "ANTHROPIC" as const;
  readonly capabilities: ProviderCapabilities = {
    structuredOutput: true,
    streaming: true,
    promptCaching: true,
  };
  private readonly client: Anthropic;
  private readonly secrets: (string | undefined)[];

  constructor(target: ProviderTarget) {
    this.secrets = [target.credentials.apiKey];
    this.client = new Anthropic({
      apiKey: target.credentials.apiKey,
      baseURL: target.baseUrl || undefined,
      timeout: target.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      maxRetries: 0,
    });
  }

  async listModels(): Promise<ModelInfo[]> {
    try {
      const out: ModelInfo[] = [];
      for await (const m of this.client.models.list({ limit: 100 })) {
        out.push({ id: m.id, name: m.display_name });
      }
      return out;
    } catch (e) {
      throw classifyError(this.id, e, this.secrets);
    }
  }

  async testConnection() {
    const started = Date.now();
    try {
      await this.client.models.list({ limit: 1 });
      return { ok: true, latencyMs: Date.now() - started };
    } catch (e) {
      const err = classifyError(this.id, e, this.secrets);
      return { ok: false, error: failureSentence(err), latencyMs: Date.now() - started };
    }
  }

  private systemBlocks(system: string, cache?: boolean) {
    return [
      {
        type: "text" as const,
        text: system,
        ...(cache ? { cache_control: { type: "ephemeral" as const } } : {}),
      },
    ];
  }

  async generateStructured<T>(req: StructuredRequest<T>): Promise<{ data: T; usage: Usage }> {
    const inputSchema = toJsonSchema(req.schema);
    // Tool input schemas must be objects; wrap arrays/primitives so any capability schema works.
    const wrapped = inputSchema.type !== "object";
    const toolSchema = wrapped
      ? { type: "object", properties: { result: inputSchema }, required: ["result"] }
      : inputSchema;
    try {
      const res = await this.client.messages.create(
        {
          model: req.model,
          max_tokens: req.maxTokens ?? DEFAULT_MAX_TOKENS,
          ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
          system: this.systemBlocks(req.system, req.cacheSystem),
          messages: req.messages,
          tools: [
            {
              name: TOOL_NAME,
              description: "Submit the final structured result.",
              input_schema: toolSchema as Anthropic.Tool.InputSchema,
            },
          ],
          tool_choice: { type: "tool", name: TOOL_NAME },
        },
        { signal: req.signal }
      );
      const block = res.content.find((b) => b.type === "tool_use");
      const raw = block && block.type === "tool_use" ? block.input : undefined;
      const value = wrapped ? (raw as { result?: unknown } | undefined)?.result : raw;
      const data = validateOutput(req.schema, value, JSON.stringify(raw ?? null));
      return {
        data,
        usage: { inputTokens: res.usage.input_tokens, outputTokens: res.usage.output_tokens },
      };
    } catch (e) {
      // AIValidationError passes through classifyError untouched only if it is ProviderError;
      // validation errors must reach the orchestrator as-is.
      if (e instanceof Error && e.name === "AIValidationError") throw e;
      throw classifyError(this.id, e, this.secrets);
    }
  }

  async *stream(req: StreamRequest): AsyncIterable<StreamEvent> {
    try {
      const s = this.client.messages.stream(
        {
          model: req.model,
          max_tokens: req.maxTokens ?? DEFAULT_MAX_TOKENS,
          ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
          system: req.system,
          messages: req.messages,
        },
        { signal: req.signal }
      );
      for await (const ev of s) {
        if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") {
          yield { type: "text", text: ev.delta.text };
        }
      }
      const final = await s.finalMessage();
      yield {
        type: "usage",
        usage: { inputTokens: final.usage.input_tokens, outputTokens: final.usage.output_tokens },
      };
      yield { type: "done" };
    } catch (e) {
      throw classifyError(this.id, e, this.secrets);
    }
  }
}
