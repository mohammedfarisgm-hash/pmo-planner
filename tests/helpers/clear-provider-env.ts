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
// The list lives in a JSON file so that scripts/e2e-server.mjs (plain JavaScript) blanks exactly the same variables.
import names from "./provider-env-vars.json";
export const PROVIDER_ENV_VARS: readonly string[] = names;

// Blank, not deleted: Prisma (and dotenv) re-read .env on import and fill in any variable that is
// undefined, but never overwrite one that is defined, even as an empty string. The app treats blank as unset.
for (const name of PROVIDER_ENV_VARS) process.env[name] = "";
// Same default the unit setup applies; keeps behaviour identical with or without a local .env.
process.env.AI_DEFAULT_PROVIDER = "MOCK";
