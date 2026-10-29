import { nearestWorkingDay, parseDay, workingDaysInclusive, type Day } from "./calendar";
import { computePlanSchedule, type PlanSchedule, type PlanScheduleInput } from "./forecast";
import {
  detectConflicts,
  diffSchedules,
  type PreviousDates,
  type ScheduleChange,
  type ScheduleConflict,
} from "./replan";
import type { SchedActivity } from "./schedule";

/**
 * Drag-to-reschedule, as a PROPOSAL. Pure: given the current plan and one edit, it returns exactly what
 * would change (before/after dates of every activity, new conflicts) so the user can confirm or cancel.
 * Nothing here saves anything, and nothing is ever applied silently.
 *
 *  - Moving a bar sets "start no earlier than" on that activity.
 *  - Resizing a bar sets its length in working days (dragging the left edge also sets the constraint, so
 *    the finish stays where the bar was dropped).
 *  - Dropped dates snap to the nearest working day: never a weekend day or a holiday.
 *  - The engine never schedules against a link. A drop that is earlier than the links allow cannot be
 *    honoured, so it is reported as a `dependency_blocked` conflict naming the link that holds the activity
 *    back, and the constraint is NOT stored (it would do nothing). Change or remove the link to start earlier.
 */

export type RescheduleChange =
  | { kind: "move"; activityId: string; start: Day }
  | { kind: "resize"; activityId: string; start: Day; end: Day }
  | { kind: "constraint"; activityId: string; startNoEarlierThan: Day | null };

export interface ReschedulePatch {
  activityId: string;
  /** `undefined` leaves the stored constraint alone, `null` removes it. */
  startNoEarlierThan?: Day | null;
  /** New length in whole working days (sets the optimistic, likely and pessimistic estimates alike). */
  duration?: number;
}

export interface DependencyBlock {
  activityId: string;
  requestedStart: Day;
  earliestStart: Day;
  /** The link that holds the activity back, when it comes from one. */
  link: { predecessorId: string; type: string; lagDays: number } | null;
}

export interface RescheduleProposal {
  change: RescheduleChange;
  patch: ReschedulePatch;
  /** The working days the drop snapped to. */
  snapped: { start?: Day; end?: Day };
  activities: SchedActivity[];
  before: PlanSchedule;
  after: PlanSchedule;
  changes: ScheduleChange[];
  conflicts: ScheduleConflict[];
  blocked: DependencyBlock | null;
  /** False when confirming would change nothing (for example, a drop the links do not allow). */
  applicable: boolean;
}

export class RescheduleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RescheduleError";
  }
}

export function previousDatesOf(s: PlanSchedule): Record<string, PreviousDates> {
  const out: Record<string, PreviousDates> = {};
  for (const [id, a] of Object.entries(s.schedule.byId))
    out[id] = { start: a.start, finish: a.finish, isCritical: a.isCritical };
  return out;
}

/** Applies a patch to the activities (pure). */
export function applyPatch(
  activities: readonly SchedActivity[],
  patch: ReschedulePatch
): SchedActivity[] {
  return activities.map((a) => {
    if (a.id !== patch.activityId) return a;
    const next = { ...a };
    if (patch.startNoEarlierThan !== undefined) next.startNoEarlierThan = patch.startNoEarlierThan;
    if (patch.duration !== undefined) {
      next.durationO = patch.duration;
      next.durationM = patch.duration;
      next.durationP = patch.duration;
    }
    return next;
  });
}

const label = (a: Pick<SchedActivity, "wbsCode" | "name">) => `${a.wbsCode} ${a.name}`.trim();

