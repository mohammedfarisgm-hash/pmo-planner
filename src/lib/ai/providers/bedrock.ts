import {
  BedrockRuntimeClient,
  ConverseCommand,
  ConverseStreamCommand,
  type ConverseCommandInput,
} from "@aws-sdk/client-bedrock-runtime";
import {
  BedrockClient,
  ListFoundationModelsCommand,
  ListInferenceProfilesCommand,
} from "@aws-sdk/client-bedrock";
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
import { jsonPromptSuffix, parseStructuredText, toJsonSchema, validateOutput } from "../json";

const TOOL_NAME = "submit_result";
const DEFAULT_TIMEOUT_MS = 60_000;

/**
 * AWS Bedrock via the Converse API (one request shape for every model family).
 * Structured output uses a forced tool call. Not every Bedrock model supports
 * tool use; when the service rejects it we degrade to strict JSON prompting.
 */
export class BedrockProvider implements LLMProvider {
  readonly id = "BEDROCK" as const;
  readonly capabilities: ProviderCapabilities = {
    structuredOutput: true,
    streaming: true,
    promptCaching: true,
  };
  private readonly runtime: BedrockRuntimeClient;
  private readonly control: BedrockClient;
  private readonly secrets: (string | undefined)[];

  constructor(target: ProviderTarget) {
    if (!target.region) throw new Error("Bedrock requires an AWS region");
    const { accessKeyId, secretAccessKey, sessionToken } = target.credentials;
    this.secrets = [accessKeyId, secretAccessKey, sessionToken];
    const config = {
      region: target.region,
      maxAttempts: 1,
      requestHandler: { requestTimeout: target.timeoutMs ?? DEFAULT_TIMEOUT_MS },
      // When no keys are stored, fall back to the default AWS credential chain (IAM role etc.).
      ...(accessKeyId && secretAccessKey
        ? { credentials: { accessKeyId, secretAccessKey, sessionToken } }
        : {}),
    };
    this.runtime = new BedrockRuntimeClient(config);
    this.control = new BedrockClient(config);
  }

  async listModels(): Promise<ModelInfo[]> {
    try {
      const out = new Map<string, ModelInfo>();
      const models = await this.control.send(
        new ListFoundationModelsCommand({ byOutputModality: "TEXT" })
      );
      for (const m of models.modelSummaries ?? []) {
        if (m.modelId) out.set(m.modelId, { id: m.modelId, name: m.modelName });
      }
      // Newer models are only invocable through inference profiles (cross-region IDs).
      try {
        const profiles = await this.control.send(new ListInferenceProfilesCommand({}));
        for (const p of profiles.inferenceProfileSummaries ?? []) {
          if (p.inferenceProfileId) {
            out.set(p.inferenceProfileId, {
              id: p.inferenceProfileId,
              name: p.inferenceProfileName,
            });
          }
        }
      } catch {
        /* profiles are optional */
      }
      return [...out.values()].sort((a, b) => a.id.localeCompare(b.id));
    } catch (e) {
      throw classifyError(this.id, e, this.secrets);
    }
  }

  async testConnection() {
    const started = Date.now();
    try {
      await this.control.send(new ListFoundationModelsCommand({ byOutputModality: "TEXT" }));
      return { ok: true, latencyMs: Date.now() - started };
    } catch (e) {
      const err = classifyError(this.id, e, this.secrets);
      return { ok: false, error: failureSentence(err), latencyMs: Date.now() - started };
    }
  }

  private baseInput(req: {
    system: string;
    messages: { role: "user" | "assistant"; content: string }[];
    model: string;
    temperature?: number;
    maxTokens?: number;
    cacheSystem?: boolean;
  }): ConverseCommandInput {
    return {
      modelId: req.model,
      system: [
        { text: req.system },
        ...(req.cacheSystem ? [{ cachePoint: { type: "default" as const } }] : []),
      ],
      messages: req.messages.map((m) => ({ role: m.role, content: [{ text: m.content }] })),
      inferenceConfig: {
        ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
        ...(req.maxTokens !== undefined ? { maxTokens: req.maxTokens } : {}),
      },
    };
  }

  async generateStructured<T>(req: StructuredRequest<T>): Promise<{ data: T; usage: Usage }> {
    const jsonSchema = toJsonSchema(req.schema);
    const wrapped = jsonSchema.type !== "object";
    const toolSchema = wrapped
      ? { type: "object", properties: { result: jsonSchema }, required: ["result"] }
      : jsonSchema;
    const input = this.baseInput(req);
    try {
      let res;
      try {
        res = await this.runtime.send(
          new ConverseCommand({
            ...input,
            toolConfig: {
              tools: [
                {
                  toolSpec: {
                    name: TOOL_NAME,
                    description: "Submit the final structured result.",
                    inputSchema: { json: toolSchema as never },
                  },
                },
              ],
              toolChoice: { tool: { name: TOOL_NAME } },
            },
          }),
          { abortSignal: req.signal }
        );
      } catch (e) {
        const msg = (e as Error).message ?? "";
        if (/tool/i.test(msg) && /support|choice|not available/i.test(msg)) {
          const fallback = await this.runtime.send(
            new ConverseCommand({
              ...input,
              system: [{ text: req.system + jsonPromptSuffix(jsonSchema) }],
            }),
            { abortSignal: req.signal }
          );
          const text = fallback.output?.message?.content?.map((c) => c.text ?? "").join("") ?? "";
          return {
            data: parseStructuredText(req.schema, text),
            usage: {
              inputTokens: fallback.usage?.inputTokens ?? 0,
              outputTokens: fallback.usage?.outputTokens ?? 0,
            },
          };
        }
        throw e;
      }
      const toolUse = res.output?.message?.content?.find((c) => c.toolUse)?.toolUse;
      const raw = toolUse?.input as unknown;
      const value = wrapped ? (raw as { result?: unknown } | undefined)?.result : raw;
      const data = validateOutput(req.schema, value, JSON.stringify(raw ?? null));
      return {
        data,
        usage: {
          inputTokens: res.usage?.inputTokens ?? 0,
          outputTokens: res.usage?.outputTokens ?? 0,
        },
      };
    } catch (e) {
      if (e instanceof Error && e.name === "AIValidationError") throw e;
      throw classifyError(this.id, e, this.secrets);
    }
  }

  async *stream(req: StreamRequest): AsyncIterable<StreamEvent> {
    try {
      const res = await this.runtime.send(new ConverseStreamCommand(this.baseInput(req)), {
        abortSignal: req.signal,
      });
      for await (const ev of res.stream ?? []) {
        const text = ev.contentBlockDelta?.delta?.text;
        if (text) yield { type: "text", text };
        if (ev.metadata?.usage) {
          yield {
            type: "usage",
            usage: {
              inputTokens: ev.metadata.usage.inputTokens ?? 0,
              outputTokens: ev.metadata.usage.outputTokens ?? 0,
            },
          };
        }
      }
      yield { type: "done" };
    } catch (e) {
      throw classifyError(this.id, e, this.secrets);
    }
  }
}
