import { WorkAxis, parseDay, type Day, type WorkCalendar } from "./calendar";
import {
  schedulePlan,
  type DurationBasis,
  type SchedActivity,
  type ScheduleResult,
} from "./schedule";

/**
 * Fit a plan to the project's date window.
 *
 * 1. Schedule as soon as possible with no buffer: the critical path length L.
 * 2. Contingency B = ceil(L x bufferPct / 100) working days, placed as lead-in BEFORE the
 *    approval gates in proportion to how much work leads up to each, so it sits ahead of the
 *    key milestones rather than being tacked on at the end. A plan with no gates carries the
 *    whole buffer at the end.
 * 3. Schedule again with that buffer. "Required" is the critical path plus the buffer: the length of
 *    THAT schedule, plus any part of the buffer that sat in float (a gate off the critical chain) and
 *    is therefore carried at the end. It fits when required <= the working days between the start and
 *    the requested finish.
 */

export interface FitInput {
  activities: readonly SchedActivity[];
  calendar: WorkCalendar;
  startDay: Day;
  /** The requested finish date. */
  finishDay: Day;
  /** Project buffer, a percentage of the critical path (0 for none). */
  bufferPct: number;
  basis: DurationBasis;
}

export interface Feasibility {
  fits: boolean;
  /** First working day actually used (the requested start moves forward if it is not a working day). */
  startDay: Day;
  startAdjusted: boolean;
  requestedFinish: Day;
  /** Working days between the start and the requested finish, both included. */
  windowDays: number;
  /** Length of the critical path with no buffer. */
  criticalPathDays: number;
  /** Working days of contingency that ended up in the schedule. */
  bufferDays: number;
  /** Length of the buffered schedule: the number of working days the plan needs. */
  requiredDays: number;
  /** Working days to spare when it fits. */
  slackDays: number;
  /** Working days over the window when it does not fit. */
  shortfallDays: number;
  /** Last working day of the buffered schedule. */
  projectedFinish: Day;
}

export interface FitResult {
  schedule: ScheduleResult;
  feasibility: Feasibility;
  /** Working days of lead-in added before each gate. */
  bufferBefore: Record<string, number>;
  /** Buffer carried at the very end: all of it when the plan has no gates, else what the gates did not absorb. */
  tailBuffer: number;
}

/** Splits `total` over `weights` in whole numbers that add up exactly (largest remainder). */
export function apportion(total: number, weights: readonly number[]): number[] {
  if (weights.length === 0) return [];
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum <= 0 || total <= 0) {
    const out = weights.map(() => 0);
    if (total > 0) out[out.length - 1] = total; // no usable proportions: the last one takes it all
    return out;
  }
  const exact = weights.map((w) => (w / sum) * total);
  const out = exact.map(Math.floor);
  let left = total - out.reduce((a, b) => a + b, 0);
  const byRemainder = exact
    .map((x, i) => ({ i, r: x - Math.floor(x) }))
    .sort((a, b) => b.r - a.r || b.i - a.i); // ties go to the LATER gate: buffer drifts towards the end
  for (let k = 0; left > 0 && k < byRemainder.length; k++, left--) out[byRemainder[k].i]++;
  return out;
}

/** Contingency, in whole working days, for a critical path of `lengthDays`. */
export function bufferDaysFor(lengthDays: number, pct: number): number {
  if (!Number.isFinite(pct) || pct <= 0 || lengthDays <= 0) return 0;
  return Math.ceil((lengthDays * pct) / 100 - 1e-9);
}

export function fitToWindow(input: FitInput): FitResult {
  parseDay(input.finishDay); // reject a malformed date early, with a clear message
  const base = schedulePlan(input.activities, {
    calendar: input.calendar,
    startDay: input.startDay,
    deadlineDay: input.finishDay,
    basis: input.basis,
  });
  const criticalPathDays = base.finishIndex;
  const total = bufferDaysFor(criticalPathDays, input.bufferPct);

  const childIds = new Set(input.activities.map((a) => a.parentId).filter((v): v is string => !!v));
  const gates = input.activities
    .map((a, order) => ({ a, order }))
    .filter(({ a }) => a.isGate && !childIds.has(a.id))
    .map(({ a, order }) => ({ id: a.id, order, at: base.byId[a.id].startIndex }))
    .sort((x, y) => x.at - y.at || x.order - y.order);

  const bufferBefore: Record<string, number> = {};
  if (total > 0) {
    if (gates.length > 0) {
      let prev = 0;
      const weights = gates.map((g) => {
        const w = Math.max(0, g.at - prev);
        prev = Math.max(prev, g.at);
        return w;
      });
      apportion(total, weights).forEach((share, i) => {
        if (share > 0) bufferBefore[gates[i].id] = share;
      });
    }
  }

  const schedule =
    total > 0 && Object.keys(bufferBefore).length > 0
      ? schedulePlan(input.activities, {
          calendar: input.calendar,
          startDay: input.startDay,
          deadlineDay: input.finishDay,
          basis: input.basis,
          bufferBefore,
        })
      : base;

  // The plan needs the critical path PLUS the buffer. Buffer placed before a gate only lengthens the
  // schedule when that gate is on the critical chain; whatever it did not add is carried at the end,
  // so contingency is never silently absorbed by float.
  const grown = Math.max(0, schedule.finishIndex - criticalPathDays);
  const tailBuffer = Math.max(0, total - grown);
  const axis = new WorkAxis(input.calendar, input.startDay);
  const requiredDays = schedule.finishIndex + tailBuffer;
  const windowDays = axis.countThrough(input.finishDay);
  const fits = requiredDays <= windowDays;
  return {
    schedule,
    bufferBefore,
    tailBuffer,
    feasibility: {
      fits,
      startDay: axis.first,
      startAdjusted: axis.first !== input.startDay,
      requestedFinish: input.finishDay,
      windowDays,
      criticalPathDays,
      bufferDays: requiredDays - criticalPathDays,
      requiredDays,
      slackDays: fits ? windowDays - requiredDays : 0,
      shortfallDays: fits ? 0 : requiredDays - windowDays,
      projectedFinish: axis.dayAt(Math.max(0, requiredDays - 1)),
    },
  };
}
