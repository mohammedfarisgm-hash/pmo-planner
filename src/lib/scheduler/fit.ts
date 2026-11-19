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
 *    whole buffer at the end. EXCEPT a project with a fixed date that is planned with "contingency
 *    before Go-Live Approval" (its gate is marked `holdsContingency`; every project made since that
 *    rule): the whole of B is one reserve in front of Go-Live Approval and of the work done just
 *    before the event, because the date that cannot move is the event. What the preparation needs,
 *    has and spares does not depend on which rule places it (`contingencyNumbers`).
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
  /** True when there is no fixed date to be ready for (execution days placed by the plan itself): the whole-window rule applies. */
  noPreparationCount?: boolean;
  /**
   * The day the preparation is COUNTED from, when it is later than `startDay` (today, for a project whose work has begun):
   * working days that have already gone are neither needed nor available any more. See `preparationDays`.
   */
  countFrom?: Day;
  /**
   * The earliest day work can possibly begin (today): "start earlier" is only ever offered down to it, because nothing can
   * start in the past. Left out = no floor.
   */
  earliestPossibleStart?: Day;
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
  /**
   * The plan WITHOUT any contingency: does it fit? `false` means the preparation itself is late (RED); `true` with
   * `fits: false` means it is ready in time but the contingency does not fully fit (AMBER).
   */
  bareFits: boolean;
  /** With no contingency, how many working days the preparation finishes after Event Day 1 (0 when it is in time). */
  preparationLateDays: number;
  /** Working days of contingency the plan asks for (M). */
  contingencyDays: number;
  /** Of those, how many do not fit (K): 0 unless the preparation is in time and the contingency is not. */
  contingencyShortDays: number;
  /** Working days the preparation could slip with no contingency used up (N): 0 when it is late. */
  spareDays: number;
  /**
   * With a fixed event: what the preparation alone needs against what is available before Event Day 1. Null otherwise.
   * When set, `fits`, `slackDays` and `shortfallDays` are measured on it, not on the whole window.
   */
  preparation: PreparationDays | null;
}

/**
 * How many working days the preparation finishes after Event Day 1: how far the earliest the first execution day can
 * really start is past the day it is held to. 0 when the preparation is in time; null when the plan has no execution days.
 */
export function preparationLateness(input: {
  activities: readonly SchedActivity[];
  schedule: ScheduleResult;
  calendar: WorkCalendar;
  startDay: Day;
}): number | null {
  const held = input.activities.filter((a) => a.fixedDay && a.eventDay && !a.isGate);
  if (held.length === 0) return null;
  const axis = new WorkAxis(input.calendar, input.startDay);
  const first = held.reduce((a, b) => ((a.eventDay as number) <= (b.eventDay as number) ? a : b));
  const late =
    input.schedule.byId[first.id].startIndex - axis.indexOnOrAfter(first.fixedDay as Day);
  return Math.max(0, late);
}

/**
 * The length of the preparation: where the first event day starts when the event's pins are ignored (`free`). Null when
 * no activity is held to an event day.
 */
export function preparationLength(
  activities: readonly SchedActivity[],
  free: ScheduleResult
): number | null {
  const held = activities.filter((a) => a.fixedDay && a.eventDay && !a.isGate);
  if (held.length === 0) return null;
  const first = held.reduce((a, b) => ((a.eventDay as number) <= (b.eventDay as number) ? a : b));
  return free.byId[first.id].startIndex;
}

/**
 * What a fixed event asks of the PREPARATION alone, in working days: the work up to Go-Live Approval (and the
 * contingency in front of it) against the working days from the earliest start to the day before Event Day 1.
 * Work after the event (closing, settlement) is not counted anywhere in here.
 */
export interface PreparationDays {
  /** Working days the preparation needs with no contingency (the work up to Go-Live Approval). */
  neededDays: number;
  /** The same with the whole contingency in front of it. */
  neededWithContingencyDays: number;
  /** Working days from the earliest start to the day before Event Day 1, both ends included. */
  availableDays: number;
}

/**
 * Preparation days for a plan whose execution days are held to calendar days; null when there are none.
 *
 * `countFrom` (today) makes both numbers REMAINING ones: the working days between the start and `countFrom` are taken off
 * the work needed (a plan whose progress holds work back until today counts them in its schedule) and off the days available.
 * The difference between them, the spare days, does not change; the figures are what is left as of today. Without it (a plan
 * not started, whose start was moved to today) the count is from the start.
 */
