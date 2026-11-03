import { WorkAxis, type Day, type WorkCalendar, addCalendarDays } from "./calendar";
import { fitToWindow, preparationLateness } from "./fit";
import {
  schedulePlan,
  type DurationBasis,
  type SchedActivity,
  type ScheduleResult,
} from "./schedule";

/**
 * The EVENT: the days the event (or the go-live / delivery period) itself runs.
 *
 * A project has two kinds of date. The EARLIEST START is when work on the project can begin. The EVENT dates are
 * when the thing being prepared actually happens. Nobody knows up front how long the work takes, so the project's
 * finish is not typed in: it follows from the plan and the event.
 *
 *  - Everything up to Go-Live Approval is preparation: it has to be ready before the event starts.
 *  - The delivery activities (the work the plan puts after Go-Live Approval, e.g. "Execute Day 1") cannot start
 *    before the event does: each carries an EVENT PIN at the event's first day (the first working day on or
 *    after it).
 *  - The closing items (Lessons Learned, Formal Closure) wait for the delivery and cannot start before the day
 *    after the event ends.
 *  - The finish the plan is measured against ("requested finish") is therefore where the schedule ends when the
 *    preparation is ready exactly on time. If the preparation is too long, the delivery is pushed past the event
 *    and the schedule ends after that date: it does not fit, by exactly the working days the preparation is late.
 *
 * Pure. It never moves anything onto a weekend or holiday: pins are working-day boundaries like every other date.
 */

export interface EventDates {
  /** First day of the event. */
  start: Day;
  /** Last day of the event (the same day for a one-day event). */
  finish: Day;
}

/** Every activity that comes after Go-Live Approval (follows it through links, directly or not). */
export function afterGoLive(
  activities: readonly Pick<SchedActivity, "id" | "dependencies">[],
  goLiveId: string | null
): Set<string> {
  const reach = new Set<string>();
  if (!goLiveId) return reach;
  const seen = new Set<string>([goLiveId]);
  for (let grew = true; grew;) {
    grew = false;
    for (const a of activities)
      if (!seen.has(a.id) && a.dependencies.some((d) => seen.has(d.predecessorId))) {
        seen.add(a.id);
        reach.add(a.id);
        grew = true;
      }
  }
  return reach;
}

export interface AppliedEvent {
  /** The activities with the event pins set. */
  activities: SchedActivity[];
  /** Where the schedule ends when the preparation is ready on time: the finish the plan is measured against. */
  requestedFinish: Day;
  /** How many activities the event holds back. */
  pinned: number;
}

const later = (a: Day, b: Day) => (a > b ? a : b);

export function applyEvent(input: {
  activities: readonly SchedActivity[];
  goLiveId: string | null;
  calendar: WorkCalendar;
  startDay: Day;
  basis: DurationBasis;
  event: EventDates;
}): AppliedEvent {
  const { activities, goLiveId, event } = input;
  const reach = afterGoLive(activities, goLiveId);
  const groups = new Set(activities.map((a) => a.parentId).filter((v): v is string => !!v));
  const afterEvent = addCalendarDays(event.finish, 1);
  // With execution days the other delivery work (the set-up before them, the tear-down after them) is placed by its links
  // to those days. Without them it cannot start before the event does.
  const hasExecutionDays = activities.some((a) => a.eventDay && !a.protected);
  let pinned = 0;
  const pinnedActivities = activities.map((a): SchedActivity => {
    const leaf = !groups.has(a.id);
    if (!leaf || a.isGate || !reach.has(a.id))
      // Preparation the plan wants as late as possible finishes just before the event.
      return {
        ...a,
        eventPin: null,
        fixedDay: null,
        finishBefore: leaf && !a.isGate && a.finishBeforeEvent ? event.start : null,
      };
    pinned++;
    // An execution day ("Execute Day N") is held to its own day of the event, even a Friday, a Saturday or a
    // holiday. Other delivery work starts with the event; the closing items (standard items) start once it is over.
    if (a.eventDay && !a.protected) {
      const day = addCalendarDays(event.start, a.eventDay - 1);
      return { ...a, eventPin: day, fixedDay: day };
    }
    // Held to the last day of the event (tear-down): on that day, even a Friday, a Saturday or a holiday.
    if (a.heldToLastEventDay && !a.protected)
      return { ...a, eventPin: event.finish, fixedDay: event.finish };
    return {
      ...a,
      eventPin: a.protected || a.closing ? afterEvent : hasExecutionDays ? null : event.start,
      fixedDay: null,
    };
  });

  // Where would the schedule end if the preparation took no time at all? Preparation is everything that does
  // not come after Go-Live: take its duration and its links away, leave the pins and what follows the event.
  const ideal = pinnedActivities.map((a): SchedActivity =>
    reach.has(a.id)
      ? a
      : {
          ...a,
          durationO: 0,
          durationM: 0,
          durationP: 0,
          dependencies: [],
          startNoEarlierThan: null,
        }
  );
  const end = schedulePlan(ideal, {
    calendar: input.calendar,
    startDay: input.startDay,
    basis: input.basis,
  }).finishDay;
  return {
    activities: pinnedActivities,
    // The event itself must also be over before the project can finish.
    requestedFinish: pinned > 0 ? later(end, event.finish) : event.finish,
    pinned,
  };
}

