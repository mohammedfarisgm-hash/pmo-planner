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
