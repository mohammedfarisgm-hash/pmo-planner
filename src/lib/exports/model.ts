import { createCalendar, workingDaysInclusive, type Day } from "@/lib/scheduler";
import { eventAtRiskText, type PreparationCount } from "@/lib/progress/feasibility-text";
import type { Plan, DependencyType } from "@/lib/plan/types";
import { finishVarianceDays, ragStatus, type Rag } from "@/lib/progress/metrics";
import { ENGLISH, countOf, labeller, type ExportLang, type L } from "@/lib/exports/lang";
import { changeLine } from "@/lib/exports/change-lines";
import type { BufferView } from "@/lib/progress/buffer";
import type { BaselineInfo, ReadinessView, TrackingView } from "@/lib/progress/view-types";
import type { ChangeRequestView, ChangeStatus } from "@/lib/change/view-types";
import { isEventProjectType } from "@/lib/plan/project-types";
import { riskLevel, LEVEL_LABELS, type RiskLevel } from "@/lib/risks/model";
import { PROJECT_STATUS_LABELS, labelOf } from "@/lib/labels";
import { isLevelOfEffort } from "@/lib/plan/standard";

/**
 * The plain data every export is written from. One model, assembled once from the same loaders the screens
 * use (so permissions and tenant isolation are decided THERE, not here), and consumed by pure writers
 * (CSV, Excel, PDF, PowerPoint, MS Project XML). No database, no server imports.
 *
 * Dates are calendar days (`YYYY-MM-DD`). "Baseline" values come from the latest baseline version, "planned"
 * values are the accepted plan, "forecast" values are what the facts imply today.
 */

export interface ExportMeta {
  projectId: string;
  projectName: string;
  description: string;
  projectType: string;
  status: TrackingView["projectStatus"];
  /** The project status in words ("Baselined"): what every file prints. */
  statusLabel: string;
  organizationName: string;
  /** A validated raster data URL, or null. */
  logoDataUrl: string | null;
  /** The clock's "today": the date the export was made. */
  exportDate: Day;
  /** The latest baseline version, or null before the first baseline. */
  baselineVersion: number | null;
  baselineCreatedAt: string | null;
  currency: string;
  budgetAmount: number | null;
  scale: string;
  pmPosition: string;
  /** The project's owner: the project manager named on the charter. */
  projectManager: string;
  /** What the sponsor asked to be constrained and delivered (intake answers), for the charter summary. */
  constraints: string;
  deliverables: string;
  startDate: Day | null;
  /** "Event" for an event project, else "Go-live / deadline date". */
  eventLabel: string;
  /** The event (or go-live / deadline day): null when the project has no fixed date. */
  eventStart: Day | null;
  eventFinish: Day | null;
  /** How many days the event runs. */
  eventDayCount: number;
  /** The date can move (offered as a way out when the plan is too late). */
  eventFlexible: boolean;
  /** How the finish is decided: from an event, calculated forward from the earliest start, or an older fixed date. */
  dateMode: "event" | "none" | "fixed";
  requestedFinish: Day | null;
  /**
   * The contingency, now and at the baseline. The finish every export reports (`forecastFinish`, `baselineFinish`) includes
   * it; `lastActivityFinish` is where the last activity ends, and the days between are this buffer, shown as a line in the
   * schedule of every export.
   */
  buffer: BufferView | null;
  baselineBuffer: BufferView | null;
  forecastFinish: Day | null;
  baselineFinish: Day | null;
  finishVarianceDays: number | null;
  /** Working days the forecast finish is after the requested finish (null when it is not). A project in this state is RED. */
  lateByDays: number | null;
  /** Working days the preparation finishes after Event Day 1 of a fixed event (0: in time). */
  eventAtRiskDays: number;
  /** Fixed event: the preparation's working days needed vs available before Event Day 1 (null otherwise). */
  preparation: PreparationCount | null;
  rag: Rag | null;
  ragReasons: string[];
  spi: number | null;
  overallPercent: number;
}

