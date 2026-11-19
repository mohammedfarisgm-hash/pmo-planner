import { defineConfig, devices } from "@playwright/test";
import { PROVIDER_ENV_VARS } from "./tests/helpers/clear-provider-env";

/**
 * The production smoke test: a NORMAL production build (`next build`, no E2E marker), served by `next start` on port 3100,
 * with the test-only switches set in its environment on purpose. It proves what the unit tests can only argue: a real
 * production server refuses them (the red banners), uses the real date, and still works. Run by `npm run ci` after the
 * browser tests (which use the separate, marked E2E build); `npm run test:prod-smoke` runs it alone (build first).
 */
export default defineConfig({
  testDir: "./tests/prod",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: "list",
  // Its own folder: this run comes after the browser tests in `npm run ci`, and Playwright empties the folder it writes
  // to, so the default one would lose what a failed (or retried) browser test left to look at.
  outputDir: "test-results/prod-smoke",
  use: { baseURL: "http://localhost:3100" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "npx next start -p 3100 > exports/prod-smoke-server.log 2>&1",
    url: "http://localhost:3100/login",
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      ...Object.fromEntries(PROVIDER_ENV_VARS.map((n) => [n, ""])),
      // Auth.js redirects to AUTH_URL after signing in: it must be this server, not the one in .env (port 3000).
      AUTH_URL: "http://localhost:3100",
      // Switches that exist only for tests, set where they must NOT work.
      APP_E2E: "1",
      APP_FIXED_TODAY: "2027-04-12",
      AI_DEFAULT_PROVIDER: "none",
    },
  },
});
