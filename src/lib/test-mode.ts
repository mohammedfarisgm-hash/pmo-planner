/**
 * Test mode: the only place that decides whether a TEST-ONLY switch may take effect.
 *
 * It is on under Vitest and on the Playwright server (`APP_E2E=1`, set only by `playwright.config.ts`), and it is
 * NEVER on in production, whatever else is set. Switches that exist only for tests (`APP_FIXED_TODAY`, a fixed clock;
 * `AI_DEFAULT_PROVIDER=none`, no AI provider; the Mock AI provider as a fallback) use it, and are refused loudly when they
 * show up outside it, so a dev or production server that inherits one from the environment cannot silently run with it.
 *
 * "Production" is decided once, here (`decideProduction`), and `NODE_ENV` is not enough for it: Next compiles
 * `process.env.NODE_ENV` into a literal "production" in EVERY `next build`, and `next start` forces it at run time. So a
 * production build cannot be made test-capable by an environment variable. The browser tests still have to run on a
 * compiled build (no on-demand route compilation, so their timings do not depend on a dev server), and for that there is
 * one explicit, narrow exception: a build made with `PMO_E2E_BUILD=1` (`next.config.ts` writes that into the bundle at
 * build time, and no other build has it) that is run with a RUNTIME `NODE_ENV` other than production and `APP_E2E=1`
 * (`scripts/e2e-server.mjs`). Every other combination is production: a normal build with every switch set, an E2E build
 * started with `next start` (which forces production), an E2E build whose runtime says production.
 */
export interface ProductionInputs {
  /** `process.env.NODE_ENV` as the bundle sees it: a literal "production" in any `next build`. */
  compiledNodeEnv: string | undefined;
  /** The build was made with `PMO_E2E_BUILD=1` (compiled in). */
  e2eBuild: boolean;
  /** `NODE_ENV` as the running process has it (read at run time, not compiled in). */
  runtimeNodeEnv: string | undefined;
  /** `APP_E2E` of the running process. */
  appE2e: string | undefined;
}

export function decideProduction(i: ProductionInputs): boolean {
  if (i.compiledNodeEnv !== "production") return false; // development server, Vitest
  // A production build: only the marked E2E build, run by the E2E launcher, is allowed out of it.
  return !(
    i.e2eBuild &&
    i.appE2e === "1" &&
    i.runtimeNodeEnv !== undefined &&
    i.runtimeNodeEnv !== "production"
  );
}

// Compiled into the bundle by next.config.ts (`env`): "1" for the E2E build, "" for every other one.
const E2E_BUILD = process.env.PMO_E2E_BUILD === "1";
// A computed key: unlike `process.env.NODE_ENV`, it is not replaced by a literal at build time.
const runtimeNodeEnv = () =>
  (process.env as Record<string, string | undefined>)[["NODE", "ENV"].join("_")];

/** True when this is a production deployment: test-only switches are refused and the Mock AI provider is never used. */
export function isProduction(): boolean {
  return decideProduction({
    compiledNodeEnv: process.env.NODE_ENV,
    e2eBuild: E2E_BUILD,
    runtimeNodeEnv: runtimeNodeEnv(),
    appE2e: process.env.APP_E2E,
  });
}

export function isTestMode(): boolean {
  if (isProduction()) return false;
  return !!process.env.VITEST || process.env.APP_E2E === "1";
}
