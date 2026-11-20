import OpenAI, { AzureOpenAI } from "openai";
import type {
  LLMProvider,
  ModelInfo,
  ProviderCapabilities,
  ProviderId,
  ProviderTarget,
  StreamEvent,
  StreamRequest,
  StructuredRequest,
  Usage,
} from "../types";
import { classifyError, failureSentence, ProviderError } from "../errors";
import { jsonPromptSuffix, parseStructuredText, toJsonSchema } from "../json";

type StructuredMode = "json_schema" | "json_object";

interface Flavor {
  id: ProviderId;
  /** Native structured-output mechanism to try first. */
  mode: StructuredMode;
  /** OpenAI proper (and Azure) require max_completion_tokens on current models. */
  tokenParam: "max_completion_tokens" | "max_tokens";
}

const FLAVORS: Record<"OPENAI" | "AZURE_OPENAI" | "OPENROUTER" | "OLLAMA", Flavor> = {
  OPENAI: { id: "OPENAI", mode: "json_schema", tokenParam: "max_completion_tokens" },
  AZURE_OPENAI: { id: "AZURE_OPENAI", mode: "json_schema", tokenParam: "max_completion_tokens" },
  OPENROUTER: { id: "OPENROUTER", mode: "json_schema", tokenParam: "max_tokens" },
  // Ollama / self-hosted OpenAI-compatible servers: JSON mode + schema in the prompt.
  OLLAMA: { id: "OLLAMA", mode: "json_object", tokenParam: "max_tokens" },
};

const DEFAULT_TIMEOUT_MS = 60_000;

function looksLikeUnsupportedFormat(e: ProviderError): boolean {
  return (
    e.kind === "bad_request" &&
    /response_format|json_schema|structured|json mode|not support/i.test(e.message)
  );
}

/**
 * One adapter for every OpenAI-protocol backend: OpenAI, Azure OpenAI,
 * OpenRouter and Ollama / OpenAI-compatible endpoints. Retries are disabled in
 * the SDK on purpose: the orchestrator owns retry and fallback policy.
 */
export class OpenAICompatibleProvider implements LLMProvider {
  readonly id: ProviderId;
  readonly capabilities: ProviderCapabilities;
  private readonly client: OpenAI;
  private readonly flavor: Flavor;
  private readonly secrets: (string | undefined)[];
  private readonly deployment?: string | null;

  constructor(target: ProviderTarget) {
    const flavor = FLAVORS[target.providerId as keyof typeof FLAVORS];
    if (!flavor) throw new Error(`Not an OpenAI-compatible provider: ${target.providerId}`);
    this.flavor = flavor;
    this.id = flavor.id;
    this.deployment = target.deployment;
    const apiKey = target.credentials.apiKey;
    this.secrets = [apiKey];
    const timeout = target.timeoutMs ?? DEFAULT_TIMEOUT_MS;

    if (flavor.id === "AZURE_OPENAI") {
      if (!target.endpoint) throw new Error("Azure OpenAI requires an endpoint");
      this.client = new AzureOpenAI({
        endpoint: target.endpoint,
        apiKey,
        apiVersion: target.apiVersion ?? undefined,
        deployment: target.deployment ?? undefined,
        timeout,
        maxRetries: 0,
      });
    } else if (flavor.id === "OPENROUTER") {
      this.client = new OpenAI({
        apiKey,
        baseURL: target.baseUrl || "https://openrouter.ai/api/v1",
        timeout,
        maxRetries: 0,
      });
    } else if (flavor.id === "OLLAMA") {
      if (!target.baseUrl) throw new Error("Ollama / OpenAI-compatible requires a base URL");
      const root = target.baseUrl.replace(/\/+$/, "");
      this.client = new OpenAI({
        apiKey: apiKey || "not-needed",
        baseURL: root.endsWith("/v1") ? root : `${root}/v1`,
        timeout,
        maxRetries: 0,
      });
    } else {
      this.client = new OpenAI({
        apiKey,
        baseURL: target.baseUrl || undefined,
        timeout,
        maxRetries: 0,
      });
    }
    this.capabilities = {
      structuredOutput: true,
      streaming: true,
      // OpenAI/Azure cache long prompt prefixes automatically; there is no flag to set.
      promptCaching: flavor.id === "OPENAI" || flavor.id === "AZURE_OPENAI",
    };
  }

