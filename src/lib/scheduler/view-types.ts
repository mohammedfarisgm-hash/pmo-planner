import type { Day } from "./calendar";
import type { Feasibility } from "./fit";
import type { FeasibilityOption } from "./options";
import type { ScheduleChange, ScheduleConflict } from "./replan";
import type { DurationBasis } from "./schedule";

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
  /** A project without event dates (made before they existed) still has a requested finish. */
  finishDate: Day | null;
  calendarId: string | null;
  bufferPct: number;
  basis: DurationBasis;
  calendars: TimelineCalendar[];
  /** Blackout dates added for THIS project only. */
  projectBlackouts: { id: string; date: Day; name: string }[];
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
  /** When Go-Live Approval is planned, or null when the plan has no such gate. */
  goLiveDate: Day | null;
  /** Working days to spare between Go-Live Approval and the event (negative: that many too late). */
  spareDays: number | null;
  ready: boolean | null;
  /** The finish the plan is measured against, worked out from the event and the plan. */
  requestedFinish: Day;
}

export interface ScheduleView {
  /** Present when the project has event dates. */
  event: EventView | null;
  /** False until the timeline has dates and the plan has activities. */
  ready: boolean;
  notReadyReason: string | null;
  basis: DurationBasis;
  bufferPct: number;
  calendarName: string;
  weekendDays: number[];
  /** Holidays and blackouts that apply to this project (organization-wide plus its own). */
  holidayDates: Day[];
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
