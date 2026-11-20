/**
 * The words for a fixed date the plan has to be ready for, the same on Step 5, Step 6, the dashboard and in every export.
 * Pure.
 *
 * Two different problems, never mixed up:
 *  - the PREPARATION is late (RED): it finishes after Event Day 1;
 *  - the preparation is in time but the CONTINGENCY does not fully fit (AMBER): the plan is ready, with less room for delay
 *    than the buffer asks for.
 *
 * Every sentence takes an optional labeller (`L`, src/lib/exports/lang.ts): without one the text is English, exactly as it
 * always was; an Arabic export passes its own and gets the same sentence in Arabic with the same figures.
 */
import { ENGLISH, countOf, type L } from "@/lib/exports/lang";

export const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export function eventAtRiskText(lateDays: number, L: L = ENGLISH): string {
  return L("Event at risk: preparation finishes {days} after Event Day 1.", {
    days: countOf(L, lateDays, "working day"),
  });
}

export function contingencyShortText(
  c: {
    spareDays: number;
    neededDays: number;
    shortDays: number;
  },
  L: L = ENGLISH
): string {
  return L(
    "Ready in time with {spare} to spare, but the contingency needs {needed}. Short by {short}.",
    {
      spare: countOf(L, c.spareDays, "working day"),
      needed: c.neededDays,
      short: c.shortDays,
    }
  );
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
  fmt: (day: string) => string,
  L: L = ENGLISH
): string {
  if (t.event)
    return t.event.start === t.event.finish
      ? L("event {date}", { date: fmt(t.event.start) })
      : L("event {start} to {finish}", {
          start: fmt(t.event.start),
          finish: fmt(t.event.finish),
        });
  return L("requested {date}", { date: t.requestedFinish ? fmt(t.requestedFinish) : "-" });
}

/** What is wrong when a fixed date does not fit: the late-preparation sentence or the short-contingency sentence. */
export function fixedDateProblemText(
  f: {
    bareFits: boolean;
    preparationLateDays: number;
    spareDays: number;
    contingencyDays: number;
    contingencyShortDays: number;
  },
  L: L = ENGLISH
): string {
  return f.bareFits
    ? contingencyShortText(
        {
          spareDays: f.spareDays,
          neededDays: f.contingencyDays,
          shortDays: f.contingencyShortDays,
        },
        L
      )
    : eventAtRiskText(f.preparationLateDays, L);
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
export function preparationCountText(p: PreparationCount, L: L = ENGLISH): string {
  const counts = L(
    "The preparation needs {needed} ({withc} with the contingency); {avail} are available before Event Day 1.",
    {
      needed: countOf(L, p.neededDays, "working day"),
      withc: p.neededWithContingencyDays,
      avail: p.availableDays,
    }
  );
  const ready = readyInTimeText(p, L);
  return ready ? `${counts} ${ready}` : counts;
}

/**
 * The GREEN wording: both spare figures, before and after the contingency. Null unless the preparation AND the whole
 * contingency fit (late is RED and a short contingency is AMBER; they have their own sentences).
 */
export function readyInTimeText(p: PreparationCount, L: L = ENGLISH): string | null {
  const spare = p.availableDays - p.neededDays;
  const after = p.availableDays - p.neededWithContingencyDays;
  if (spare < 0 || after < 0) return null;
  return L("Ready in time: {spare} spare, {after} after contingency.", {
    spare: countOf(L, spare, "working day"),
    after,
  });
}

/** What those numbers measure, so nobody reads them as the length of the whole project. */
export const PREPARATION_COUNT_EXPLAINED =
  "Counted from the earliest start (or from today, if that day has passed) to the day before Event Day 1, up to Go-Live Approval. The event days and the work after them (closing, survey, settlement) are not counted.";

/** The same note in the language of an export (the English text is the key of the Arabic one). */
export const preparationExplained = (L: L = ENGLISH) => L(PREPARATION_COUNT_EXPLAINED);

/**
 * The day the preparation count starts: the earliest start (as scheduled: its first working day) until that day has
 * passed, then today. It is the rule of `preparationDays`, which takes the working days between the start and today off
 * the count: before the start there are none, so the figures are still counted from the start. A screen that says where
 * its figures are counted from asks here (the dashboard once said "from today" three days before the start).
 */
export function preparationCountedFrom(
  startDay: string | null,
  today: string
): { day: string; fromToday: boolean } {
  return startDay !== null && startDay >= today
    ? { day: startDay, fromToday: false }
    : { day: today, fromToday: true };
}

/**
 * The note shown when the earliest start has passed: work cannot begin in the past, so everything is counted from today.
 * `fmt` formats a day for the reader (each screen has its own).
 */
export function startPassedText(
  earliestStart: string,
  countedFrom: string,
  fmt: (d: string) => string = (d) => d,
  L: L = ENGLISH
): string {
  return L("The earliest start ({start}) has passed, so work is counted from today ({today}).", {
    start: fmt(earliestStart),
    today: fmt(countedFrom),
  });
}