export interface EventStatus {
  start: Day;
  finish: Day;
  /** The first working day on or after the event's start: where the delivery work is held until. */
  deliveryDay: Day;
  /** Every calendar day the event runs, first to last. */
  days: Day[];
  /** The day Go-Live Approval is planned for, or null when the plan has no such gate. */
  goLiveDate: Day | null;
  /**
   * Working days to spare between Go-Live Approval and the event: 0 is "just in time", negative is how many
   * working days too late it is. Null when there is no Go-Live gate.
   */
  spareDays: number | null;
  ready: boolean | null;
}

export function eventStatus(input: {
  schedule: ScheduleResult;
  goLiveId: string | null;
  calendar: WorkCalendar;
  startDay: Day;
  event: EventDates;
}): EventStatus {
  const { schedule, goLiveId, event } = input;
  const axis = new WorkAxis(input.calendar, input.startDay);
  const deliveryIndex = axis.indexOnOrAfter(event.start);
  const gate = goLiveId ? schedule.byId[goLiveId] : undefined;
  const spare = gate ? deliveryIndex - gate.startIndex : null;
  return {
    start: event.start,
    finish: event.finish,
    deliveryDay: axis.dayAt(deliveryIndex),
    days: eventDays(event),
    goLiveDate: gate ? gate.finish : null,
    spareDays: spare,
    ready: spare === null ? null : spare >= 0,
  };
}

export interface LatestSafeStart {
  /**
   * "ok": work can start as late as `day` and still be ready in time. "late": even starting on the earliest day is too
   * late. "na": there is no date to be ready for (no fixed date).
   */
  status: "ok" | "late" | "na";
  day: Day | null;
  /** The day is BEFORE the earliest start you gave: the plan would need an earlier start than you have. */
  beforeEarliest?: boolean;
}

/** The latest safe start twice: with no contingency used, and with all of it. */
export interface LatestSafeStarts {
  /** The last start with the preparation still in time, using none of the contingency. */
  withoutContingency: LatestSafeStart;
  /** The last start with the whole contingency also fitting. */
  withContingency: LatestSafeStart;
}

/**
 * The latest safe start: the last working day work can begin and the plan still fits its date. Starting later only
 * ever makes the fit worse, so a binary search over the working days finds it. For an event the date is the event
 * (with its execution days); otherwise the given finish. Pure.
 */
export function latestSafeStart(input: {
  activities: readonly SchedActivity[];
  goLiveId: string | null;
  calendar: WorkCalendar;
  startDay: Day;
  basis: DurationBasis;
  bufferPct: number;
  /** The event, or null when the date to meet is `finishDay` itself. */
  event: EventDates | null;
  finishDay: Day | null;
}): LatestSafeStart {
  const { event } = input;
  if (!event && !input.finishDay) return { status: "na", day: null };
  const axis = new WorkAxis(input.calendar, input.startDay);
  const fitsFrom = (i: number) => fitsStartingOn(input, axis.dayAt(i));
  if (!fitsFrom(0)) return { status: "late", day: null };
  // Nothing can start after the last working day the date allows.
  let lo = 0;
  let hi = Math.max(0, axis.countThrough(event ? event.start : (input.finishDay as Day)));
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (fitsFrom(mid)) lo = mid;
    else hi = mid - 1;
  }
  return { status: "ok", day: axis.dayAt(lo) };
}

/** Does the plan fit (with this contingency) when work starts on `startDay`? */
function fitsStartingOn(
  input: {
    activities: readonly SchedActivity[];
    goLiveId: string | null;
    calendar: WorkCalendar;
    startDay: Day;
    basis: DurationBasis;
    bufferPct: number;
    /** The event, or null when the date to meet is `finishDay` itself. */
    event: EventDates | null;
    finishDay: Day | null;
  },
  startDay: Day
): boolean {
  let activities = [...input.activities];
  let finishDay = input.finishDay as Day;
  if (input.event) {
    const applied = applyEvent({
      activities,
      goLiveId: input.goLiveId,
      calendar: input.calendar,
      startDay,
      basis: input.basis,
      event: input.event,
    });
    activities = applied.activities;
    finishDay = applied.requestedFinish;
  }
  return fitToWindow({
    activities,
    calendar: input.calendar,
    startDay,
    finishDay,
    bufferPct: input.bufferPct,
    basis: input.basis,
  }).feasibility.fits;
}

/**
 * The latest safe start two ways. WITHOUT contingency: the last day work can begin and the preparation is still in time
 * for the event. WITH contingency: the last day the whole contingency also fits. The second can be earlier than your
 * earliest start (then it says so, and by how much is clear from the date); the first is "late" only when even the
 * earliest start is already too late.
 */
