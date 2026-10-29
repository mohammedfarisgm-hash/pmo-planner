import { isValidDay, type Day } from "@/lib/scheduler";

/**
 * Progress rules. Pure. A progress update is a statement of fact by a person, so the rules keep it
 * consistent (percent, status and dates must agree) and never let it describe the future.
 */

export const PROGRESS_STATUSES = ["NOT_STARTED", "IN_PROGRESS", "BLOCKED", "DONE"] as const;
export type ProgressStatus = (typeof PROGRESS_STATUSES)[number];

export const PROGRESS_STATUS_LABEL: Record<ProgressStatus, string> = {
  NOT_STARTED: "Not started",
  IN_PROGRESS: "In progress",
  BLOCKED: "Blocked",
  DONE: "Done",
};

export interface ProgressState {
  status: ProgressStatus;
  percentComplete: number;
  actualStart: Day | null;
  actualFinish: Day | null;
}

export interface ProgressContext {
  /** Today, from the clock helper. */
  today: Day;
  /** A milestone or gate: it is either done or not. */
  isEvent: boolean;
  /** What is stored now. */
  current: ProgressState;
}

export type NormalizedProgress =
  { ok: true; value: ProgressState; adjustments: string[] } | { ok: false; error: string };

const fail = (error: string): NormalizedProgress => ({ ok: false, error });

/**
 * Turns what the user entered into a consistent state, or says what is wrong.
 *  - DONE means 100%, and a finish date (default today); 100% means DONE.
 *  - NOT_STARTED means 0% and no actual dates.
 *  - IN_PROGRESS has a start date (default: the stored one, else today) and no finish date.
 *  - BLOCKED may be on work that has not begun (0%, no start).
 *  - Actual dates are real calendar days, never after today, and the finish is not before the start.
 *  - A milestone or gate can only be 0% or 100%.
 */
export function normalizeProgress(
  input: {
    status: ProgressStatus;
    percentComplete: number;
    actualStart?: Day | null;
    actualFinish?: Day | null;
  },
  ctx: ProgressContext
): NormalizedProgress {
  const adjustments: string[] = [];
  if (!PROGRESS_STATUSES.includes(input.status)) return fail("Choose a status.");
  if (
    !Number.isInteger(input.percentComplete) ||
    input.percentComplete < 0 ||
    input.percentComplete > 100
  )
    return fail("Percent complete must be a whole number from 0 to 100.");
  for (const [label, d] of [
    ["start", input.actualStart],
    ["finish", input.actualFinish],
  ] as const) {
    if (d == null) continue;
    if (!isValidDay(d)) return fail(`The actual ${label} date is not a real date.`);
    if (d > ctx.today) return fail(`The actual ${label} date cannot be in the future.`);
  }
  let status = input.status;
  let percent = input.percentComplete;
  let start = input.actualStart ?? null;
  let finish = input.actualFinish ?? null;

  if (ctx.isEvent && percent !== 0 && percent !== 100)
    return fail("A milestone or gate is either done (100%) or not (0%).");
  if (ctx.isEvent && status === "IN_PROGRESS")
    return fail("A milestone or gate is either done or not started.");

  if (percent === 100 && status !== "DONE") {
    status = "DONE";
    adjustments.push("100% complete, so the status is Done.");
  }
  if (status === "DONE") {
    if (percent !== 100) {
      percent = 100;
      adjustments.push("Done work is 100% complete.");
    }
    finish = finish ?? ctx.today;
    start = start ?? ctx.current.actualStart ?? finish;
  } else if (status === "NOT_STARTED") {
    if (percent > 0) {
      status = "IN_PROGRESS";
      adjustments.push("Work has been done, so the status is In progress.");
    } else {
      start = null;
      finish = null;
    }
  }
  if (status === "IN_PROGRESS") {
    finish = null;
    start = start ?? ctx.current.actualStart ?? ctx.today;
  }
  if (status === "BLOCKED") {
    finish = null;
    if (percent > 0) start = start ?? ctx.current.actualStart ?? ctx.today;
  }
  if (start && finish && finish < start) return fail("The finish cannot be before the start.");
  return {
    ok: true,
    value: { status, percentComplete: percent, actualStart: start, actualFinish: finish },
    adjustments,
  };
}

/** True once work has really begun (a blocked item that never began has not). */
export function hasStarted(p: ProgressState): boolean {
  return (
    p.status === "DONE" ||
    p.status === "IN_PROGRESS" ||
    (p.status === "BLOCKED" && (p.actualStart !== null || p.percentComplete > 0))
  );
}
