import { PREPARATION_COUNT_EXPLAINED, preparationCountText } from "@/lib/progress/feasibility-text";
import { createCalendar, workingDaysBetween, type Day } from "@/lib/scheduler";
import type { ExportActivity, ExportModel } from "@/lib/exports/model";
import { bufferText } from "@/lib/progress/buffer";

/**
 * The tables the Excel workbook and the CSV files are written from, so the two always carry the same data.
 * Pure. A table is plain: typed columns and rows. The writers decide how a cell is stored and make every
 * text cell safe (see `sanitize.ts`).
 */

export type CellValue = string | number | boolean | null;
export type ColumnKind = "text" | "date" | "number" | "bool";

export interface ExportColumn {
  header: string;
  key: string;
  kind: ColumnKind;
  width?: number;
}

export const TABLE_IDS = [
  "timeline",
  "schedule",
  "stakeholders",
  "raci",
  "risks",
  "comms",
  "milestones",
  "changes",
] as const;
export type TableId = (typeof TABLE_IDS)[number];

export interface ExportTable {
  id: TableId;
  /** The worksheet name (31 characters at most). */
  sheet: string;
  columns: ExportColumn[];
  rows: Record<string, CellValue>[];
}

const col = (header: string, key: string, kind: ColumnKind = "text", width = 16): ExportColumn => ({
  header,
  key,
  kind,
  width,
});

const KIND_LABEL: Record<ExportActivity["kind"], string> = {
  summary: "Group",
  task: "Task",
  milestone: "Milestone",
  gate: "Approval gate",
};

const STATUS_LABEL: Record<string, string> = {
  NOT_STARTED: "Not started",
  IN_PROGRESS: "In progress",
  BLOCKED: "Blocked",
  DONE: "Done",
};

export const CHANGE_STATUS_LABEL: Record<string, string> = {
  PENDING: "Pending",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  WITHDRAWN: "Withdrawn",
};

/** "2.3 FS+2d": a predecessor with its link type and lag. */
export function predecessorText(p: { code: string; type: string; lagDays: number }): string {
  const lag = p.lagDays === 0 ? "" : `${p.lagDays > 0 ? "+" : ""}${p.lagDays}d`;
  return `${p.code} ${p.type}${lag}`.trim();
}

const day = (d: Day | null): CellValue => d;
const dateOnly = (iso: string): CellValue => (iso ? iso.slice(0, 10) : null);

function scheduleTable(m: ExportModel): ExportTable {
  return {
    id: "schedule",
    sheet: "WBS & Schedule",
    columns: [
      col("WBS", "code", "text", 9),
      col("Activity", "name", "text", 44),
      col("Workstream", "workstream", "text", 22),
      col("Type", "type", "text", 14),
      col("Status", "status", "text", 13),
      col("% complete", "percent", "number", 11),
      col("Duration (working days)", "duration", "number", 12),
      col("Planned start", "plannedStart", "date"),
      col("Planned finish", "plannedFinish", "date"),
      col("Baseline start", "baselineStart", "date"),
      col("Baseline finish", "baselineFinish", "date"),
      col("Forecast finish", "forecastFinish", "date"),
      col("Actual start", "actualStart", "date"),
      col("Actual finish", "actualFinish", "date"),
      col("Critical", "critical", "bool", 9),
      col("Predecessors", "predecessors", "text", 26),
      col("Start no earlier than", "snet", "date"),
      col("Event day", "eventDay", "number", 10),
      col("Fixed date", "fixedDate", "date"),
      col("Owner role", "ownerRole", "text", 20),
      col("Assigned to", "assignee", "text", 18),
      col("Approver", "approver", "text", 18),
    ],
    rows: [
      ...m.activities.map((a) => ({
        code: a.code,
        name: a.name,
        workstream: a.workstreamName,
        type: a.levelOfEffort ? "Level of effort" : KIND_LABEL[a.kind],
        status: STATUS_LABEL[a.status] ?? a.status,
        percent: a.percentComplete,
        duration: a.durationDays,
        plannedStart: day(a.plannedStart),
        plannedFinish: day(a.plannedFinish),
        baselineStart: day(a.baselineStart),
        baselineFinish: day(a.baselineFinish),
        forecastFinish: day(a.forecastFinish),
        actualStart: day(a.actualStart),
        actualFinish: day(a.actualFinish),
        critical: a.isCritical,
        predecessors: a.predecessors.map(predecessorText).join(", "),
        snet: day(a.startNoEarlierThan),
        eventDay: a.eventDay,
        fixedDate: day(a.fixedDate),
        ownerRole: a.ownerRole,
        assignee: a.assignee,
        approver: a.approver,
      })),
      ...bufferRows(m),
    ],
  };
}

