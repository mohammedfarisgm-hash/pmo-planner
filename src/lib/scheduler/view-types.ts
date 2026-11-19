import type { Day } from "./calendar";
import type { LatestSafeStarts } from "./event";
import type { Feasibility } from "./fit";
import type { FeasibilityOption } from "./options";
import type { ScheduleChange, ScheduleConflict } from "./replan";
import type { DurationBasis } from "./schedule";
import type { PreparationCount } from "@/lib/progress/feasibility-text";

/**
 * Plain data the wizard's timeline and schedule steps exchange with the server. No imports
 * from the server or the database, so client components can use these types freely.
 */

export interface TimelineCalendar {
  id: string;
  name: string;
  /** 0 = Sunday ... 6 = Saturday. */
  weekendDays: number[];
  /** Organization-wide holidays and blackouts of this calendar, managed by the Org Admin. */
  holidays: { id: string; date: Day; name: string; isBlackout: boolean }[];
}

export interface TimelineView {
  /** The earliest day work on the project can start. */
  startDate: Day | null;
  /** The event (or go-live / delivery period) itself. */
  eventStartDate: Day | null;
  eventFinishDate: Day | null;
  /** The date can move: "move it later" is then offered as a way out when the plan is too late. */
  eventFlexible: boolean;
  /** No fixed date: schedule forward from the earliest start and calculate the finish. */
  noFixedDate: boolean;
  /** The project type (event types are asked for event dates, the others for a go-live / deadline date). */
  projectType: string;
  /** A project without event dates (made before they existed) still has a requested finish. */
  finishDate: Day | null;
  calendarId: string | null;
  bufferPct: number;
  /**
   * With a fixed date this project holds its whole contingency in front of Go-Live Approval (every project made since
   * that rule); false for a project that existed before, which shares it out in front of the approval gates.
   */
  contingencyBeforeGoLive: boolean;
  basis: DurationBasis;
  calendars: TimelineCalendar[];
  /** Blackout dates added for THIS project only. */
  projectBlackouts: { id: string; date: Day; name: string }[];
  /** Today (`todayDay()`): an earliest start that has passed is counted from it. */
  today: Day;
  canEdit: boolean;
}

export interface ScheduleRow {
  id: string;
  name: string;
  code: string;
  kind: "workstream" | "summary" | "task" | "milestone" | "gate";
  start: Day;
  end: Day;
  isCritical: boolean;
  /** Negative float: it cannot be done in time for the date it is held to (an event day, or what it waits for). */
  atRisk?: boolean;
  parentId: string | null;
  dependsOn: string[];
  detail?: string;
}

export interface GateView {
  id: string;
  code: string;
  name: string;
  date: Day;
  /** Working days of contingency placed before this gate. */
  bufferBefore: number;
  approverStakeholderId: string | null;
  approverName: string | null;
  /** True when the approver shown is a suggestion that has not been saved yet. */
  approverIsDefault: boolean;
}

/** The event, and whether the preparation is ready for it. */
export interface EventView {
  start: Day;
  finish: Day;
  /** The first working day on or after the event's start: where the delivery work is held until. */
  deliveryDay: Day;
  /** Every day the event runs, to draw on the Gantt chart. */
  days: Day[];
  /** When Go-Live Approval is planned, or null when the plan has no such gate. */
  goLiveDate: Day | null;
  /** Working days to spare between Go-Live Approval and the event (negative: that many too late). */
  spareDays: number | null;
  ready: boolean | null;
  /** The finish the plan is measured against, worked out from the event and the plan. */
  requestedFinish: Day;
  /** Working days the preparation finishes after Event Day 1 (0 when it is in time). */
  preparationLateDays: number;
}

/** The latest safe starts and, for a fixed event, the preparation count shown beside them (Step 5). */
export type SafeStartInfo = LatestSafeStarts & { preparation: PreparationCount | null };

export interface ScheduleView {
  /** Present when the project has event dates. */
  event: EventView | null;
  /** How the finish is decided: from an event, from nothing (calculated forward), or an older fixed finish date. */
  mode: "event" | "none" | "fixed";
  /** Every day the event runs (its dates, or the block the execution days fall in), for the Gantt chart. */
  eventDays: Day[];
  /** The event date may move (offered as an option when the plan is too late). */
  eventFlexible: boolean;
  /** The last working day work can start and still be ready in time. */
  latestSafeStart: LatestSafeStarts;
  /** False until the timeline has dates and the plan has activities. */
  ready: boolean;
  notReadyReason: string | null;
  basis: DurationBasis;
  bufferPct: number;
  calendarName: string;
  weekendDays: number[];
  /** Holidays and blackouts that apply to this project (organization-wide plus its own). */
  holidayDates: Day[];
  /** The earliest start has passed (before the first baseline): work is counted from today, and the page says so. */
  startPassed: { earliestStart: Day; countedFrom: Day } | null;
  rows: ScheduleRow[];
  feasibility: Feasibility | null;
  options: FeasibilityOption[];
  conflicts: ScheduleConflict[];
  /** What differs from the last saved schedule (empty on first run). */
  changes: ScheduleChange[];
  hasSavedSchedule: boolean;
  gates: GateView[];
  stakeholders: { id: string; name: string; roleTitle: string }[];
  criticalCount: number;
  activityCount: number;
  canEdit: boolean;
}
