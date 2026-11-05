/**
 * The words for a fixed date the plan has to be ready for, the same on Step 5, Step 6, the dashboard and in every export.
 * Pure.
 *
 * Two different problems, never mixed up:
 *  - the PREPARATION is late (RED): it finishes after Event Day 1;
 *  - the preparation is in time but the CONTINGENCY does not fully fit (AMBER): the plan is ready, with less room for delay
 *    than the buffer asks for.
 */
export const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export function eventAtRiskText(lateDays: number): string {
  return `Event at risk: preparation finishes ${plural(lateDays, "working day")} after Event Day 1.`;
}

export function contingencyShortText(c: {
  spareDays: number;
  neededDays: number;
  shortDays: number;
}): string {
  return `Ready in time with ${plural(c.spareDays, "working day")} to spare, but the contingency needs ${c.neededDays}. Short by ${c.shortDays}.`;
}

/**
 * What a plan is measured against, in words: the event dates for a fixed-date event (it has no finish target, so a
 * "requested finish" is never shown), otherwise the requested finish. `fmt` formats a day.
 */
export function targetText(
  t: {
    event: { start: string; finish: string } | null;
    requestedFinish: string | null;
  },
  fmt: (day: string) => string
): string {
  if (t.event)
    return t.event.start === t.event.finish
      ? `event ${fmt(t.event.start)}`
      : `event ${fmt(t.event.start)} to ${fmt(t.event.finish)}`;
  return `requested ${t.requestedFinish ? fmt(t.requestedFinish) : "-"}`;
}

/** What is wrong when a fixed date does not fit: the late-preparation sentence or the short-contingency sentence. */
export function fixedDateProblemText(f: {
  bareFits: boolean;
  preparationLateDays: number;
  spareDays: number;
  contingencyDays: number;
  contingencyShortDays: number;
}): string {
  return f.bareFits
    ? contingencyShortText({
        spareDays: f.spareDays,
        neededDays: f.contingencyDays,
        shortDays: f.contingencyShortDays,
      })
    : eventAtRiskText(f.preparationLateDays);
}

export type FeasibilityState = "ok" | "contingency" | "late";

/** Which of the three cases a plan is in, from its feasibility numbers. */
export function feasibilityState(f: { fits: boolean; bareFits: boolean }): FeasibilityState {
  return !f.bareFits ? "late" : f.fits ? "ok" : "contingency";
}

/** The preparation count of a fixed event: what is needed up to Go-Live Approval against what is there before Event Day 1. */
export interface PreparationCount {
  neededDays: number;
  neededWithContingencyDays: number;
  availableDays: number;
}

/** The numbers, in one sentence. The same on Step 5, Step 6, the dashboard and every export. */
export function preparationCountText(p: PreparationCount): string {
  const counts = `The preparation needs ${plural(p.neededDays, "working day")} (${p.neededWithContingencyDays} with the contingency); ${p.availableDays} are available before Event Day 1.`;
  const ready = readyInTimeText(p);
  return ready ? `${counts} ${ready}` : counts;
}

/**
 * The GREEN wording: both spare figures, before and after the contingency. Null unless the preparation AND the whole
 * contingency fit (late is RED and a short contingency is AMBER; they have their own sentences).
 */
export function readyInTimeText(p: PreparationCount): string | null {
  const spare = p.availableDays - p.neededDays;
  const after = p.availableDays - p.neededWithContingencyDays;
  if (spare < 0 || after < 0) return null;
  return `Ready in time: ${plural(spare, "working day")} spare, ${after} after contingency.`;
}

/** What those numbers measure, so nobody reads them as the length of the whole project. */
export const PREPARATION_COUNT_EXPLAINED =
  "Counted from the earliest start (or from today, if that day has passed) to the day before Event Day 1, up to Go-Live Approval. The event days and the work after them (closing, survey, settlement) are not counted.";

/**
 * The note shown when the earliest start has passed: work cannot begin in the past, so everything is counted from today.
 * `fmt` formats a day for the reader (each screen has its own).
 */
export function startPassedText(
  earliestStart: string,
  countedFrom: string,
  fmt: (d: string) => string = (d) => d
): string {
  return `The earliest start (${fmt(earliestStart)}) has passed, so work is counted from today (${fmt(countedFrom)}).`;
}