export interface ExportCalendar {
  weekendDays: number[];
  holidays: Day[];
  /** What each holiday or blackout day is called, by day (MS Project names its calendar exceptions with it). */
  holidayNames?: Record<Day, string>;
}

export interface ExportActivity {
  id: string;
  code: string;
  name: string;
  workstreamId: string;
  workstreamName: string;
  /** 1 for a top-level activity of a workstream, 2 for its children, and so on. */
  depth: number;
  parentId: string | null;
  description: string;
  deliverable: string;
  kind: "summary" | "task" | "milestone" | "gate";
  /** Change Control, Status Reporting: a level-of-effort task that runs from its start until the closure gate. */
  levelOfEffort: boolean;
  isLeaf: boolean;
  status: string;
  percentComplete: number;
  /** Working days from the planned start to the planned finish, inclusive; 0 for milestones and gates. */
  durationDays: number;
  plannedStart: Day | null;
  plannedFinish: Day | null;
  forecastStart: Day | null;
  forecastFinish: Day | null;
  baselineStart: Day | null;
  baselineFinish: Day | null;
  actualStart: Day | null;
  actualFinish: Day | null;
  isCritical: boolean;
  startNoEarlierThan: Day | null;
  /** "Execute Day N": which day of the event this is, and the calendar day it is held to (a fixed date). */
  eventDay: number | null;
  fixedDate: Day | null;
  ownerRole: string;
  assignee: string;
  approver: string;
  predecessors: { id: string; code: string; type: DependencyType; lagDays: number }[];
}

export interface ExportWorkstream {
  id: string;
  name: string;
  description: string;
  percentComplete: number;
  start: Day | null;
  finish: Day | null;
}

export interface ExportStakeholder {
  id: string;
  name: string;
  roleTitle: string;
  isExternal: boolean;
  power: number;
  interest: number;
  quadrant: string;
  attitude: string;
  concerns: string;
  engagementStrategy: string;
  contactEmail: string;
}

export interface ExportRaci {
  /** The work the matrix covers: leaf activities and gates, in plan order. */
  activities: { id: string; code: string; name: string; isGate: boolean }[];
  stakeholders: { id: string; name: string }[];
  /** R, A, C or I, by `${activityId}|${stakeholderId}`. */
  letters: Record<string, "R" | "A" | "A/R" | "C" | "I">;
}

export interface ExportRisk {
  id: string;
  title: string;
  description: string;
  category: string;
  cause: string;
  likelihood: number;
  impact: number;
  score: number;
  level: RiskLevel;
  levelLabel: string;
  strategy: string;
  mitigationActions: string;
  ownerRole: string;
  status: string;
  trigger: string;
  workstream: string;
}

export interface ExportComm {
  audience: string;
  stakeholder: string;
  informationNeeded: string;
  format: string;
  frequency: string;
  channel: string;
  ownerRole: string;
  isRecurringMeeting: boolean;
}

export interface ExportChange {
  number: number;
  title: string;
  status: ChangeStatus;
  reason: string;
  raisedBy: string;
  raisedAt: string;
  decidedBy: string;
  decidedAt: string;
  decisionComment: string;
  /** The baseline version an approval created. */
  resultingVersion: number | null;
  baseVersion: number;
  finishBefore: Day;
  finishAfter: Day;
  finishShiftWorkingDays: number;
  selfApproved: boolean;
  selfApprovalReason: string;
  acknowledgementReason: string;
  /** One plain line per change in the request. */
  summary: string[];
  activitiesAdded: number;
  activitiesRemoved: number;
  stakeholdersChanged: number;
  raciChanges: number;
}

