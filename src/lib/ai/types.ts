import type { ZodType } from "zod";

export const PROVIDER_IDS = [
  "ANTHROPIC",
  "OPENAI",
  "GEMINI",
  "AZURE_OPENAI",
  "BEDROCK",
  "OPENROUTER",
  "OLLAMA",
  "MOCK",
] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

export const CAPABILITIES = [
  "CLARIFYING_QUESTIONS",
  "GENERATE_WBS",
  "SUGGEST_STAKEHOLDERS",
  "GENERATE_RACI",
  "GENERATE_RISKS",
  "GENERATE_COMM_PLAN",
  "ESTIMATE_FEASIBILITY",
  "REGENERATE_SECTION",
  "STATUS_SUMMARY",
  "TAILOR_TEMPLATE",
] as const;
export type CapabilityId = (typeof CAPABILITIES)[number];

export interface Msg {
  role: "user" | "assistant";
  content: string;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
}

export interface ModelInfo {
  id: string;
  name?: string;
  contextTokens?: number;
}

export interface ProviderCapabilities {
  structuredOutput: boolean;
  streaming: boolean;
  promptCaching: boolean;
  maxContextTokens?: number;
}

export interface StructuredRequest<T> {
  system: string;
  messages: Msg[];
  /** Output schema. Prefer `.nullable()` over `.optional()` so strict structured-output modes accept it. */
  schema: ZodType<T>;
  schemaName?: string;
  model: string;
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
  /** Mark the system prompt cacheable when the provider supports prompt caching. */
  cacheSystem?: boolean;
  /** Capability id, used only by the Mock provider to pick a fixture. */
  capability?: CapabilityId;
}

export interface StreamRequest {
  system: string;
  messages: Msg[];
  model: string;
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
}

export type StreamEvent =
  { type: "text"; text: string } | { type: "usage"; usage: Usage } | { type: "done" };

export interface LLMProvider {
  id: ProviderId;
  capabilities: ProviderCapabilities;
  listModels(): Promise<ModelInfo[]>;
  testConnection(): Promise<{ ok: boolean; error?: string; latencyMs: number }>;
  generateStructured<T>(req: StructuredRequest<T>): Promise<{ data: T; usage: Usage }>;
  stream(req: StreamRequest): AsyncIterable<StreamEvent>;
}

/** Decrypted credentials (only ever held in server memory). */
export interface Credentials {
  apiKey?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  sessionToken?: string;
}

/** Everything needed to construct a provider adapter. */
export interface ProviderTarget {
  providerId: ProviderId;
  credentials: Credentials;
  baseUrl?: string | null;
  endpoint?: string | null;
  region?: string | null;
  deployment?: string | null;
  apiVersion?: string | null;
  timeoutMs?: number | null;
}
