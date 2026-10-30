/**
 * The app's notion of "today", in one place, so everything that depends on it (the today line, overdue
 * lists, the Schedule Performance Index, RAG status, forecasts) can be made deterministic in tests.
 *
 * Pure functions elsewhere take `today: Day` as a parameter and never call this. Only services and
 * pages call `todayDay()` once and pass the value down.
 *
 * Order of precedence:
 *  1. a clock installed with `setClock` (unit and integration tests),
 *  2. the `APP_FIXED_TODAY` environment variable (`YYYY-MM-DD`; used by the Playwright dev server) — honoured ONLY in
 *     test mode (`APP_E2E=1`, which only playwright.config.ts sets, or under Vitest) and never in production,
 *  3. the real date in UTC.
 *
 * A fixed date must never reach a developer's or a customer's server: a stray `APP_FIXED_TODAY` is IGNORED outside test
 * mode (`strayFixedClock()` reports it so the app can show a warning), and `fixToday`/`setClock` throw outside it.
 */
export type Day = string;

const DAY = /^\d{4}-\d{2}-\d{2}$/;

let override: (() => Date) | null = null;

/** True only in test runs: under Vitest, or on the Playwright dev server (`APP_E2E=1`); never in production. */
export function testClockAllowed(): boolean {
  if (process.env.NODE_ENV === "production") return false;
  return !!process.env.VITEST || process.env.APP_E2E === "1";
}

/** A fixed date is configured but test mode is off: it is ignored, and the app says so in a banner. */
export function strayFixedClock(): string | null {
  const fixed = process.env.APP_FIXED_TODAY;
  return fixed && !testClockAllowed() ? fixed : null;
}

function assertTestMode() {
  if (!testClockAllowed())
    throw new Error("A fixed clock can only be installed in test mode (Vitest or APP_E2E=1).");
}

/** Installs a clock (a function returning "now"), or removes it with `null`. Returns the previous one. */
export function setClock(clock: (() => Date) | null): (() => Date) | null {
  if (clock) assertTestMode();
  const prev = override;
  override = clock;
  return prev;
}

/** Fixes "today" to a calendar day for the duration of a test. Call `resetClock()` afterwards. */
export function fixToday(day: Day): void {
  assertTestMode();
  if (!DAY.test(day) || Number.isNaN(Date.parse(`${day}T00:00:00Z`)))
    throw new Error(`"${day}" is not a date in YYYY-MM-DD form`);
  override = () => new Date(`${day}T12:00:00.000Z`);
}

export function resetClock(): void {
  override = null;
}

/** Today's calendar day, `YYYY-MM-DD`, in UTC (days are never converted through local time). */
export function todayDay(): Day {
  if (override) return override().toISOString().slice(0, 10);
  const fixed = process.env.APP_FIXED_TODAY;
  if (fixed && DAY.test(fixed) && testClockAllowed()) return fixed;
  return new Date().toISOString().slice(0, 10);
}
