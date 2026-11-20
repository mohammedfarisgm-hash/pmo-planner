import type { Day, Feasibility, ScheduleChange, ScheduleConflict } from "@/lib/scheduler";
import type { Rag, RagInput } from "./metrics";
import type { ProgressStatus } from "./rules";
import type { Blocker, ReadinessWarning } from "@/lib/baseline/readiness";
import type { BufferView } from "./buffer";
import type { PreparationCount } from "./feasibility-text";

/**
 * Plain data the tracking screens (dashboard, Gantt, progress, history) exchange with the server.
 * No imports from the server or the database, so client components can use these freely.
 */

export interface TrackedRow {
  id: string;
  parentId: string | null;
  workstreamId: string;
  workstreamName: string;
  code: string;
  name: string;
  kind: "summary" | "task" | "milestone" | "gate";
  isLeaf: boolean;
  status: ProgressStatus;
  percentComplete: number;
  /** The plan as currently accepted (what the Gantt bar shows). */
  plannedStart: Day | null;
  plannedFinish: Day | null;
  /** What the schedule would be given what has really happened (differs from planned until re-plan). */
  forecastStart: Day | null;
  forecastFinish: Day | null;
  baselineStart: Day | null;
  baselineFinish: Day | null;
  actualStart: Day | null;
  actualFinish: Day | null;
  isCritical: boolean;
  /** Negative float: it cannot be done in time for the date it is held to. */
  atRisk?: boolean;
  dependsOn: string[];
  /** "Start no earlier than", visible and removable in the activity editor. */
  startNoEarlierThan: Day | null;
  assigneeId: string | null;
  assigneeName: string | null;
  ownerRole: string;
  approverName: string | null;
}

export interface WorkstreamProgress {
  id: string;
  name: string;
  percentComplete: number;
  start: Day | null;
  finish: Day | null;
}

export interface TopRisk {
  id: string;
  title: string;
  score: number;
  likelihood: number;
  impact: number;
  status: string;
  ownerRole: string;
}

export interface BaselineInfo {
  version: number;
  createdAt: string;
  createdByName: string | null;
  /** Why this version was set (required from version 2). */
  reason: string | null;
  /** Present when the baseline was approved although the finish date was missed. */
  acknowledgement: { reason: string; shortfallDays: number } | null;
  projectedFinish: Day;
  requestedFinish: Day;
  /** The fixed event this baseline was made for (null: none). When set, no "requested finish" is shown. */
  event: { start: Day; finish: Day } | null;
  activityCount: number;
}

export interface ReplanView {
  /** Differences between the accepted plan and the schedule the facts now imply. */
  changes: ScheduleChange[];
  conflicts: ScheduleConflict[];
  /** Hash of what the user is shown; confirming sends it back so only that diff can be applied. */
  hash: string;
  feasibility: Feasibility | null;
}

export interface TrackingView {
  projectId: string;
  projectName: string;
  projectStatus: "DRAFT" | "PLANNING" | "BASELINED" | "EXECUTING" | "CLOSED";
  /** The clock's "today". */
  today: Day;
  /** The earliest start as scheduled: its first working day (null while there is no schedule). */
  startDay: Day | null;
  ready: boolean;
  notReadyReason: string | null;
  weekendDays: number[];
  holidayDates: Day[];
  /** Every day the event runs (empty when there is none): drawn as a band on the Gantt chart. */
  eventDays: Day[];
  baseline: BaselineInfo | null;
  baselines: BaselineInfo[];
  rows: TrackedRow[];
  workstreams: WorkstreamProgress[];
  metrics: {
    overallPercent: number;
    spi: number | null;
    plannedValue: number;
    earnedValue: number;
    rag: Rag | null;
    ragReasons: string[];
    /** The inputs of the RAG rules (set while the project is tracked): an export builds the reasons again in its own language. */
    ragInput?: RagInput | null;
    forecastFinish: Day | null;
    baselineFinish: Day | null;
    requestedFinish: Day | null;
    /** Working days the forecast is after (+) or before (-) the baseline finish. */
    finishVarianceDays: number | null;
    forecastFits: boolean | null;
    /** True for a project with fixed event dates: there is no finish target, the finish is only calculated. */
    fixedDate: boolean;
    /** Fixed date, preparation in time, contingency not fully fitting (AMBER); null otherwise. */
    contingencyShort: { spareDays: number; neededDays: number; shortDays: number } | null;
    /** Working days the preparation finishes after Event Day 1 (0: in time, or no fixed event). */
    eventAtRiskDays: number;
    /** Fixed event: the preparation's working days needed against available before Event Day 1 (null otherwise). */
    preparation: PreparationCount | null;
    /** The contingency in the current forecast, and in the latest baseline. */
    buffer: BufferView | null;
    baselineBuffer: BufferView | null;
  };
  upcomingMilestones: TrackedRow[];
  overdue: TrackedRow[];
  dueThisWeek: TrackedRow[];
  topRisks: TopRisk[];
  /** Every risk in the register, open or not (0: the register is empty). */
  riskCount: number;
  replan: ReplanView | null;
  members: { id: string; name: string }[];
  /** The plan may be rescheduled and re-baselined by this user. */
  canEdit: boolean;
  canBaseline: boolean;
  /** This user may report progress (all work, or only what is assigned to them). */
  canUpdateProgress: boolean;
  canReportAll: boolean;
  userId: string;
}

export interface ReadinessView {
  blockers: Blocker[];
  /** Worth a look; never blocks. */
  warnings: ReadinessWarning[];
  missedFinish: Blocker | null;
  canApprove: boolean;
  needsAcknowledgement: boolean;
  /** Whether the project already has a baseline. */
  baselined: boolean;
  nextVersion: number;
  gates: {
    id: string;
    code: string;
    name: string;
    date: Day | null;
    approverStakeholderId: string | null;
    approverName: string | null;
    suggestedApproverId: string | null;
    suggestedApproverName: string | null;
  }[];
  milestones: {
    id: string;
    code: string;
    name: string;
    date: Day | null;
    status: ProgressStatus;
  }[];
  stakeholders: { id: string; name: string; roleTitle: string }[];
  canBaseline: boolean;
}

/** What a drag or the constraint editor would change, for the confirm dialog. Nothing is saved yet. */
export interface RescheduleView {
  change: import("@/lib/scheduler").RescheduleChange;
  patch: import("@/lib/scheduler").ReschedulePatch;
  snapped: { start?: Day; end?: Day };
  changes: ScheduleChange[];
  conflicts: ScheduleConflict[];
  blocked: import("@/lib/scheduler").DependencyBlock | null;
  /** False when confirming would change nothing, for example a drop the links do not allow. */
  applicable: boolean;
  before: { finish: Day; fits: boolean };
  /** `fixedEvent`: the plan is held to event dates, so a miss is "short before the event", not a requested finish. */
  after: { finish: Day; fits: boolean; shortfallDays: number; fixedEvent: boolean };
  /** Sent back to apply exactly this proposal. */
  hash: string;
}
