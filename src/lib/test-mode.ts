/**
 * Test mode: the only place that decides whether a TEST-ONLY switch may take effect.
 *
 * It is on under Vitest and on the Playwright dev server (`APP_E2E=1`, set only by `playwright.config.ts`), and it is
 * NEVER on in production, whatever else is set. Switches that exist only for tests (`APP_FIXED_TODAY`, a fixed clock;
 * `AI_DEFAULT_PROVIDER=none`, no AI provider) use it, and are refused loudly when they show up outside it, so a dev or
 * production server that inherits one from the environment cannot silently run with it.
 */
export function isTestMode(): boolean {
  if (process.env.NODE_ENV === "production") return false;
  return !!process.env.VITEST || process.env.APP_E2E === "1";
}
