import { WorkAxis, type Day, type WorkCalendar, addCalendarDays } from "./calendar";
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
  let pinned = 0;
  const pinnedActivities = activities.map((a): SchedActivity => {
    const leaf = !groups.has(a.id);
    if (!leaf || a.isGate || !reach.has(a.id)) return { ...a, eventPin: null };
    pinned++;
    // Delivery work starts with the event; the closing items (standard items) start once it is over.
    return { ...a, eventPin: a.protected ? afterEvent : event.start };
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
    goLiveDate: gate ? gate.finish : null,
    spareDays: spare,
    ready: spare === null ? null : spare >= 0,
  };
}
