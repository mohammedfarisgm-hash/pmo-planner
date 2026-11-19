import { preparationCountText, preparationExplained } from "@/lib/progress/feasibility-text";
import { createCalendar, workingDaysBetween, type Day } from "@/lib/scheduler";
import type { ExportActivity, ExportModel } from "@/lib/exports/model";
import { bufferText } from "@/lib/progress/buffer";
import { labeller, type ExportLang, type L } from "@/lib/exports/lang";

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
  /**
   * Rows that only a file of ONE table carries, after the others (the CSV writer adds them; the workbook does not, it
   * says the same on another sheet). The schedule's contingency sentence: a schedule CSV travels without the Timeline.
   */
  flatFileRows?: Record<string, CellValue>[];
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

/** "Contingency buffer: <the sentence>": the last line of a schedule CSV. */
export const contingencyLine = (sentence: string, L: L) =>
  `${L("Contingency buffer")}: ${sentence}`;

function scheduleTable(m: ExportModel, L: L): ExportTable {
  return {
    id: "schedule",
    sheet: L("WBS & Schedule"),
    columns: [
      col(L("WBS"), "code", "text", 9),
      col(L("Activity"), "name", "text", 44),
      col(L("Workstream"), "workstream", "text", 22),
      col(L("Type"), "type", "text", 14),
      col(L("Status"), "status", "text", 13),
      col(L("% complete"), "percent", "number", 11),
      col(L("Duration (working days)"), "duration", "number", 12),
      col(L("Planned start"), "plannedStart", "date"),
      col(L("Planned finish"), "plannedFinish", "date"),
      col(L("Baseline start"), "baselineStart", "date"),
      col(L("Baseline finish"), "baselineFinish", "date"),
      col(L("Forecast finish"), "forecastFinish", "date"),
      col(L("Actual start"), "actualStart", "date"),
      col(L("Actual finish"), "actualFinish", "date"),
      col(L("Critical"), "critical", "bool", 9),
      col(L("Predecessors"), "predecessors", "text", 26),
      col(L("Start no earlier than"), "snet", "date"),
      col(L("Event day"), "eventDay", "number", 10),
      col(L("Fixed date"), "fixedDate", "date"),
      col(L("Owner role"), "ownerRole", "text", 20),
      col(L("Assigned to"), "assignee", "text", 18),
      col(L("Approver"), "approver", "text", 18),
    ],
    rows: [
      ...m.activities.map((a) => ({
        code: a.code,
        name: a.name,
        workstream: a.workstreamName,
        type: L(a.levelOfEffort ? "Level of effort" : KIND_LABEL[a.kind]),
        status: L(STATUS_LABEL[a.status] ?? a.status),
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
      ...bufferRows(m, L),
    ],
    // The sentence the Timeline carries ("6 working days of contingency set aside, 4 left. ..."), as a last line in the
    // activity column: the other cells of the line are empty, so a spreadsheet's totals and filters are not disturbed.
    flatFileRows: m.meta.buffer ? [{ name: contingencyLine(bufferText(m.meta.buffer, L), L) }] : [],
  };
}

/**
 * The contingency carried at the end of the project, as a line of the schedule. The last activity ends before the finish the
 * exports quote; this line is the days between, so every date can be explained.
 */
function bufferRows(m: ExportModel, L: L): Record<string, CellValue>[] {
  const b = m.meta.buffer;
  if (!b || b.tailDays === 0 || !b.tailStart || !b.tailFinish) return [];
  const bb = m.meta.baselineBuffer;
  return [
    {
      code: "",
      name: L("Project contingency buffer (end of project)"),
      workstream: "",
      type: L("Buffer"),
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

function stakeholdersTable(m: ExportModel, L: L): ExportTable {
  return {
    id: "stakeholders",
    sheet: L("Stakeholders"),
    columns: [
      col(L("Stakeholder"), "name", "text", 28),
      col(L("Role"), "role", "text", 26),
      col(L("External"), "external", "bool", 10),
      col(L("Power (1-5)"), "power", "number", 11),
      col(L("Interest (1-5)"), "interest", "number", 12),
      col(L("Quadrant"), "quadrant", "text", 18),
      col(L("Attitude"), "attitude", "text", 12),
      col(L("Concerns"), "concerns", "text", 40),
      col(L("Engagement strategy"), "strategy", "text", 40),
      col(L("Email"), "email", "text", 26),
    ],
    rows: m.stakeholders.map((s) => ({
      name: s.name,
      role: s.roleTitle,
      external: s.isExternal,
      power: s.power,
      interest: s.interest,
      quadrant: L(s.quadrant.toLowerCase().replace(/_/g, " ")),
      attitude: L(s.attitude.toLowerCase()),
      concerns: s.concerns,
      strategy: s.engagementStrategy,
      email: s.contactEmail,
    })),
  };
}

function raciTable(m: ExportModel, L: L): ExportTable {
  const columns: ExportColumn[] = [
    col(L("WBS"), "code", "text", 9),
    col(L("Activity"), "name", "text", 44),
    ...m.raci.stakeholders.map((s, i) => col(s.name, `s${i}`, "text", 14)),
  ];
  return {
    id: "raci",
    sheet: L("RACI"),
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

function risksTable(m: ExportModel, L: L): ExportTable {
  return {
    id: "risks",
    sheet: L("Risks"),
    columns: [
      col(L("Risk"), "title", "text", 34),
      col(L("Description"), "description", "text", 44),
      col(L("Category"), "category", "text", 14),
      col(L("Cause"), "cause", "text", 30),
      col(L("Likelihood (1-5)"), "likelihood", "number", 12),
      col(L("Impact (1-5)"), "impact", "number", 11),
      col(L("Score"), "score", "number", 8),
      col(L("Level"), "level", "text", 10),
      col(L("Strategy"), "strategy", "text", 12),
      col(L("Mitigation actions"), "mitigation", "text", 44),
      col(L("Owner role"), "owner", "text", 20),
      col(L("Status"), "status", "text", 12),
      col(L("Trigger"), "trigger", "text", 30),
      col(L("Workstream"), "workstream", "text", 20),
    ],
    rows: m.risks.map((r) => ({
      title: r.title,
      description: r.description,
      category: L(r.category),
      cause: r.cause,
      likelihood: r.likelihood,
      impact: r.impact,
      score: r.score,
      level: L(r.levelLabel),
      strategy: L(r.strategy),
      mitigation: r.mitigationActions,
      owner: r.ownerRole,
      status: L(r.status),
      trigger: r.trigger,
      workstream: r.workstream,
    })),
  };
}

function commsTable(m: ExportModel, L: L): ExportTable {
  return {
    id: "comms",
    sheet: L("Communication Plan"),
    columns: [
      col(L("Audience"), "audience", "text", 26),
      col(L("Stakeholder"), "stakeholder", "text", 24),
      col(L("Information needed"), "info", "text", 40),
      col(L("Format"), "format", "text", 18),
      col(L("Frequency"), "frequency", "text", 14),
      col(L("Channel"), "channel", "text", 14),
      col(L("Owner role"), "owner", "text", 20),
      col(L("Recurring meeting"), "meeting", "bool", 12),
    ],
    rows: m.comms.map((c) => ({
      audience: c.audience,
      stakeholder: c.stakeholder,
      info: c.informationNeeded,
      format: c.format,
      frequency: L(c.frequency),
      channel: c.channel,
      owner: c.ownerRole,
      meeting: c.isRecurringMeeting,
    })),
  };
}

function milestonesTable(m: ExportModel, L: L): ExportTable {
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
        type: L(a.levelOfEffort ? "Level of effort" : KIND_LABEL[a.kind]),
        workstream: a.workstreamName,
        planned: day(a.plannedFinish),
        baseline: day(a.baselineFinish),
        forecast: day(forecast),
        variance:
          a.baselineFinish && forecast ? workingDaysBetween(cal, a.baselineFinish, forecast) : null,
        status: L(STATUS_LABEL[a.status] ?? a.status),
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
    sheet: L("Milestones"),
    columns: [
      col(L("WBS"), "code", "text", 9),
      col(L("Milestone or gate"), "name", "text", 44),
      col(L("Type"), "type", "text", 14),
      col(L("Workstream"), "workstream", "text", 22),
      col(L("Planned date"), "planned", "date"),
      col(L("Baseline date"), "baseline", "date"),
      col(L("Forecast date"), "forecast", "date"),
      col(L("Variance vs baseline (working days)"), "variance", "number", 16),
      col(L("Status"), "status", "text", 13),
      col(L("Approver"), "approver", "text", 20),
      col(L("Critical"), "critical", "bool", 9),
    ],
    rows,
  };
}

/**
 * The change log: EVERY request (approved, rejected, withdrawn and pending) with its status, because the
 * Excel file is the audit copy. (The PDF shows approved requests only.)
 */
function changesTable(m: ExportModel, L: L): ExportTable {
  return {
    id: "changes",
    sheet: L("Change Log"),
    columns: [
      col(L("Request"), "number", "number", 9),
      col(L("Title"), "title", "text", 34),
      col(L("Status"), "status", "text", 12),
      col(L("Raised by"), "raisedBy", "text", 20),
      col(L("Raised on"), "raisedAt", "date"),
      col(L("Decided by"), "decidedBy", "text", 20),
      col(L("Decided on"), "decidedAt", "date"),
      col(L("Reason"), "reason", "text", 44),
      col(L("Decision comment"), "comment", "text", 36),
      col(L("Baseline version created"), "version", "number", 12),
      col(L("Based on baseline version"), "base", "number", 12),
      col(L("Finish before"), "finishBefore", "date"),
      col(L("Finish after"), "finishAfter", "date"),
      col(L("Finish shift (working days)"), "shift", "number", 13),
      col(L("Activities added"), "added", "number", 10),
      col(L("Activities removed"), "removed", "number", 10),
      col(L("Stakeholders changed"), "stakeholders", "number", 12),
      col(L("RACI assignments changed"), "raci", "number", 12),
      col(L("Approved by the person who raised it"), "selfApproved", "bool", 14),
      col(L("Self-approval justification"), "selfReason", "text", 36),
      col(L("Missed-finish acknowledgement"), "ack", "text", 36),
      col(L("Changes"), "summary", "text", 60),
    ],
    rows: m.changes.map((c) => ({
      number: c.number,
      title: c.title,
      status: L(CHANGE_STATUS_LABEL[c.status] ?? c.status),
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
function timelineTable(m: ExportModel, L: L): ExportTable {
  const t = m.meta;
  const rows: Record<string, CellValue>[] = [];
  const add = (item: string, date: Day | null, note = "") =>
    rows.push({ item, date: day(date), note });
  add(L("Earliest day work can start"), t.startDate);
  if (t.eventStart) {
    add(
      L(`${t.eventLabel} start`),
      t.eventStart,
      t.eventDayCount > 1 ? L("{n} days", { n: t.eventDayCount }) : ""
    );
    if (t.eventFinish && t.eventFinish !== t.eventStart)
      add(L(`${t.eventLabel} finish`), t.eventFinish);
    for (const a of m.activities.filter((x) => x.fixedDate))
      add(
        `${a.code} ${a.name}`,
        a.fixedDate,
        L("Held to this day, even if it is a weekend day or a holiday")
      );
    rows.push({
      item: L("Date flexible"),
      date: null,
      note: t.eventFlexible ? L("Yes: the date can move") : L("No: the plan has to fit the date"),
    });
  } else
    rows.push({
      item: L("Fixed date"),
      date: null,
      note: t.dateMode === "none" ? L("No fixed date: the finish is calculated") : "",
    });
  if (t.preparation)
    rows.push({
      item: L("Preparation (working days)"),
      date: null,
      note: `${preparationCountText(t.preparation, L)} ${preparationExplained(L)}`,
    });
  // A fixed-date event has no finish target: its finish is only calculated, so no "Requested finish" row.
  if (t.dateMode !== "event") add(L("Requested finish"), t.requestedFinish);
  // The last activity ends before the finish when contingency is carried at the end: say so, so no date looks wrong.
  if (t.buffer?.lastActivityFinish) add(L("Last activity finishes"), t.buffer.lastActivityFinish);
  add(
    L("Forecast finish"),
    t.forecastFinish,
    t.buffer && t.buffer.tailDays > 0 ? L("Includes the contingency buffer") : ""
  );
  add(
    L("Baseline finish"),
    t.baselineFinish,
    t.baselineBuffer && t.baselineBuffer.tailDays > 0 ? L("Includes the contingency buffer") : ""
  );
  if (t.buffer)
    rows.push({ item: L("Contingency buffer"), date: null, note: bufferText(t.buffer, L) });
  return {
    id: "timeline",
    sheet: L("Timeline"),
    columns: [
      col(L("Item"), "item", "text", 44),
      col(L("Date"), "date", "date"),
      col(L("Note"), "note", "text", 50),
    ],
    rows,
  };
}

export function buildTables(m: ExportModel, lang: ExportLang = "en"): ExportTable[] {
  const L = labeller(lang);
  return [
    timelineTable(m, L),
    scheduleTable(m, L),
    stakeholdersTable(m, L),
    raciTable(m, L),
    risksTable(m, L),
    commsTable(m, L),
    milestonesTable(m, L),
    changesTable(m, L),
  ];
}

export function buildTable(m: ExportModel, id: TableId, lang: ExportLang = "en"): ExportTable {
  return buildTables(m, lang).find((t) => t.id === id)!;
}
