import type { LLMProvider, ProviderId, ProviderTarget } from "../types";
import { AnthropicProvider } from "./anthropic";
import { BedrockProvider } from "./bedrock";
import { GeminiProvider } from "./gemini";
import { MockProvider } from "./mock";
import { OpenAICompatibleProvider } from "./openai-compatible";

/** Builds the adapter for a provider target. The only place adapters are instantiated. */
export function createProvider(target: ProviderTarget): LLMProvider {
  switch (target.providerId) {
    case "ANTHROPIC":
      return new AnthropicProvider(target);
    case "GEMINI":
      return new GeminiProvider(target);
    case "BEDROCK":
      return new BedrockProvider(target);
    case "OPENAI":
    case "AZURE_OPENAI":
    case "OPENROUTER":
    case "OLLAMA":
      return new OpenAICompatibleProvider(target);
    case "MOCK":
      return new MockProvider();
    default: {
      const never: never = target.providerId;
      throw new Error(`Unknown provider: ${String(never)}`);
    }
  }
}

export const PROVIDER_LABELS: Record<ProviderId, string> = {
  ANTHROPIC: "Anthropic",
  OPENAI: "OpenAI",
  GEMINI: "Google Gemini",
  AZURE_OPENAI: "Azure OpenAI",
  BEDROCK: "AWS Bedrock",
  OPENROUTER: "OpenRouter",
  OLLAMA: "Ollama / OpenAI-compatible",
  MOCK: "Mock (development)",
};

export { MockProvider, registerMockFixture } from "./mock";
