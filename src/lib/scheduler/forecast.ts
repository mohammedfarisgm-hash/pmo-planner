import {
  WorkAxis,
  addCalendarDays,
  nextWorkingDay,
  parseDay,
  workingDaysBetween,
  workingDaysInclusive,
  type Day,
  type WorkCalendar,
} from "./calendar";
import { contingencyNumbers, contingencySetAside, fitToWindow, type Feasibility } from "./fit";
import {
  scheduledDuration,
  schedulePlan,
  type DurationBasis,
  type SchedActivity,
  type ScheduleResult,
} from "./schedule";

/**
 * The CURRENT schedule of a project: the plan as constrained and edited, adjusted for what has
 * really happened. Pure; "today" is a parameter (see `src/lib/clock.ts`).
 *
 * Before a baseline (or while nothing has started) this is just `fitToWindow`. Once work is tracked:
 *  - DONE work is pinned to its actual dates and ignores its links (history is fact);
 *  - work in progress is pinned to its actual start; its length is the working days already spent plus
 *    the work left (planned length x (1 - percent complete), rounded up);
 *  - work that has not started cannot start before today;
 *  - the contingency placed at baseline time stays fixed (`frozenBuffer`): a slip eats into it, it is
 *    not silently re-derived from the new, longer critical path.
 */

export interface ProgressFact {
  status: "NOT_STARTED" | "IN_PROGRESS" | "BLOCKED" | "DONE";
  percentComplete: number;
  actualStart: Day | null;
  actualFinish: Day | null;
}

export interface FrozenBuffer {
  bufferBefore: Readonly<Record<string, number>>;
  tailBuffer: number;
  /**
   * The contingency the plan asked for when this buffer was recorded, in working days. A baseline made before this was
   * recorded does not have it; it is then worked out from the lead-ins and the tail (`contingencySetAside`).
   */
  contingencyDays?: number | null;
}

export interface PlanScheduleInput {
  activities: readonly SchedActivity[];
  calendar: WorkCalendar;
  startDay: Day;
  /** The requested finish. */
  finishDay: Day;
  bufferPct: number;
  basis: DurationBasis;
  /** No fixed date to be ready for: the whole-window rule applies (see FitInput). */
  noPreparationCount?: boolean;
  frozenBuffer?: FrozenBuffer | null;
  progress?: Readonly<Record<string, ProgressFact>>;
  /** Required when `progress` is given. */
  today?: Day;
}

export interface PlanSchedule {
  schedule: ScheduleResult;
  feasibility: Feasibility;
  bufferBefore: Record<string, number>;
  tailBuffer: number;
  /**
   * The contingency those lead-ins and that tail stand for: what the plan asked for when they were placed. It is NOT their
   * sum (see `contingencySetAside`), and after a baseline it does not change with progress. A baseline records it.
   */
  contingencyDays: number;
  /** The same schedule with no contingency (event pins kept): the preparation is late when this one is. */
  bare: ScheduleResult;
  /** The activities as scheduled (after progress was applied). */
  adjusted: SchedActivity[];
  /** Last working day including contingency carried at the end. */
  projectedFinish: Day;
}

const later = (a: Day | null | undefined, b: Day) => (a && a > b ? a : b);

/** The working day after the one `day` falls on or next to: where an event done on `day` has its boundary. */
function dayAfter(cal: WorkCalendar, day: Day): Day {
  return nextWorkingDay(cal, addCalendarDays(nextWorkingDay(cal, day), 1));
}

/** Applies what has really happened to the plan's activities. */
export function applyProgress(
  activities: readonly SchedActivity[],
  progress: Readonly<Record<string, ProgressFact>>,
  today: Day,
  cal: WorkCalendar,
  basis: DurationBasis
): SchedActivity[] {
  parseDay(today);
  const parents = new Set(activities.map((a) => a.parentId).filter((v): v is string => !!v));
  return activities.map((a) => {
    if (parents.has(a.id)) return a; // a summary rolls up its leaves
    const f = progress[a.id];
    const planned = scheduledDuration(a, basis);
    const isEvent = planned === 0;
    const started =
      !!f &&
      (f.status === "DONE" ||
        f.status === "IN_PROGRESS" ||
        (f.status === "BLOCKED" && (f.actualStart !== null || f.percentComplete > 0)));

    if (!started) {
      // Not started: it cannot begin in the past.
      if (isEvent)
        return { ...a, startNoEarlierThan: later(a.startNoEarlierThan, dayAfter(cal, today)) };
      return { ...a, startNoEarlierThan: later(a.startNoEarlierThan, today) };
    }

    if (f.status === "DONE") {
      if (isEvent) {
        const on = f.actualFinish ?? f.actualStart ?? today;
        return {
          ...a,
          ignoreLinks: true,
          eventPin: null,
          finishBefore: null,
          fixedDay: null,
          startNoEarlierThan: dayAfter(cal, on),
        };
      }
      const start = f.actualStart ?? f.actualFinish ?? today;
      const finish = f.actualFinish ?? today;
      const length = Math.max(1, workingDaysInclusive(cal, start, finish < start ? start : finish));
      return {
        ...a,
        ignoreLinks: true,
        eventPin: null,
        finishBefore: null,
        fixedDay: null,
        // What is done happened when it happened: it no longer runs on to the end of the project.
        spanTo: null,
        startNoEarlierThan: start,
        ...flat(length),
      };
    }

    // In progress or blocked.
    if (isEvent)
      return { ...a, startNoEarlierThan: later(a.startNoEarlierThan, dayAfter(cal, today)) };
    const start = f.actualStart ?? today;
    const elapsed = Math.max(0, workingDaysBetween(cal, start, today));
    const left = Math.max(
      1,
      Math.ceil((planned * (100 - clampPct(f.percentComplete))) / 100 - 1e-9)
    );
    return {
      ...a,
      ignoreLinks: true,
      eventPin: null,
      finishBefore: null,
      fixedDay: null,
      startNoEarlierThan: start,
      ...flat(elapsed + left),
    };
  });
}

