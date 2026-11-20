import { GoogleGenAI } from "@google/genai";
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
import { parseStructuredText, toJsonSchema } from "../json";
import { sanitizeSchemaForGemini } from "./sanitize-for-gemini";

const DEFAULT_TIMEOUT_MS = 60_000;

function toContents(messages: { role: "user" | "assistant"; content: string }[]) {
  return messages.map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: m.content }],
  }));
}

/** Google Gemini: structured output via responseMimeType + responseJsonSchema. */
export class GeminiProvider implements LLMProvider {
  readonly id = "GEMINI" as const;
  readonly capabilities: ProviderCapabilities = {
    structuredOutput: true,
    streaming: true,
    // Gemini applies implicit caching automatically; there is no per-request switch.
    promptCaching: false,
  };
  private readonly ai: GoogleGenAI;
  private readonly secrets: (string | undefined)[];

  constructor(target: ProviderTarget) {
    this.secrets = [target.credentials.apiKey];
    this.ai = new GoogleGenAI({
      apiKey: target.credentials.apiKey,
      httpOptions: {
        timeout: target.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        ...(target.baseUrl ? { baseUrl: target.baseUrl } : {}),
      },
    });
  }

  async listModels(): Promise<ModelInfo[]> {
    try {
      const out: ModelInfo[] = [];
      const pager = await this.ai.models.list({ config: { pageSize: 100 } });
      for await (const m of pager) {
        if (!m.name) continue;
        // Only models that can generate text are useful here.
        if (m.supportedActions && !m.supportedActions.includes("generateContent")) continue;
        out.push({
          id: m.name.replace(/^models\//, ""),
          name: m.displayName ?? undefined,
          contextTokens: m.inputTokenLimit ?? undefined,
        });
      }
      return out;
    } catch (e) {
      throw classifyError(this.id, e, this.secrets);
    }
  }

  async testConnection() {
    const started = Date.now();
    try {
      await this.ai.models.list({ config: { pageSize: 1 } });
      return { ok: true, latencyMs: Date.now() - started };
    } catch (e) {
      const err = classifyError(this.id, e, this.secrets);
      return { ok: false, error: failureSentence(err), latencyMs: Date.now() - started };
    }
  }

  async generateStructured<T>(req: StructuredRequest<T>): Promise<{ data: T; usage: Usage }> {
    // Gemini rejects schemas with many bounds (HTTP 400); the response is still checked against the full Zod schema below.
    const jsonSchema = sanitizeSchemaForGemini(toJsonSchema(req.schema));
    let res;
    try {
      res = await this.ai.models.generateContent({
        model: req.model,
        contents: toContents(req.messages),
        config: {
          systemInstruction: req.system,
          responseMimeType: "application/json",
          responseJsonSchema: jsonSchema,
          ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
          ...(req.maxTokens !== undefined ? { maxOutputTokens: req.maxTokens } : {}),
          abortSignal: req.signal,
        },
      });
    } catch (e) {
      throw classifyError(this.id, e, this.secrets);
    }
    const data = parseStructuredText(req.schema, res.text ?? "");
    return {
      data,
      usage: {
        inputTokens: res.usageMetadata?.promptTokenCount ?? 0,
        outputTokens: res.usageMetadata?.candidatesTokenCount ?? 0,
      },
    };
  }

  async *stream(req: StreamRequest): AsyncIterable<StreamEvent> {
    try {
      const stream = await this.ai.models.generateContentStream({
        model: req.model,
        contents: toContents(req.messages),
        config: {
          systemInstruction: req.system,
          ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
          ...(req.maxTokens !== undefined ? { maxOutputTokens: req.maxTokens } : {}),
          abortSignal: req.signal,
        },
      });
      let last: { in: number; out: number } | undefined;
      for await (const chunk of stream) {
        if (chunk.text) yield { type: "text", text: chunk.text };
        if (chunk.usageMetadata) {
          last = {
            in: chunk.usageMetadata.promptTokenCount ?? 0,
            out: chunk.usageMetadata.candidatesTokenCount ?? 0,
          };
        }
      }
      if (last) yield { type: "usage", usage: { inputTokens: last.in, outputTokens: last.out } };
      yield { type: "done" };
    } catch (e) {
      throw classifyError(this.id, e, this.secrets);
    }
  }
}