/** A fact the status deck's "Decisions needed" slide is built from. The AI may only phrase these. */
export interface DecisionFact {
  kind:
    | "PLAN_LATE"
    | "CHANGE_REQUEST"
    | "BASELINE_BLOCKER"
    | "REPLAN_CONFIRM"
    | "RED_RISK_NO_OWNER"
    | "OVERDUE_GATE";
  /** A complete plain sentence stating the fact, written here, never by a model. */
  text: string;
  /** What to look at: a request number, an activity code or a risk title. */
  ref: string;
}

export interface ExportModel {
  meta: ExportMeta;
  calendar: ExportCalendar;
  workstreams: ExportWorkstream[];
  activities: ExportActivity[];
  stakeholders: ExportStakeholder[];
  raci: ExportRaci;
  risks: ExportRisk[];
  comms: ExportComm[];
  changes: ExportChange[];
  baselines: BaselineInfo[];
  /** Milestones and gates, soonest first, from the dashboard. */
  upcomingMilestones: {
    code: string;
    name: string;
    kind: string;
    date: Day | null;
    status: string;
  }[];
  overdueCount: number;
  decisions: DecisionFact[];
}

// ---------------------------------------------------------------------------------------------
// Assembling the model from what the loaders return
// ---------------------------------------------------------------------------------------------

export interface RawExportInputs {
  project: {
    id: string;
    name: string;
    description: string;
    type: string;
    currency: string;
    budgetAmount: number | null;
    scale: string;
    pmPosition: string;
    ownerName: string;
    constraints: string;
    deliverables: string;
    startDate: Day | null;
    eventFlexible: boolean;
    noFixedDate: boolean;
  };
  organization: { name: string; logoUrl: string | null };
  exportDate: Day;
  /** The names of the calendar's holidays and the project's blackout days, by day. */
  holidayNames?: Record<Day, string>;
  /** The language the model's own sentences are written in (default English). */
  lang?: ExportLang;
  tracking: TrackingView;
  plan: Plan;
  stakeholders: {
    id: string;
    name: string;
    roleTitle: string;
    isExternal: boolean;
    power: number;
    interest: number;
    quadrant: string;
    attitude: string;
    concerns: string;
    engagementStrategy: string;
    contactEmail: string | null;
  }[];
  raci: {
    activities: { id: string; wbsCode: string; name: string; isGate: boolean }[];
    stakeholders: { id: string; name: string }[];
    cells: { activityId: string; stakeholderId: string; role: string }[];
  };
  risks: {
    rows: {
      id: string;
      title: string;
      description: string;
      category: string;
      cause: string;
      likelihood: number;
      impact: number;
      score: number;
      strategy: string;
      mitigationActions: string;
      ownerRole: string;
      status: string;
      trigger: string;
      workstreamId: string | null;
    }[];
    workstreams: { id: string; name: string }[];
  };
  comms: {
    rows: {
      stakeholderId: string | null;
      audienceLabel: string;
      informationNeeded: string;
      format: string;
      frequency: string;
      channel: string;
      ownerRole: string;
      isRecurringMeeting: boolean;
    }[];
  };
  changes: ChangeRequestView[];
  readiness: Pick<ReadinessView, "blockers"> | null;
}

const LETTER: Record<string, "R" | "A" | "A/R" | "C" | "I"> = {
  RESPONSIBLE: "R",
  ACCOUNTABLE: "A",
  ACCOUNTABLE_RESPONSIBLE: "A/R",
  CONSULTED: "C",
  INFORMED: "I",
};

const titleCase = (s: string) =>
  s.length === 0 ? "" : s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, " ");

/**
 * What a baseline blocker says in an Arabic export. The blocker's own sentence is written by the readiness check in English
 * (many shapes, with names and figures from several modules), so an Arabic export states the KIND of blocker in a sentence of
 * its own instead; the details are one click away in the application.
 */