export function proposeReschedule(
  input: PlanScheduleInput,
  previous: Readonly<Record<string, PreviousDates>> | undefined,
  change: RescheduleChange
): RescheduleProposal {
  const target = input.activities.find((a) => a.id === change.activityId);
  if (!target) throw new RescheduleError("That activity is not part of this plan.");
  if (input.activities.some((a) => a.parentId === target.id))
    throw new RescheduleError("A group cannot be moved as a whole; move the activities inside it.");
  const isEvent = target.isMilestone || target.isGate;
  const fact = input.progress?.[target.id];
  const started = !!fact && fact.status !== "NOT_STARTED";
  const before = computePlanSchedule(input);
  const was = before.schedule.byId[target.id];
  const snap = (d: Day) => nearestWorkingDay(input.calendar, d);

  const patch: ReschedulePatch = { activityId: target.id };
  const snapped: { start?: Day; end?: Day } = {};
  let wantedStart: Day | null = null;

  if (change.kind === "constraint") {
    if (change.startNoEarlierThan === null) patch.startNoEarlierThan = null;
    else {
      parseDay(change.startNoEarlierThan);
      snapped.start = snap(change.startNoEarlierThan);
      patch.startNoEarlierThan = snapped.start;
    }
  } else if (change.kind === "move") {
    parseDay(change.start);
    if (started)
      throw new RescheduleError(
        "This work has already started: its start is fixed by what really happened."
      );
    snapped.start = snap(change.start);
    patch.startNoEarlierThan = snapped.start;
    wantedStart = snapped.start;
  } else {
    if (isEvent) throw new RescheduleError("A milestone or gate has no length. Move it instead.");
    if (fact?.status === "DONE")
      throw new RescheduleError("This work is done; its length can no longer change.");
    parseDay(change.start);
    parseDay(change.end);
    snapped.start = snap(change.start);
    snapped.end = snap(change.end);
    if (snapped.end < snapped.start)
      throw new RescheduleError("The finish cannot be before the start.");
    patch.duration = Math.max(1, workingDaysInclusive(input.calendar, snapped.start, snapped.end));
    if (!started && snapped.start !== was.start) {
      patch.startNoEarlierThan = snapped.start;
      wantedStart = snapped.start;
    }
  }

  // Would the start the user asked for break a link? Compare with the schedule WITHOUT the constraint.
  let blocked: DependencyBlock | null = null;
  if (wantedStart) {
    const without = input.activities.map((a) =>
      a.id === target.id ? { ...a, startNoEarlierThan: null } : a
    );
    const free = computePlanSchedule({ ...input, activities: without });
    const f = free.schedule.byId[target.id];
    const earliest = f.start;
    if (wantedStart < earliest) {
      let link: DependencyBlock["link"] = null;
      let best = -Infinity;
      for (const d of target.dependencies) {
        const p = free.schedule.byId[d.predecessorId];
        if (!p) continue;
        const implied =
          d.type === "FS"
            ? p.finishIndex + d.lagDays
            : d.type === "SS"
              ? p.startIndex + d.lagDays
              : d.type === "FF"
                ? p.finishIndex + d.lagDays - f.duration
                : p.startIndex + d.lagDays - f.duration;
        if (implied > best) {
          best = implied;
          link = { predecessorId: d.predecessorId, type: d.type, lagDays: d.lagDays };
        }
      }
      blocked = {
        activityId: target.id,
        requestedStart: wantedStart,
        earliestStart: earliest,
        link,
      };
      delete patch.startNoEarlierThan; // it would do nothing, so it is not stored
    }
  }

  const activities = applyPatch(input.activities, patch);
  const after = computePlanSchedule({ ...input, activities });
  const prev = previous ?? previousDatesOf(before);
  const changes = diffSchedules({
    previous: prev,
    next: after.schedule,
    activities: after.adjusted,
    calendar: input.calendar,
  });
  const conflicts = detectConflicts({
    next: after.schedule,
    activities: after.adjusted,
    feasibility: after.feasibility,
    calendar: input.calendar,
    previous: prev,
  });
  if (blocked) {
    const pred = blocked.link
      ? input.activities.find((a) => a.id === blocked!.link!.predecessorId)
      : null;
    const lag = blocked.link?.lagDays
      ? ` ${blocked.link.lagDays > 0 ? "+" : "-"}${Math.abs(blocked.link.lagDays)}d`
      : "";
    conflicts.unshift({
      kind: "dependency_blocked",
      severity: "error",
      message: pred
        ? `"${label(target)}" cannot start on ${blocked.requestedStart}: it follows "${label(pred)}" (${blocked.link!.type}${lag}), so the earliest start is ${blocked.earliestStart}. Change or remove that link to start earlier.`
        : `"${label(target)}" cannot start on ${blocked.requestedStart}: the earliest start is ${blocked.earliestStart}.`,
      activityIds: [target.id, ...(pred ? [pred.id] : [])],
    });
  }
  const constraintChanges =
    patch.startNoEarlierThan !== undefined &&
    (patch.startNoEarlierThan ?? null) !== (target.startNoEarlierThan ?? null);
  const applicable = changes.length > 0 || constraintChanges || patch.duration !== undefined;
  return {
    change,
    patch,
    snapped,
    activities,
    before,
    after,
    changes,
    conflicts,
    blocked,
    applicable: blocked ? changes.length > 0 || patch.duration !== undefined : applicable,
  };
}
