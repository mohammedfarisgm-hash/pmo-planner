import { defineConfig, devices } from "@playwright/test";
import { PROVIDER_ENV_VARS } from "./tests/helpers/clear-provider-env";

/**
 * E2E tests always run against the Mock AI provider (see
 * src/lib/ai/providers/mock.ts) so they are deterministic and require no
 * API keys. Set AI_DEFAULT_PROVIDER=MOCK and a disposable test database via
 * PLAYWRIGHT_DATABASE_URL before running `npm run test:e2e`.
 *
 * Two ways to serve the app:
 * - `next dev` (the default, for local runs: nothing to build first), and
 * - the COMPILED build (`E2E_SERVER=build`, used by `npm run ci`): `PMO_E2E_BUILD=1 next build`, then
 *   `scripts/e2e-server.mjs`. No route is compiled on first request, so test timings do not depend on a dev server's
 *   compile queue. See src/lib/test-mode.ts for why only that one build may run the test-only switches.
 * The server's own log goes to exports/e2e-server.log and per-test durations to exports/e2e-results.json
 * (`npm run e2e:timings` prints them), so a slow or failing run can be looked at afterwards (docs/PROGRESS.md, issue 13).
 */
const compiled = process.env.E2E_SERVER === "build";
export default defineConfig({
  testDir: "./tests/e2e",
  // Snapshots the shared demo organization before the first test and fails the run if the tests did not leave it as they
  // found it (projects, templates and their uses, people, settings, library, calendars, AI configuration).
  globalSetup: "./tests/helpers/demo-guard.ts",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 1,
  workers: process.env.CI ? 1 : 2,
  reporter: [
    ["html", { open: "never" }],
    ["json", { outputFile: "exports/e2e-results.json" }],
  ],
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000",
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    command: compiled
      ? "node scripts/e2e-server.mjs > exports/e2e-server.log 2>&1"
      : "npm run dev -- -p 3000 > exports/e2e-server.log 2>&1",
    url: "http://localhost:3000",
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
    env: {
      // Blank every provider variable so a real key in the developer's .env is never used by E2E
      // (Next.js does not override variables that are already defined, even as empty strings).
      ...Object.fromEntries(PROVIDER_ENV_VARS.map((n) => [n, ""])),
      AI_DEFAULT_PROVIDER: "MOCK",
      // Many tests generate as the same demo user within a minute; the production default (10 per
      // user per minute) would make them fail each other. The limiter itself is covered by unit tests.
      AI_RATE_LIMIT_USER_PER_MIN: "1000",
      AI_RATE_LIMIT_ORG_PER_MIN: "1000",
      // The app's "today" (see src/lib/clock.ts) is fixed so overdue lists, the SPI, RAG and the Gantt
      // today marker are deterministic. A Monday inside the 2027 windows the tests seed.
      APP_FIXED_TODAY: "2027-04-12",
      // Test mode: the only thing that lets the app honour APP_FIXED_TODAY (src/lib/clock.ts).
      APP_E2E: "1",
    },
  },
});