/**
 * The contingency carried at the end of the project, as a line of the schedule. The last activity ends before the finish the
 * exports quote; this line is the days between, so every date can be explained.
 */
function bufferRows(m: ExportModel): Record<string, CellValue>[] {
  const b = m.meta.buffer;
  if (!b || b.tailDays === 0 || !b.tailStart || !b.tailFinish) return [];
  const bb = m.meta.baselineBuffer;
  return [
    {
      code: "",
      name: "Project contingency buffer (end of project)",
      workstream: "",
      type: "Buffer",
      status: "",
      percent: null,
      duration: b.tailDays,
      plannedStart: day(b.tailStart),
      plannedFinish: day(b.tailFinish),
      baselineStart: day(bb?.tailStart ?? null),
      baselineFinish: day(bb?.tailFinish ?? null),
      forecastFinish: day(b.tailFinish),
      actualStart: null,
      actualFinish: null,
      critical: false,
      predecessors: "",
      snet: null,
      eventDay: null,
      fixedDate: null,
      ownerRole: "",
      assignee: "",
      approver: "",
    },
  ];
}

function stakeholdersTable(m: ExportModel): ExportTable {
  return {
    id: "stakeholders",
    sheet: "Stakeholders",
    columns: [
      col("Stakeholder", "name", "text", 28),
      col("Role", "role", "text", 26),
      col("External", "external", "bool", 10),
      col("Power (1-5)", "power", "number", 11),
      col("Interest (1-5)", "interest", "number", 12),
      col("Quadrant", "quadrant", "text", 18),
      col("Attitude", "attitude", "text", 12),
      col("Concerns", "concerns", "text", 40),
      col("Engagement strategy", "strategy", "text", 40),
      col("Email", "email", "text", 26),
    ],
    rows: m.stakeholders.map((s) => ({
      name: s.name,
      role: s.roleTitle,
      external: s.isExternal,
      power: s.power,
      interest: s.interest,
      quadrant: s.quadrant.toLowerCase().replace(/_/g, " "),
      attitude: s.attitude.toLowerCase(),
      concerns: s.concerns,
      strategy: s.engagementStrategy,
      email: s.contactEmail,
    })),
  };
}

function raciTable(m: ExportModel): ExportTable {
  const columns: ExportColumn[] = [
    col("WBS", "code", "text", 9),
    col("Activity", "name", "text", 44),
    ...m.raci.stakeholders.map((s, i) => col(s.name, `s${i}`, "text", 14)),
  ];
  return {
    id: "raci",
    sheet: "RACI",
    columns,
    rows: m.raci.activities.map((a) => ({
      code: a.code,
      name: a.name,
      ...Object.fromEntries(
        m.raci.stakeholders.map((s, i) => [`s${i}`, m.raci.letters[`${a.id}|${s.id}`] ?? ""])
      ),
    })),
  };
}

function risksTable(m: ExportModel): ExportTable {
  return {
    id: "risks",
    sheet: "Risks",
    columns: [
      col("Risk", "title", "text", 34),
      col("Description", "description", "text", 44),
      col("Category", "category", "text", 14),
      col("Cause", "cause", "text", 30),
      col("Likelihood (1-5)", "likelihood", "number", 12),
      col("Impact (1-5)", "impact", "number", 11),
      col("Score", "score", "number", 8),
      col("Level", "level", "text", 10),
      col("Strategy", "strategy", "text", 12),
      col("Mitigation actions", "mitigation", "text", 44),
      col("Owner role", "owner", "text", 20),
      col("Status", "status", "text", 12),
      col("Trigger", "trigger", "text", 30),
      col("Workstream", "workstream", "text", 20),
    ],
    rows: m.risks.map((r) => ({
      title: r.title,
      description: r.description,
      category: r.category,
      cause: r.cause,
      likelihood: r.likelihood,
      impact: r.impact,
      score: r.score,
      level: r.levelLabel,
      strategy: r.strategy,
      mitigation: r.mitigationActions,
      owner: r.ownerRole,
      status: r.status,
      trigger: r.trigger,
      workstream: r.workstream,
    })),
  };
}

