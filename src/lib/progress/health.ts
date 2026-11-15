import type { Day, WorkCalendar } from "@/lib/scheduler";
import {
  earnedValue,
  ragStatus,
  type EarnedValue,
  type RagInput,
  type RagResult,
  type TrackedActivity,
} from "@/lib/progress/metrics";
import type { ProgressStatus } from "@/lib/progress/rules";

/**
 * The project dashboard's health numbers (Schedule Performance Index and RAG), in one place so that the
 * dashboard and the projects list can never disagree. Pure.
 */

export interface HealthRow {
  id: string;
  wbsCode: string;
  name: string;
  parentId: string | null;
  workstreamId: string | null;
  isMilestone: boolean;
  isGate: boolean;
  status: ProgressStatus;
  percentComplete: number;
  /** The accepted plan's dates as stored. */
  plannedStart: Day | null;
  plannedFinish: Day | null;
  baselineStart: Day | null;
  baselineFinish: Day | null;
  assigneeId: string | null;
}

/**
 * The activities as the metrics see them: a group is neither a milestone nor a gate, and a row without a
 * stored planned date falls back to the current forecast.
 */
export function trackedFromRows(
  rows: readonly HealthRow[],
  forecast: Readonly<Record<string, { start: Day; finish: Day }>>
): TrackedActivity[] {
  const parents = new Set(rows.map((r) => r.parentId).filter((v): v is string => !!v));
  return rows.map((r) => {
    const group = parents.has(r.id);
    const f = forecast[r.id];
    return {
      id: r.id,
      wbsCode: r.wbsCode,
      name: r.name,
      parentId: r.parentId,
      workstreamId: r.workstreamId ?? "",
      isMilestone: !group && !r.isGate && r.isMilestone,
      isGate: !group && r.isGate,
      status: r.status,
      percentComplete: r.percentComplete,
      plannedStart: r.plannedStart ?? f?.start ?? null,
      plannedFinish: r.plannedFinish ?? f?.finish ?? null,
      baselineStart: r.baselineStart,
      baselineFinish: r.baselineFinish,
      assigneeId: r.assigneeId,
    };
  });
}

export interface HealthInput {
  tracked: readonly TrackedActivity[];
  calendar: WorkCalendar;
  today: Day;
  forecastFinish: Day | null;
  baselineFinish: Day | null;
  requestedFinish: Day | null;
  amberPct: number;
  redPct: number;
  /** Working days the preparation finishes after Event Day 1 (see `ragStatus`). */
  eventAtRiskDays?: number;
  contingencyShort?: { spareDays: number; neededDays: number; shortDays: number } | null;
  /** The project has a fixed event: the SPI is shown but does not decide the state. */
  fixedEvent?: boolean;
}

export interface Health {
  ev: EarnedValue;
  rag: RagResult;
  /** What the RAG rules were given: an export re-runs them with its own language (`ragStatus(input, L)`). */
  ragInput: RagInput;
}

export function healthOf(i: HealthInput): Health {
  const ev = earnedValue(i.tracked, i.calendar, i.today);
  const ragInput: RagInput = {
    spi: ev.spi,
    pv: ev.pv,
    fixedEvent: i.fixedEvent,
    forecastFinish: i.forecastFinish,
    baselineFinish: i.baselineFinish,
    requestedFinish: i.requestedFinish,
    amberPct: i.amberPct,
    redPct: i.redPct,
    eventAtRiskDays: i.eventAtRiskDays,
    contingencyShort: i.contingencyShort,
  };
  return { ev, rag: ragStatus(ragInput), ragInput };
}