export const BLOCKER_SENTENCES: Record<string, string> = {
  PLAN_INVALID: "The plan has errors that must be fixed.",
  RACI: "The RACI matrix has gaps: every activity needs one accountable person and at least one responsible person.",
  GATE_APPROVER: "An approval gate has no approver chosen.",
  NO_SCHEDULE: "There is no schedule yet.",
  SCHEDULE_CONFLICT: "The schedule has a conflict that must be resolved.",
  MISSED_FINISH: "The plan misses its finish date.",
  PENDING_REPLAN:
    "Activities have moved since the plan was last accepted: review and confirm the re-plan.",
  NO_EVENT_DATES: "The event dates are not set.",
};
/**
 * A blocker's sentence in the export's language. English is the readiness check's own sentence. For the kinds whose sentence
 * carries a figure or a name the shape is read back (so the figure is the same in Arabic); any other sentence is replaced by
 * the one for its kind.
 */
function blockerText(b: { kind: string; message: string }, L: L): string {
  if (L.lang === "en") return b.message;
  const m = b.message;
  let hit: RegExpMatchArray | null;
  if (b.kind === "PENDING_REPLAN" && (hit = m.match(/^(\d+) activit(?:y has|ies have) moved/)))
    return L("{count} moved since the plan was last accepted: review and confirm the re-plan.", {
      count: countOf(L, Number(hit[1]), "activity", "activities"),
    });
  if (b.kind === "PLAN_INVALID" && (hit = m.match(/^The plan has (\d+) errors?/)))
    return L("The plan has {count} that must be fixed.", {
      count: countOf(L, Number(hit[1]), "error"),
    });
  if (b.kind === "GATE_APPROVER" && (hit = m.match(/^(.+): choose who approves this gate\.$/)))
    return L("{label}: choose who approves this gate.", { label: hit[1] });
  if (b.kind === "MISSED_FINISH") {
    if (
      (hit = m.match(
        /^Event at risk: preparation finishes (\d+) working days? after Event Day 1\.$/
      ))
    )
      return eventAtRiskText(Number(hit[1]), L);
    if (
      (hit = m.match(
        /^The plan finishes on (\S+), (\d+) working days? after the requested finish of (\S+)\.$/
      ))
    )
      return L("The plan finishes on {finish}, {late} after the requested finish of {requested}.", {
        finish: hit[1],
        late: countOf(L, Number(hit[2]), "working day"),
        requested: hit[3],
      });
  }
  return L(BLOCKER_SENTENCES[b.kind] ?? "The plan cannot be baselined yet.");
}