function commsTable(m: ExportModel): ExportTable {
  return {
    id: "comms",
    sheet: "Communication Plan",
    columns: [
      col("Audience", "audience", "text", 26),
      col("Stakeholder", "stakeholder", "text", 24),
      col("Information needed", "info", "text", 40),
      col("Format", "format", "text", 18),
      col("Frequency", "frequency", "text", 14),
      col("Channel", "channel", "text", 14),
      col("Owner role", "owner", "text", 20),
      col("Recurring meeting", "meeting", "bool", 12),
    ],
    rows: m.comms.map((c) => ({
      audience: c.audience,
      stakeholder: c.stakeholder,
      info: c.informationNeeded,
      format: c.format,
      frequency: c.frequency,
      channel: c.channel,
      owner: c.ownerRole,
      meeting: c.isRecurringMeeting,
    })),
  };
}

function milestonesTable(m: ExportModel): ExportTable {
  const cal = createCalendar({
    weekendDays: m.calendar.weekendDays,
    holidays: m.calendar.holidays,
  });
  const rows = m.activities
    .filter((a) => a.kind === "milestone" || a.kind === "gate")
    .map((a) => {
      const forecast = a.forecastFinish ?? a.plannedFinish;
      return {
        code: a.code,
        name: a.name,
        type: a.levelOfEffort ? "Level of effort" : KIND_LABEL[a.kind],
        workstream: a.workstreamName,
        planned: day(a.plannedFinish),
        baseline: day(a.baselineFinish),
        forecast: day(forecast),
        variance:
          a.baselineFinish && forecast ? workingDaysBetween(cal, a.baselineFinish, forecast) : null,
        status: STATUS_LABEL[a.status] ?? a.status,
        approver: a.approver,
        critical: a.isCritical,
      };
    })
    .sort(
      (x, y) =>
        String(x.forecast ?? "9999").localeCompare(String(y.forecast ?? "9999")) ||
        x.code.localeCompare(y.code, undefined, { numeric: true })
    );
  return {
    id: "milestones",
    sheet: "Milestones",
    columns: [
      col("WBS", "code", "text", 9),
      col("Milestone or gate", "name", "text", 44),
      col("Type", "type", "text", 14),
      col("Workstream", "workstream", "text", 22),
      col("Planned date", "planned", "date"),
      col("Baseline date", "baseline", "date"),
      col("Forecast date", "forecast", "date"),
      col("Variance vs baseline (working days)", "variance", "number", 16),
      col("Status", "status", "text", 13),
      col("Approver", "approver", "text", 20),
      col("Critical", "critical", "bool", 9),
    ],
    rows,
  };
}

/**
 * The change log: EVERY request (approved, rejected, withdrawn and pending) with its status, because the
 * Excel file is the audit copy. (The PDF shows approved requests only.)
 */