export function latestSafeStarts(input: {
  activities: readonly SchedActivity[];
  goLiveId: string | null;
  calendar: WorkCalendar;
  startDay: Day;
  basis: DurationBasis;
  bufferPct: number;
  /** The event, or null when the date to meet is `finishDay` itself. */
  event: EventDates | null;
  finishDay: Day | null;
}): LatestSafeStarts {
  const withoutContingency = latestSafeStart({ ...input, bufferPct: 0 });
  const withContingency = latestSafeStart(input);
  if (withoutContingency.status === "ok" && withContingency.status === "late") {
    // The preparation is in time but the contingency needs more room than there is: how much earlier would it have to start?
    const axis = new WorkAxis(input.calendar, input.startDay);
    let lo = 1;
    let hi = 365;
    const fitsEarlier = (k: number) =>
      fitsStartingOn(
        input,
        new WorkAxis(input.calendar, addCalendarDays(input.startDay, -k)).first
      );
    if (fitsEarlier(hi)) {
      while (lo < hi) {
        const mid = Math.floor((lo + hi) / 2);
        if (fitsEarlier(mid)) hi = mid;
        else lo = mid + 1;
      }
      // The latest day that fits is the first working day on or after the day found.
      const day = new WorkAxis(input.calendar, addCalendarDays(input.startDay, -lo)).first;
      void axis;
      return {
        withoutContingency,
        withContingency: { status: "ok", day, beforeEarliest: day < input.startDay },
      };
    }
  }
  return { withoutContingency, withContingency };
}

/** Every calendar day of the event, first to last (at most a year, whatever the dates say). */
export function eventDays(event: EventDates): Day[] {
  const out: Day[] = [];
  for (let d = event.start; d <= event.finish && out.length < 366; d = addCalendarDays(d, 1))
    out.push(d);
  return out;
}

/**
 * Where the event falls when nobody gave dates for it (no fixed date, or an older project): the earliest consecutive
 * block of calendar days its execution days ("Execute Day N") can occupy. Day N is on the Nth day of the block, so the
 * days are never split by a weekend or a holiday; only these pinned activities may sit on such days (see `applyEvent`).
 *
 * The block starts on the first day the first execution day could start once everything before it is done (with the
 * contingency in place), and no later than any later day needs. Null when the plan has no execution days. Pure.
 */
export function deriveEvent(input: {
  activities: readonly SchedActivity[];
  goLiveId: string | null;
  calendar: WorkCalendar;
  startDay: Day;
  basis: DurationBasis;
  bufferPct: number;
}): EventDates | null {
  const exec = input.activities.filter((a) => a.eventDay && !a.isGate);
  if (exec.length === 0) return null;
  const far = addCalendarDays(input.startDay, 3650);
  const axis = new WorkAxis(input.calendar, input.startDay);
  const last = Math.max(...exec.map((e) => e.eventDay as number));
  // Schedule with the execution days free: when could each start, with the contingency the plan will carry?
  const free = input.activities.map((a) => ({ ...a, eventPin: null, fixedDay: null }));
  const first = fitToWindow({
    activities: free,
    calendar: input.calendar,
    startDay: input.startDay,
    finishDay: far,
    bufferPct: input.bufferPct,
    basis: input.basis,
  });
  // Day n must be n-1 days after the first day, so the block starts no earlier than each day allows.
  let start = input.startDay;
  for (const e of exec) {
    const day = addCalendarDays(first.schedule.byId[e.id].start, -((e.eventDay as number) - 1));
    if (day > start) start = day;
  }
  // Pinning the days moves the contingency (the gates after the event get none), so check the block against the schedule
  // it really produces, and move it later until no execution day is pushed past the day it is held to.
  for (let round = 0; round < 12; round++) {
    const event = { start, finish: addCalendarDays(start, last - 1) };
    const applied = applyEvent({
      activities: input.activities,
      goLiveId: input.goLiveId,
      calendar: input.calendar,
      startDay: input.startDay,
      basis: input.basis,
      event,
    });
    const fit = fitToWindow({
      activities: applied.activities,
      calendar: input.calendar,
      startDay: input.startDay,
      finishDay: far,
      bufferPct: input.bufferPct,
      basis: input.basis,
    });
    let later = start;
    for (const e of exec) {
      const held = addCalendarDays(start, (e.eventDay as number) - 1);
      const index = fit.schedule.byId[e.id].startIndex;
      // Pushed past its own day: it could not really start that early.
      if (index > axis.indexOnOrAfter(held)) {
        const day = addCalendarDays(axis.dayAt(index), -((e.eventDay as number) - 1));
        if (day > later) later = day;
      }
    }
    if (later === start) break;
    start = later;
  }
  return { start, finish: addCalendarDays(start, last - 1) };
}

export { preparationLateness } from "./fit";
