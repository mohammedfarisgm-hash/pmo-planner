import { workingDaysBetween, type Day, type WorkCalendar } from "./calendar";
import { fixedDateProblemText } from "../progress/feasibility-text";
import type { Feasibility } from "./fit";
import type { SchedActivity, ScheduleResult } from "./schedule";

/**
 * Auto re-planning support: compare a freshly computed schedule with the previous one, highlight
 * what changed, and flag conflicts. Pure. The caller decides what to show or confirm; the baseline
 * is never touched here.
 */

export interface PreviousDates {
  start: Day;
  finish: Day;
  isCritical?: boolean;
}

export type ChangeKind =
  "added" | "removed" | "moved" | "resized" | "became_critical" | "no_longer_critical";

export interface ScheduleChange {
  id: string;
  name: string;
  wbsCode: string;
  kinds: ChangeKind[];
  before: { start: Day; finish: Day } | null;
  after: { start: Day; finish: Day } | null;
  /** Signed working days the start moved (positive = later). Null for added or removed. */
  startShiftDays: number | null;
  /** Signed working days the finish moved (positive = later). Null for added or removed. */
  finishShiftDays: number | null;
}

export function diffSchedules(args: {
  previous: Readonly<Record<string, PreviousDates>>;
  next: ScheduleResult;
  activities: readonly Pick<SchedActivity, "id" | "name" | "wbsCode">[];
  calendar: WorkCalendar;
}): ScheduleChange[] {
  const { previous, next, activities, calendar } = args;
  const out: ScheduleChange[] = [];
  const known = new Set<string>();
  for (const a of activities) {
    known.add(a.id);
    const after = next.byId[a.id];
    const before = previous[a.id];
    if (!after) continue;
    if (!before) {
      out.push({
        id: a.id,
        name: a.name,
        wbsCode: a.wbsCode,
        kinds: ["added"],
        before: null,
        after: { start: after.start, finish: after.finish },
        startShiftDays: null,
        finishShiftDays: null,
      });
      continue;
    }
    const kinds: ChangeKind[] = [];
    const startShift = workingDaysBetween(calendar, before.start, after.start);
    const finishShift = workingDaysBetween(calendar, before.finish, after.finish);
    if (startShift !== 0 || finishShift !== 0) kinds.push("moved");
    if (
      workingDaysBetween(calendar, before.start, before.finish) !==
      workingDaysBetween(calendar, after.start, after.finish)
    )
      kinds.push("resized");
    if (before.isCritical !== undefined && before.isCritical !== after.isCritical)
      kinds.push(after.isCritical ? "became_critical" : "no_longer_critical");
    if (kinds.length)
      out.push({
        id: a.id,
        name: a.name,
        wbsCode: a.wbsCode,
        kinds,
        before: { start: before.start, finish: before.finish },
        after: { start: after.start, finish: after.finish },
        startShiftDays: startShift,
        finishShiftDays: finishShift,
      });
  }
  for (const [id, before] of Object.entries(previous))
    if (!known.has(id))
      out.push({
        id,
        name: id,
        wbsCode: "",
        kinds: ["removed"],
        before: { start: before.start, finish: before.finish },
        after: null,
        startShiftDays: null,
        finishShiftDays: null,
      });
  return out;
}

export type ConflictKind =
  "finish_at_risk" | "negative_float" | "slipped_milestone" | "start_moved" | "dependency_blocked";

export interface ScheduleConflict {
  kind: ConflictKind;
  severity: "error" | "warning";
  message: string;
  activityIds: string[];
}

/**
 * Conflicts worth the user's attention:
 *  - the finish is at risk (the plan does not fit its window),
 *  - activities with negative float (they cannot make the requested finish),
 *  - milestones or gates that slipped later than in the previous schedule,
 *  - the requested start is not a working day, so work starts later than asked.
 */
export function detectConflicts(args: {
  next: ScheduleResult;
  activities: readonly Pick<SchedActivity, "id" | "name" | "wbsCode" | "isMilestone" | "isGate">[];
  feasibility: Feasibility;
  calendar: WorkCalendar;
  previous?: Readonly<Record<string, PreviousDates>>;
}): ScheduleConflict[] {
  const { next, activities, feasibility: f, calendar, previous } = args;
  const out: ScheduleConflict[] = [];
  if (!f.fits)
    out.push({
      kind: "finish_at_risk",
      severity: "error",
      // A fixed event has no finish target: say what is wrong with the event, never a "requested finish".
      message: f.preparation
        ? fixedDateProblemText(f)
        : `The plan needs ${f.requiredDays} working days but the window has ${f.windowDays}: it would finish on ${f.projectedFinish}, ${f.shortfallDays} working day${f.shortfallDays === 1 ? "" : "s"} after ${f.requestedFinish}.`,
      activityIds: [],
    });
  const negative = activities.filter((a) => {
    const s = next.byId[a.id];
    return s && !s.isSummary && s.deadlineFloat !== null && s.deadlineFloat < 0;
  });
  if (negative.length)
    out.push({
      kind: "negative_float",
      severity: "error",
      message: `${negative.length} activit${negative.length === 1 ? "y has" : "ies have"} negative float: they cannot be finished ${f.preparation ? "in time for the event" : "by the requested finish date"}.`,
      activityIds: negative.map((a) => a.id),
    });
  if (previous) {
    for (const a of activities) {
      if (!(a.isMilestone || a.isGate)) continue;
      const before = previous[a.id];
      const after = next.byId[a.id];
      if (!before || !after) continue;
      const shift = workingDaysBetween(calendar, before.finish, after.finish);
      if (shift > 0)
        out.push({
          kind: "slipped_milestone",
          severity: "warning",
          message: `"${a.wbsCode} ${a.name}" slipped ${shift} working day${shift === 1 ? "" : "s"}, from ${before.finish} to ${after.finish}.`,
          activityIds: [a.id],
        });
    }
  }
  if (f.startAdjusted)
    out.push({
      kind: "start_moved",
      severity: "warning",
      message: `The requested start is not a working day, so work begins on ${f.startDay}.`,
      activityIds: [],
    });
  return out;
}