const clampPct = (n: number) => Math.min(100, Math.max(0, n));
const flat = (n: number) => ({ durationO: n, durationM: n, durationP: n });

/** Computes the current schedule. See the module comment. */
export function computePlanSchedule(input: PlanScheduleInput): PlanSchedule {
  parseDay(input.finishDay);
  const hasProgress = !!input.progress && Object.keys(input.progress).length > 0;
  let adjusted = [...input.activities];
  if (input.progress) {
    if (!input.today) throw new Error("today is required to apply progress");
    adjusted = applyProgress(adjusted, input.progress, input.today, input.calendar, input.basis);
  }
  const axis = new WorkAxis(input.calendar, input.startDay);
  const windowDays = axis.countThrough(input.finishDay);

  if (!input.frozenBuffer && !hasProgress) {
    const fit = fitToWindow({ ...input, activities: adjusted });
    return {
      schedule: fit.schedule,
      bare: fit.bare,
      feasibility: fit.feasibility,
      bufferBefore: fit.bufferBefore,
      tailBuffer: fit.tailBuffer,
      contingencyDays: fit.feasibility.contingencyDays,
      adjusted,
      projectedFinish: fit.feasibility.projectedFinish,
    };
  }

  const frozen = input.frozenBuffer ?? { bufferBefore: {}, tailBuffer: 0 };
  const schedule = schedulePlan(adjusted, {
    calendar: input.calendar,
    startDay: input.startDay,
    deadlineDay: input.finishDay,
    basis: input.basis,
    bufferBefore: frozen.bufferBefore,
  });
  const requiredDays = schedule.finishIndex + frozen.tailBuffer;
  const fits = requiredDays <= windowDays;
  const projectedFinish = axis.dayAt(Math.max(0, requiredDays - 1));
  const base = schedulePlan(adjusted, {
    calendar: input.calendar,
    startDay: input.startDay,
    deadlineDay: input.finishDay,
    basis: input.basis,
  });
  // What the baseline set aside: the number it recorded, or (an older baseline) the one its lead-ins and tail stand for.
  const setAside =
    frozen.contingencyDays ??
    contingencySetAside(frozen, adjusted.find((a) => a.holdsContingency && a.isGate)?.id ?? null);
  // With the event's pins in the schedule the difference between the two schedules also contains the wait for the event,
  // so the contingency is what the baseline set aside: the same number the plan was told before the baseline.
  const bufferDays = adjusted.some((a) => a.eventPin || a.finishBefore)
    ? setAside
    : requiredDays - base.finishIndex;
  return {
    schedule,
    bare: base,
    bufferBefore: { ...frozen.bufferBefore },
    tailBuffer: frozen.tailBuffer,
    contingencyDays: setAside,
    adjusted,
    projectedFinish,
    feasibility: {
      startDay: axis.first,
      startAdjusted: axis.first !== input.startDay,
      requestedFinish: input.finishDay,
      windowDays,
      criticalPathDays: base.finishIndex,
      bufferDays,
      requiredDays,
      projectedFinish,
      ...contingencyNumbers({
        activities: adjusted,
        bare: base,
        calendar: input.calendar,
        startDay: input.startDay,
        basis: input.basis,
        noPreparationCount: input.noPreparationCount,
        // Work that has begun is counted from today: what is left, not what has gone.
        countFrom: input.today,
        windowDays,
        fits,
        shortfallDays: fits ? 0 : requiredDays - windowDays,
        slackDays: fits ? windowDays - requiredDays : 0,
        contingencyDays: bufferDays,
      }),
    },
  };
}