/** The decisions a sponsor has to take, as facts. Nothing here comes from a model. */
export function decisionFacts(
  input: {
    /** The plan misses its date: a decision for the sponsor, whether or not it was baselined that way. */
    late?: {
      lateByDays: number | null;
      eventAtRiskDays: number;
      requestedFinish: Day | null;
      forecastFinish: Day | null;
    };
    today: Day;
    changes: readonly ExportChange[];
    readiness: RawExportInputs["readiness"];
    risks: readonly ExportRisk[];
    activities: readonly ExportActivity[];
  },
  L: L = ENGLISH
): DecisionFact[] {
  const out: DecisionFact[] = [];
  const late = input.late;
  if (late && ((late.lateByDays ?? 0) > 0 || late.eventAtRiskDays > 0)) {
    const parts: string[] = [];
    if (late.eventAtRiskDays > 0) parts.push(eventAtRiskText(late.eventAtRiskDays, L));
    if ((late.lateByDays ?? 0) > 0)
      parts.push(
        L("The plan finishes on {finish}, {late} after the requested finish of {requested}.", {
          finish: late.forecastFinish ?? "",
          late: countOf(L, late.lateByDays!, "working day"),
          requested: late.requestedFinish ?? "",
        })
      );
    out.push({
      kind: "PLAN_LATE",
      ref: "Finish",
      text: `${parts.join(" ")} ${L("The project is red until this is decided: move the date, add resources or time, or cut scope.")}`,
    });
  }
  for (const c of input.changes.filter((x) => x.status === "PENDING")) {
    const shift = c.finishShiftWorkingDays;
    out.push({
      kind: "CHANGE_REQUEST",
      ref: `#${c.number}`,
      text: L('Change request #{n} "{title}" is waiting for a decision (finish {shift}).', {
        n: c.number,
        title: c.title,
        shift:
          shift === 0
            ? L("unchanged")
            : L(shift > 0 ? "{count} later" : "{count} earlier", {
                count: countOf(L, Math.abs(shift), "working day"),
              }),
      }),
    });
  }
  for (const b of input.readiness?.blockers ?? [])
    // Drift on a baselined project is not blocking a baseline: it is a re-plan waiting to be confirmed.
    out.push(
      b.kind === "PENDING_REPLAN"
        ? {
            kind: "REPLAN_CONFIRM",
            ref: b.kind,
            text: L("Re-plan needs confirming: {message}", { message: blockerText(b, L) }),
          }
        : {
            kind: "BASELINE_BLOCKER",
            ref: b.kind,
            text: L("Baseline blocker: {message}", { message: blockerText(b, L) }),
          }
    );
  for (const r of input.risks.filter(
    (x) => x.level === "CRITICAL" && x.status !== "CLOSED" && x.ownerRole.trim() === ""
  ))
    out.push({
      kind: "RED_RISK_NO_OWNER",
      ref: r.title,
      text: L('Critical risk "{title}" (score {score}) has no owner.', {
        title: r.title,
        score: r.score,
      }),
    });
  for (const g of input.activities.filter(
    (a) =>
      a.kind === "gate" &&
      a.status !== "DONE" &&
      (a.forecastFinish ?? a.plannedFinish) !== null &&
      (a.forecastFinish ?? a.plannedFinish)! < input.today
  ))
    out.push({
      kind: "OVERDUE_GATE",
      ref: g.code,
      text: L("Gate {code} {name} was due on {date} and is not approved.", {
        code: g.code,
        name: g.name,
        date: (g.forecastFinish ?? g.plannedFinish)!,
      }),
    });
  return out;
}

