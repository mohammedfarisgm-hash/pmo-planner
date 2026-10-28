/**
 * Keeps unit and integration tests hermetic.
 *
 * A developer's local `.env` may hold a real provider key (used by
 * `npm run test:live`). Those variables would be picked up as "env-configured
 * providers" and tests would call the real API: slow, flaky, billable, and
 * wrong for tests that assert the no-provider behaviour. This file blanks
 * every provider variable after `.env` has been loaded. It is NOT used by the
 * live-test config, which is the one place real keys are wanted.
 */
export const PROVIDER_ENV_VARS = [
  "AI_DEFAULT_PROVIDER",
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_MODEL",
  "OPENAI_API_KEY",
  "OPENAI_MODEL",
  "GEMINI_API_KEY",
  "GEMINI_MODEL",
  "AZURE_OPENAI_ENDPOINT",
  "AZURE_OPENAI_API_KEY",
  "AZURE_OPENAI_DEPLOYMENT",
  "AZURE_OPENAI_API_VERSION",
  "AWS_REGION",
  "AWS_ACCESS_KEY_ID",
  "AWS_SECRET_ACCESS_KEY",
  "BEDROCK_MODEL",
  "OPENROUTER_API_KEY",
  "OPENROUTER_MODEL",
  "OLLAMA_BASE_URL",
  "OLLAMA_MODEL",
] as const;

// Blank, not deleted: Prisma (and dotenv) re-read .env on import and fill in any variable that is
// undefined, but never overwrite one that is defined, even as an empty string. The app treats blank as unset.
for (const name of PROVIDER_ENV_VARS) process.env[name] = "";
// Same default the unit setup applies; keeps behaviour identical with or without a local .env.
process.env.AI_DEFAULT_PROVIDER = "MOCK";
