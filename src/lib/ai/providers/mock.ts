import type {
  CapabilityId,
  LLMProvider,
  ModelInfo,
  ProviderCapabilities,
  StreamEvent,
  StreamRequest,
  StructuredRequest,
  Usage,
} from "../types";
import { toJsonSchema, validateOutput } from "../json";

/**
 * Deterministic fixtures, keyed by capability. Capability modules register a
 * fixture here (see `registerMockFixture`) so the Mock provider returns
 * realistic, schema-valid data for demos and E2E tests without any API key.
 */
const fixtures = new Map<CapabilityId, () => unknown>();

export function registerMockFixture(capability: CapabilityId, fixture: () => unknown) {
  fixtures.set(capability, fixture);
}

type JsonSchema = {
  type?: string | string[];
  enum?: unknown[];
  const?: unknown;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  anyOf?: JsonSchema[];
  oneOf?: JsonSchema[];
  minItems?: number;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  default?: unknown;
};

/** Smallest value that satisfies a JSON schema. Used when no fixture is registered. */
export function sampleFromSchema(s: JsonSchema): unknown {
  if (s.const !== undefined) return s.const;
  if (s.default !== undefined) return s.default;
  if (s.enum?.length) return s.enum[0];
  const alt = s.anyOf ?? s.oneOf;
  if (alt?.length) {
    const nonNull = alt.find((a) => a.type !== "null") ?? alt[0];
    return sampleFromSchema(nonNull);
  }
  const type = Array.isArray(s.type) ? (s.type.find((t) => t !== "null") ?? s.type[0]) : s.type;
  switch (type) {
    case "object": {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(s.properties ?? {})) out[k] = sampleFromSchema(v);
      return out;
    }
    case "array":
      return Array.from({ length: s.minItems ?? 1 }, () => sampleFromSchema(s.items ?? {}));
    case "integer":
    case "number":
      return Math.max(s.minimum ?? 1, Math.min(s.maximum ?? Infinity, 1));
    case "boolean":
      return true;
    case "null":
      return null;
    default:
      return "x".repeat(Math.max(s.minLength ?? 1, 1)).replace(/^x$/, "Mock text");
  }
}

function approxTokens(text: string) {
  return Math.max(1, Math.ceil(text.length / 4));
}

export class MockProvider implements LLMProvider {
  readonly id = "MOCK" as const;
  readonly capabilities: ProviderCapabilities = {
    structuredOutput: true,
    streaming: true,
    promptCaching: false,
  };

  async listModels(): Promise<ModelInfo[]> {
    return [{ id: "mock-default", name: "Mock (deterministic fixtures)" }];
  }

  async testConnection() {
    return { ok: true, latencyMs: 1 };
  }

  async generateStructured<T>(req: StructuredRequest<T>): Promise<{ data: T; usage: Usage }> {
    const fixture = req.capability ? fixtures.get(req.capability) : undefined;
    const value = fixture ? fixture() : sampleFromSchema(toJsonSchema(req.schema) as JsonSchema);
    const raw = JSON.stringify(value);
    const data = validateOutput(req.schema, value, raw);
    const inputText = req.system + req.messages.map((m) => m.content).join("");
    return {
      data,
      usage: { inputTokens: approxTokens(inputText), outputTokens: approxTokens(raw) },
    };
  }

  async *stream(req: StreamRequest): AsyncIterable<StreamEvent> {
    const text = "This is a deterministic response from the mock provider.";
    for (const word of text.split(" ")) yield { type: "text", text: word + " " };
    yield {
      type: "usage",
      usage: {
        inputTokens: approxTokens(req.system + req.messages.map((m) => m.content).join("")),
        outputTokens: approxTokens(text),
      },
    };
    yield { type: "done" };
  }
}