export function assembleExportModel(i: RawExportInputs): ExportModel {
  const t = i.tracking;
  // The language the sentences of this model are written in (the fixed words are the writers' own business).
  const lang: ExportLang = i.lang ?? "en";
  const L = labeller(lang);
  // The RAG reasons are built again from their inputs in an Arabic model; English keeps what the tracking view says.
  const ragReasons =
    lang !== "en" && t.metrics.rag && t.metrics.ragInput
      ? ragStatus(t.metrics.ragInput, L).reasons
      : t.metrics.ragReasons;
  const cal = createCalendar({ weekendDays: t.weekendDays, holidays: t.holidayDates });
  const codeOf = new Map(t.rows.map((r) => [r.id, r.code]));
  const depsOf = new Map(i.plan.activities.map((a) => [a.id, a.dependencies]));
  const planOf = new Map(i.plan.activities.map((a) => [a.id, a]));
  const wsText = new Map(i.plan.workstreams.map((w) => [w.id, w.description]));

  // How late, in working days (the same count as the variance against the baseline).
  const lateByDays =
    t.metrics.forecastFinish &&
    t.metrics.requestedFinish &&
    t.metrics.forecastFinish > t.metrics.requestedFinish
      ? Math.max(1, finishVarianceDays(cal, t.metrics.requestedFinish, t.metrics.forecastFinish))
      : null;

  const activities: ExportActivity[] = t.rows.map((r) => {
    const days =
      r.kind === "milestone" || r.kind === "gate" || !r.plannedStart || !r.plannedFinish
        ? 0
        : workingDaysInclusive(cal, r.plannedStart, r.plannedFinish);
    return {
      id: r.id,
      code: r.code,
      name: r.name,
      workstreamId: r.workstreamId,
      workstreamName: r.workstreamName,
      depth: Math.max(1, r.code.split(".").length - 1),
      parentId: r.parentId,
      description: planOf.get(r.id)?.description ?? "",
      deliverable: planOf.get(r.id)?.deliverable ?? "",
      kind: r.kind,
      levelOfEffort: isLevelOfEffort(planOf.get(r.id)),
      isLeaf: r.isLeaf,
      status: r.status,
      percentComplete: r.percentComplete,
      // An execution day is one day on its own day, even when the working calendar has no such day.
      durationDays: planOf.get(r.id)?.eventDay || planOf.get(r.id)?.heldToLastEventDay ? 1 : days,
      plannedStart: r.plannedStart,
      plannedFinish: r.plannedFinish,
      forecastStart: r.forecastStart,
      forecastFinish: r.forecastFinish,
      baselineStart: r.baselineStart,
      baselineFinish: r.baselineFinish,
      actualStart: r.actualStart,
      actualFinish: r.actualFinish,
      isCritical: r.isCritical,
      startNoEarlierThan: r.startNoEarlierThan,
      eventDay: planOf.get(r.id)?.eventDay ?? null,
      // An execution day happens ON its day, even a weekend day or a holiday: its planned dates are that day.
      fixedDate:
        planOf.get(r.id)?.eventDay || planOf.get(r.id)?.heldToLastEventDay ? r.plannedStart : null,
      ownerRole: r.ownerRole,
      assignee: r.assigneeName ?? "",
      approver: r.approverName ?? "",
      predecessors: (depsOf.get(r.id) ?? []).map((d) => ({
        id: d.predecessorId,
        code: codeOf.get(d.predecessorId) ?? "",
        type: d.type,
        lagDays: d.lagDays,
      })),
    };
  });

  const stName = new Map(i.stakeholders.map((s) => [s.id, s.name]));
  const wsName = new Map(i.risks.workstreams.map((w) => [w.id, w.name]));
  const risks: ExportRisk[] = i.risks.rows.map((r) => {
    const level = riskLevel(r.score);
    return {
      id: r.id,
      title: r.title,
      description: r.description,
      category: titleCase(r.category),
      cause: r.cause,
      likelihood: r.likelihood,
      impact: r.impact,
      score: r.score,
      level,
      levelLabel: LEVEL_LABELS[level],
      strategy: titleCase(r.strategy),
      mitigationActions: r.mitigationActions,
      ownerRole: r.ownerRole,
      status: titleCase(r.status),
      trigger: r.trigger,
      workstream: r.workstreamId ? (wsName.get(r.workstreamId) ?? "") : "",
    };
  });
  // Risk rows keep their raw status for the facts below.
  const riskFacts = risks.map((r, k) => ({ ...r, status: i.risks.rows[k].status }));

  const changes: ExportChange[] = [...i.changes]
    .sort((a, b) => a.number - b.number)
    .map((c) => ({
      number: c.number,
      title: c.title,
      status: c.status,
      reason: c.reason,
      raisedBy: c.raisedByName ?? "",
      raisedAt: c.createdAt,
      decidedBy: c.decidedByName ?? "",
      decidedAt: c.decidedAt ?? "",
      decisionComment: c.decisionComment ?? "",
      resultingVersion: c.resultingVersion,
      baseVersion: c.baseVersion,
      finishBefore: c.impact.finish.before,
      finishAfter: c.impact.finish.after,
      finishShiftWorkingDays: c.impact.finish.shiftWorkingDays,
      selfApproved: c.selfApproved,
      selfApprovalReason: c.selfApprovalReason ?? "",
      acknowledgementReason: c.acknowledgementReason ?? "",
      summary: c.impact.summary.map((line) => changeLine(line, L)),
      activitiesAdded: c.impact.activities.added,
      activitiesRemoved: c.impact.activities.removed,
      stakeholdersChanged:
        c.impact.governance.stakeholdersAdded +
        c.impact.governance.stakeholdersEdited +
        c.impact.governance.stakeholdersRemoved,
      raciChanges: c.impact.governance.raciChanges,
    }));

  const decisions = decisionFacts(
    {
      late: {
        lateByDays,
        eventAtRiskDays: t.metrics.eventAtRiskDays,
        requestedFinish: t.metrics.requestedFinish,
        forecastFinish: t.metrics.forecastFinish,
      },
      today: i.exportDate,
      changes,
      readiness: i.readiness,
      risks: riskFacts,
      activities,
    },
    L
  );

  return {
    meta: {
      projectId: i.project.id,
      projectName: i.project.name,
      description: i.project.description,
      projectType: titleCase(i.project.type),
      status: t.projectStatus,
      statusLabel: labelOf(PROJECT_STATUS_LABELS, t.projectStatus),
      organizationName: i.organization.name,
      logoDataUrl: i.organization.logoUrl,
      exportDate: i.exportDate,
      baselineVersion: t.baseline?.version ?? null,
      baselineCreatedAt: t.baseline?.createdAt ?? null,
      currency: i.project.currency,
      budgetAmount: i.project.budgetAmount,
      scale: titleCase(i.project.scale),
      pmPosition: i.project.pmPosition,
      projectManager: i.project.ownerName,
      constraints: i.project.constraints,
      deliverables: i.project.deliverables,
      startDate: i.project.startDate,
      eventLabel: isEventProjectType(i.project.type) ? "Event" : "Go-live / deadline date",
      eventStart: t.eventDays[0] ?? null,
      eventFinish: t.eventDays.at(-1) ?? null,
      eventDayCount: t.eventDays.length,
      eventFlexible: i.project.eventFlexible,
      dateMode: i.project.noFixedDate ? "none" : t.eventDays.length > 0 ? "event" : "fixed",
      requestedFinish: t.metrics.requestedFinish,
      buffer: t.metrics.buffer,
      baselineBuffer: t.metrics.baselineBuffer,
      forecastFinish: t.metrics.forecastFinish,
      baselineFinish: t.metrics.baselineFinish,
      finishVarianceDays: t.metrics.finishVarianceDays,
      lateByDays,
      eventAtRiskDays: t.metrics.eventAtRiskDays,
      preparation: t.metrics.preparation,
      rag: t.metrics.rag,
      ragReasons,
      spi: t.metrics.spi,
      overallPercent: t.metrics.overallPercent,
    },
    calendar: {
      weekendDays: t.weekendDays,
      holidays: t.holidayDates,
      holidayNames: i.holidayNames ?? {},
    },
    workstreams: t.workstreams.map((w) => ({ ...w, description: wsText.get(w.id) ?? "" })),
    activities,
    stakeholders: i.stakeholders.map((s) => ({ ...s, contactEmail: s.contactEmail ?? "" })),
    raci: {
      activities: i.raci.activities.map((a) => ({
        id: a.id,
        code: a.wbsCode,
        name: a.name,
        isGate: a.isGate,
      })),
      stakeholders: i.raci.stakeholders.map((s) => ({ id: s.id, name: s.name })),
      letters: Object.fromEntries(
        i.raci.cells
          .filter((c) => LETTER[c.role])
          .map((c) => [`${c.activityId}|${c.stakeholderId}`, LETTER[c.role]])
      ),
    },
    risks,
    comms: i.comms.rows.map((r) => ({
      audience: r.audienceLabel,
      stakeholder: r.stakeholderId ? (stName.get(r.stakeholderId) ?? "") : "",
      informationNeeded: r.informationNeeded,
      format: r.format,
      frequency: r.frequency,
      channel: r.channel,
      ownerRole: r.ownerRole,
      isRecurringMeeting: r.isRecurringMeeting,
    })),
    changes,
    baselines: t.baselines,
    upcomingMilestones: t.upcomingMilestones.map((m) => ({
      code: m.code,
      name: m.name,
      kind: m.kind,
      date: m.forecastFinish ?? m.plannedFinish,
      status: m.status,
    })),
    overdueCount: t.overdue.length,
    decisions,
  };
}