export function preparationDays(input: {
  activities: readonly SchedActivity[];
  calendar: WorkCalendar;
  startDay: Day;
  basis: DurationBasis;
  contingencyDays: number;
  countFrom?: Day;
}): PreparationDays | null {
  const held = input.activities.filter((a) => a.fixedDay && a.eventDay && !a.isGate);
  if (held.length === 0) return null;
  const axis = new WorkAxis(input.calendar, input.startDay);
  const first = held.reduce((a, b) => ((a.eventDay as number) <= (b.eventDay as number) ? a : b));
  // With the event's pins taken away the first event day starts as soon as its links allow: that is what the
  // preparation needs. The days available are the working days before the first event day.
  const free = schedulePlan(input.activities, {
    calendar: input.calendar,
    startDay: input.startDay,
    basis: input.basis,
    ignoreEventPins: true,
  });
  const gone = input.countFrom ? axis.indexOnOrAfter(input.countFrom) : 0;
  const neededDays = Math.max(0, free.byId[first.id].startIndex - gone);
  return {
    neededDays,
    neededWithContingencyDays: neededDays + input.contingencyDays,
    availableDays: Math.max(0, axis.indexOnOrAfter(first.fixedDay as Day) - gone),
  };
}

/**
 * The preparation-late / contingency-short numbers. With a fixed event they are measured on the preparation only
 * (`preparationDays`) and they also decide `fits`; otherwise on the whole window, from the schedule with no
 * contingency (`bare`).
 */
export function contingencyNumbers(i: {
  activities: readonly SchedActivity[];
  bare: ScheduleResult;
  calendar: WorkCalendar;
  startDay: Day;
  basis: DurationBasis;
  windowDays: number;
  fits: boolean;
  shortfallDays: number;
  slackDays: number;
  contingencyDays: number;
  noPreparationCount?: boolean;
  countFrom?: Day;
}): Pick<
  Feasibility,
  | "bareFits"
  | "preparationLateDays"
  | "contingencyDays"
  | "contingencyShortDays"
  | "spareDays"
  | "preparation"
  | "fits"
  | "shortfallDays"
  | "slackDays"
> {
  const prep = i.noPreparationCount ? null : preparationDays(i);
  if (prep) {
    const { neededDays: n, neededWithContingencyDays: nc, availableDays: a } = prep;
    const bareFits = n <= a;
    const spare = bareFits ? a - n : 0;
    const fits = nc <= a;
    return {
      bareFits,
      preparationLateDays: bareFits ? 0 : n - a,
      contingencyDays: i.contingencyDays,
      contingencyShortDays: bareFits ? Math.max(0, i.contingencyDays - spare) : 0,
      spareDays: spare,
      preparation: prep,
      fits,
      shortfallDays: fits ? 0 : nc - a,
      slackDays: fits ? a - nc : 0,
    };
  }
  const bareFits = i.bare.finishIndex <= i.windowDays;
  const late = bareFits
    ? 0
    : Math.max(
        preparationLateness({
          activities: i.activities,
          schedule: i.bare,
          calendar: i.calendar,
          startDay: i.startDay,
        }) ?? 0,
        i.bare.finishIndex - i.windowDays
      );
  const short = bareFits && !i.fits ? i.shortfallDays : 0;
  return {
    bareFits,
    preparationLateDays: late,
    contingencyDays: i.contingencyDays,
    contingencyShortDays: short,
    // What fits of the contingency, plus whatever float is left over once all of it fits.
    spareDays: bareFits ? Math.max(0, i.contingencyDays - short) + i.slackDays : 0,
    preparation: null,
    fits: i.fits,
    shortfallDays: i.shortfallDays,
    slackDays: i.slackDays,
  };
}