function changesTable(m: ExportModel): ExportTable {
  return {
    id: "changes",
    sheet: "Change Log",
    columns: [
      col("Request", "number", "number", 9),
      col("Title", "title", "text", 34),
      col("Status", "status", "text", 12),
      col("Raised by", "raisedBy", "text", 20),
      col("Raised on", "raisedAt", "date"),
      col("Decided by", "decidedBy", "text", 20),
      col("Decided on", "decidedAt", "date"),
      col("Reason", "reason", "text", 44),
      col("Decision comment", "comment", "text", 36),
      col("Baseline version created", "version", "number", 12),
      col("Based on baseline version", "base", "number", 12),
      col("Finish before", "finishBefore", "date"),
      col("Finish after", "finishAfter", "date"),
      col("Finish shift (working days)", "shift", "number", 13),
      col("Activities added", "added", "number", 10),
      col("Activities removed", "removed", "number", 10),
      col("Stakeholders changed", "stakeholders", "number", 12),
      col("RACI assignments changed", "raci", "number", 12),
      col("Approved by the person who raised it", "selfApproved", "bool", 14),
      col("Self-approval justification", "selfReason", "text", 36),
      col("Missed-finish acknowledgement", "ack", "text", 36),
      col("Changes", "summary", "text", 60),
    ],
    rows: m.changes.map((c) => ({
      number: c.number,
      title: c.title,
      status: CHANGE_STATUS_LABEL[c.status] ?? c.status,
      raisedBy: c.raisedBy,
      raisedAt: dateOnly(c.raisedAt),
      decidedBy: c.decidedBy,
      decidedAt: dateOnly(c.decidedAt),
      reason: c.reason,
      comment: c.decisionComment,
      version: c.resultingVersion,
      base: c.baseVersion,
      finishBefore: day(c.finishBefore),
      finishAfter: day(c.finishAfter),
      shift: c.finishShiftWorkingDays,
      added: c.activitiesAdded,
      removed: c.activitiesRemoved,
      stakeholders: c.stakeholdersChanged,
      raci: c.raciChanges,
      selfApproved: c.selfApproved,
      selfReason: c.selfApprovalReason,
      ack: c.acknowledgementReason,
      summary: c.summary.join("\n"),
    })),
  };
}

/** The dates the schedule was built from: earliest start, the event (and each day held to its date) and the finish. */
function timelineTable(m: ExportModel): ExportTable {
  const t = m.meta;
  const rows: Record<string, CellValue>[] = [];
  const add = (item: string, date: Day | null, note = "") =>
    rows.push({ item, date: day(date), note });
  add("Earliest day work can start", t.startDate);
  if (t.eventStart) {
    add(
      `${t.eventLabel} start`,
      t.eventStart,
      t.eventDayCount > 1 ? `${t.eventDayCount} days` : ""
    );
    if (t.eventFinish && t.eventFinish !== t.eventStart)
      add(`${t.eventLabel} finish`, t.eventFinish);
    for (const a of m.activities.filter((x) => x.fixedDate))
      add(
        `${a.code} ${a.name}`,
        a.fixedDate,
        "Held to this day, even if it is a weekend day or a holiday"
      );
    rows.push({
      item: "Date flexible",
      date: null,
      note: t.eventFlexible ? "Yes: the date can move" : "No: the plan has to fit the date",
    });
  } else
    rows.push({
      item: "Fixed date",
      date: null,
      note: t.dateMode === "none" ? "No fixed date: the finish is calculated" : "",
    });
  if (t.preparation)
    rows.push({
      item: "Preparation (working days)",
      date: null,
      note: `${preparationCountText(t.preparation)} ${PREPARATION_COUNT_EXPLAINED}`,
    });
  // A fixed-date event has no finish target: its finish is only calculated, so no "Requested finish" row.
  if (t.dateMode !== "event") add("Requested finish", t.requestedFinish);
  // The last activity ends before the finish when contingency is carried at the end: say so, so no date looks wrong.
  if (t.buffer?.lastActivityFinish) add("Last activity finishes", t.buffer.lastActivityFinish);
  add(
    "Forecast finish",
    t.forecastFinish,
    t.buffer && t.buffer.tailDays > 0 ? "Includes the contingency buffer" : ""
  );
  add(
    "Baseline finish",
    t.baselineFinish,
    t.baselineBuffer && t.baselineBuffer.tailDays > 0 ? "Includes the contingency buffer" : ""
  );
  if (t.buffer) rows.push({ item: "Contingency buffer", date: null, note: bufferText(t.buffer) });
  return {
    id: "timeline",
    sheet: "Timeline",
    columns: [
      col("Item", "item", "text", 44),
      col("Date", "date", "date"),
      col("Note", "note", "text", 50),
    ],
    rows,
  };
}

export function buildTables(m: ExportModel): ExportTable[] {
  return [
    timelineTable(m),
    scheduleTable(m),
    stakeholdersTable(m),
    raciTable(m),
    risksTable(m),
    commsTable(m),
    milestonesTable(m),
    changesTable(m),
  ];
}

export function buildTable(m: ExportModel, id: TableId): ExportTable {
  return buildTables(m).find((t) => t.id === id)!;
}
