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
  startDate: Day | null;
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

export interface ScheduleView {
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
