/**
 * The app's notion of "today", in one place, so everything that depends on it (the today line, overdue
 * lists, the Schedule Performance Index, RAG status, forecasts) can be made deterministic in tests.
 *
 * Pure functions elsewhere take `today: Day` as a parameter and never call this. Only services and
 * pages call `todayDay()` once and pass the value down.
 *
 * Order of precedence:
 *  1. a clock installed with `setClock` (unit and integration tests),
 *  2. the `APP_FIXED_TODAY` environment variable (`YYYY-MM-DD`; used by the Playwright dev server),
 *  3. the real date in UTC.
 */
export type Day = string;

const DAY = /^\d{4}-\d{2}-\d{2}$/;

let override: (() => Date) | null = null;

/** Installs a clock (a function returning "now"), or removes it with `null`. Returns the previous one. */
export function setClock(clock: (() => Date) | null): (() => Date) | null {
  const prev = override;
  override = clock;
  return prev;
}

/** Fixes "today" to a calendar day for the duration of a test. Call `resetClock()` afterwards. */
export function fixToday(day: Day): void {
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
  if (fixed && DAY.test(fixed)) return fixed;
  return new Date().toISOString().slice(0, 10);
}
