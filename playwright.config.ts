import { defineConfig, devices } from "@playwright/test";
import { PROVIDER_ENV_VARS } from "./tests/helpers/clear-provider-env";

/**
 * E2E tests always run against the Mock AI provider (see
 * src/lib/ai/providers/mock.ts) so they are deterministic and require no
 * API keys. Set AI_DEFAULT_PROVIDER=MOCK and a disposable test database via
 * PLAYWRIGHT_DATABASE_URL before running `npm run test:e2e`.
 */
export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 1,
  workers: process.env.CI ? 1 : 2,
  reporter: "html",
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
    command: "npm run dev -- -p 3000",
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
