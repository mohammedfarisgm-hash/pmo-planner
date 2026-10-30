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
  "Counted from the earliest start to the day before Event Day 1, up to Go-Live Approval. The event days and the work after them (closing, survey, settlement) are not counted.";