export interface FitResult {
  schedule: ScheduleResult;
  /** The same plan with no contingency at all (event pins kept): what "late" is measured on. */
  bare: ScheduleResult;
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

/**
 * The contingency a recorded buffer stands for, in whole working days: what the plan asked for when it was placed.
 *
 * Shared out in front of the gates (the older rule), the lead-ins ARE the whole contingency. The days carried at the end
 * are the part of them that did not lengthen the schedule where they are (a gate with float, or an event that leaves no
 * room): adding the two would count those days twice. A reserve in front of Go-Live Approval is recorded differently:
 * the gate holds what fits and the end carries the rest, so there the two add up. A plan with no gates carries all of it
 * at the end.
 */
export function contingencySetAside(
  buffer: { bufferBefore: Readonly<Record<string, number>>; tailBuffer: number },
  /** The gate that holds a reserve (`SchedActivity.holdsContingency`), when the plan is scheduled with that rule. */
  reserveGateId: string | null
): number {
  const leadIns = Object.entries(buffer.bufferBefore).filter(([, days]) => days > 0);
  const before = leadIns.reduce((n, [, days]) => n + days, 0);
  const reserve = reserveGateId !== null && leadIns.every(([id]) => id === reserveGateId);
  return before === 0 || reserve ? before + buffer.tailBuffer : before;
}

/** The activities the event holds back, and everything that follows them. */
function heldByEvent(activities: readonly SchedActivity[]): Set<string> {
  // Work held back by the event, or placed as late as possible before it: the gates after it carry no contingency (the
  // slack is the idle time in front of that work, so adding lead-in there would push the event's own day).
  const held = new Set(activities.filter((a) => a.eventPin || a.finishBefore).map((a) => a.id));
  if (held.size === 0) return held;
  for (let grew = true; grew;) {
    grew = false;
    for (const a of activities)
      if (!held.has(a.id) && a.dependencies.some((d) => held.has(d.predecessorId))) {
        held.add(a.id);
        grew = true;
      }
  }
  return held;
}

export function fitToWindow(input: FitInput): FitResult {
  parseDay(input.finishDay); // reject a malformed date early, with a clear message
  // The length of the WORK: any event pin is left out, so the contingency is a share of the work and not
  // of the time spent waiting for the event.
  const base = schedulePlan(input.activities, {
    calendar: input.calendar,
    startDay: input.startDay,
    deadlineDay: input.finishDay,
    basis: input.basis,
    ignoreEventPins: true,
  });
  const pinned = input.activities.some((a) => a.eventPin || a.finishBefore);
  const criticalPathDays = base.finishIndex;
  // A fixed event: the contingency is a share of the PREPARATION (the work up to Go-Live Approval), so work after the
  // event cannot change it. Everything else: a share of the whole critical path.
  const prepLength = input.noPreparationCount ? null : preparationLength(input.activities, base);
  const total = bufferDaysFor(prepLength ?? criticalPathDays, input.bufferPct);

  const childIds = new Set(input.activities.map((a) => a.parentId).filter((v): v is string => !!v));
  // Contingency belongs ahead of the gates BEFORE the event. A gate that only comes after work the event holds
  // back (the closing sign-off) gets none: the event, not the work, decides when that happens.
  const held = heldByEvent(input.activities);
  const gates = input.activities
    .map((a, order) => ({ a, order }))
    .filter(({ a }) => a.isGate && !childIds.has(a.id) && !held.has(a.id))
    .map(({ a, order }) => ({ id: a.id, order, at: base.byId[a.id].startIndex }))
    .sort((x, y) => x.at - y.at || x.order - y.order);

  // A fixed date planned with "contingency before Go-Live Approval": the whole of it is ONE reserve, recorded on that gate
  // and held in front of everything the event holds (`SchedActivity.holdsContingency`). No other gate has a lead-in: the
  // early gates are as early as the work allows. Only for a plan the event really holds (`pinned`); a plan with no fixed
  // date keeps the rule below, whatever its gate is marked with.
  const reserveGate =
    pinned && !input.noPreparationCount
      ? input.activities.find((a) => a.holdsContingency && a.isGate && !childIds.has(a.id))
      : undefined;
  const bufferBefore: Record<string, number> = {};
  if (total > 0) {
    if (reserveGate) bufferBefore[reserveGate.id] = total;
    else if (gates.length > 0) {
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
    pinned || (total > 0 && Object.keys(bufferBefore).length > 0)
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
  // A reserve gives way to the event: only what the event leaves room for is held in front of Go-Live Approval, and that
  // is what is recorded. The part that does not fit did not lengthen the schedule, so the line above already carries it at
  // the end (the finish "with the whole contingency" is that much later, exactly as under the older rule).
  if (reserveGate && schedule.reserve) {
    const held = schedule.reserve.held;
    if (held > 0) bufferBefore[reserveGate.id] = held;
    else delete bufferBefore[reserveGate.id];
  }
  const axis = new WorkAxis(input.calendar, input.startDay);
  const requiredDays = schedule.finishIndex + tailBuffer;
  const windowDays = axis.countThrough(input.finishDay);
  const fits = requiredDays <= windowDays;
  // The plan with no contingency, event pins kept: is the preparation itself in time?
  const bare = pinned
    ? schedulePlan(input.activities, {
        calendar: input.calendar,
        startDay: input.startDay,
        deadlineDay: input.finishDay,
        basis: input.basis,
      })
    : base;
  const bufferDays = pinned ? total : requiredDays - criticalPathDays;
  return {
    schedule,
    bare,
    bufferBefore,
    tailBuffer,
    // `fits`, `slackDays` and `shortfallDays` come from contingencyNumbers (the preparation alone for a fixed event).
    feasibility: {
      startDay: axis.first,
      startAdjusted: axis.first !== input.startDay,
      requestedFinish: input.finishDay,
      windowDays,
      criticalPathDays,
      // With an event the schedule also contains the wait for it, so the contingency is what was set aside.
      bufferDays,
      requiredDays,
      projectedFinish: axis.dayAt(Math.max(0, requiredDays - 1)),
      ...contingencyNumbers({
        activities: input.activities,
        bare,
        calendar: input.calendar,
        startDay: input.startDay,
        basis: input.basis,
        noPreparationCount: input.noPreparationCount,
        countFrom: input.countFrom,
        windowDays,
        fits,
        shortfallDays: fits ? 0 : requiredDays - windowDays,
        slackDays: fits ? windowDays - requiredDays : 0,
        contingencyDays: bufferDays,
      }),
    },
  };
}