  async listModels(): Promise<ModelInfo[]> {
    try {
      const out: ModelInfo[] = [];
      for await (const m of this.client.models.list()) out.push({ id: m.id });
      out.sort((a, b) => a.id.localeCompare(b.id));
      return out;
    } catch (e) {
      // Azure lists base models, not deployments: surface the configured deployment instead.
      if (this.id === "AZURE_OPENAI" && this.deployment) return [{ id: this.deployment }];
      throw classifyError(this.id, e, this.secrets);
    }
  }

  async testConnection() {
    const started = Date.now();
    try {
      if (this.id === "AZURE_OPENAI" && this.deployment) {
        // Listing doesn't prove the deployment exists, so make a 1-token call.
        await this.client.chat.completions.create({
          model: this.deployment,
          messages: [{ role: "user", content: "ping" }],
          [this.flavor.tokenParam]: 16,
        } as OpenAI.Chat.ChatCompletionCreateParamsNonStreaming);
      } else {
        await this.client.models.list();
      }
      return { ok: true, latencyMs: Date.now() - started };
    } catch (e) {
      const err = classifyError(this.id, e, this.secrets);
      return { ok: false, error: failureSentence(err), latencyMs: Date.now() - started };
    }
  }

  private async complete(
    req: StructuredRequest<unknown>,
    mode: StructuredMode | "prompt_only",
    jsonSchema: Record<string, unknown>
  ) {
    const system = mode === "json_schema" ? req.system : req.system + jsonPromptSuffix(jsonSchema);
    const params: Record<string, unknown> = {
      model: req.model,
      messages: [{ role: "system", content: system }, ...req.messages],
    };
    if (req.temperature !== undefined) params.temperature = req.temperature;
    if (req.maxTokens !== undefined) params[this.flavor.tokenParam] = req.maxTokens;
    if (mode === "json_schema") {
      params.response_format = {
        type: "json_schema",
        json_schema: { name: req.schemaName ?? "output", schema: jsonSchema, strict: false },
      };
    } else if (mode === "json_object") {
      params.response_format = { type: "json_object" };
    }
    try {
      return await this.client.chat.completions.create(
        params as unknown as OpenAI.Chat.ChatCompletionCreateParamsNonStreaming,
        { signal: req.signal }
      );
    } catch (e) {
      throw classifyError(this.id, e, this.secrets);
    }
  }

  async generateStructured<T>(req: StructuredRequest<T>): Promise<{ data: T; usage: Usage }> {
    const jsonSchema = toJsonSchema(req.schema);
    let res;
    try {
      res = await this.complete(req, this.flavor.mode, jsonSchema);
    } catch (e) {
      // The backend/model rejected native structured output: degrade to strict JSON prompting.
      if (e instanceof ProviderError && looksLikeUnsupportedFormat(e)) {
        res = await this.complete(req, "prompt_only", jsonSchema);
      } else {
        throw e;
      }
    }
    const text = res.choices[0]?.message?.content ?? "";
    const data = parseStructuredText(req.schema, text);
    return {
      data,
      usage: {
        inputTokens: res.usage?.prompt_tokens ?? 0,
        outputTokens: res.usage?.completion_tokens ?? 0,
      },
    };
  }

  async *stream(req: StreamRequest): AsyncIterable<StreamEvent> {
    try {
      const params: Record<string, unknown> = {
        model: req.model,
        stream: true,
        stream_options: { include_usage: true },
        messages: [{ role: "system", content: req.system }, ...req.messages],
      };
      if (req.temperature !== undefined) params.temperature = req.temperature;
      if (req.maxTokens !== undefined) params[this.flavor.tokenParam] = req.maxTokens;
      const stream = (await this.client.chat.completions.create(
        params as unknown as OpenAI.Chat.ChatCompletionCreateParamsStreaming,
        { signal: req.signal }
      )) as AsyncIterable<OpenAI.Chat.ChatCompletionChunk>;
      for await (const chunk of stream) {
        const text = chunk.choices[0]?.delta?.content;
        if (text) yield { type: "text", text };
        if (chunk.usage) {
          yield {
            type: "usage",
            usage: {
              inputTokens: chunk.usage.prompt_tokens ?? 0,
              outputTokens: chunk.usage.completion_tokens ?? 0,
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
