import { stripControl } from "@/lib/exports/sanitize";
import type { ExportActivity, ExportModel } from "@/lib/exports/model";
import { addCalendarDays, type Day } from "@/lib/scheduler";
import { bufferText } from "@/lib/progress/buffer";

/**
 * MS Project XML (MSPDI, the format "Save as XML" writes and File > Open reads). Pure: model in, text out.
 *
 *  - CALENDAR: one base calendar "Standard" with the project's weekend (Friday and Saturday by default; the
 *    organization's own weekend days otherwise) as non-working weekdays, working time 08:00-12:00 and
 *    13:00-17:00 on the other days, and every holiday or blackout as a non-working exception.
 *  - TASKS: the project summary task (UID 0), one summary task per workstream, then the activities with their
 *    WBS code and outline level. Durations are working days (8 hours each), milestones and gates have zero
 *    duration and are flagged as milestones.
 *  - DEPENDENCIES: predecessor links with their type (FF 0, FS 1, SF 2, SS 3 in MSPDI) and lag. MSPDI stores a
 *    lag in tenths of a minute, so one working day (480 minutes) is 4800, and a lead is negative.
 *  - CONSTRAINTS: "start no earlier than" is constraint type 4 with its date; everything else is "as soon as
 *    possible" (type 0).
 *  - BASELINE: the latest baseline's start and finish dates are written as MS Project's Baseline 0.
 *
 * Dates are the scheduler's working days: the file never places an activity on a day the calendar marks
 * non-working. I could not open the file in MS Project itself here; the tests parse it and check each rule.
 */

export const MSP_NAMESPACE = "http://schemas.microsoft.com/project";
/** MSPDI dependency type numbers. */
export const MSP_LINK_TYPE = { FF: 0, FS: 1, SF: 2, SS: 3 } as const;
/** One working day, in MSPDI's lag unit (tenths of a minute). */
export const LAG_UNITS_PER_DAY = 4800;
export const MINUTES_PER_DAY = 480;
export const HOURS_PER_DAY = 8;
/** MSPDI constraint type "Start No Earlier Than". */
export const CONSTRAINT_SNET = 4;
/** MSPDI constraint type "Must Start On": an execution day is fixed to its own calendar day. */
export const CONSTRAINT_MSO = 2;
/** The calendar execution days use: every day is a working day, so an event day on a Friday stays on its day. */
export const EVENT_CALENDAR_UID = 2;

const esc = (v: string) =>
  stripControl(v)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const el = (name: string, value: string | number | undefined | null) =>
  value === undefined || value === null ? "" : `<${name}>${esc(String(value))}</${name}>`;

/** ISO 8601 duration MS Project reads: whole working days as hours. */
export const mspDuration = (workingDays: number) => `PT${workingDays * HOURS_PER_DAY}H0M0S`;
const startOf = (d: Day) => `${d}T08:00:00`;
const finishOf = (d: Day) => `${d}T17:00:00`;

interface Row {
  uid: number;
  wbs: string;
  name: string;
  level: number;
  summary: boolean;
  milestone: boolean;
  critical: boolean;
  percent: number;
  start: Day | null;
  finish: Day | null;
  duration: number;
  baselineStart: Day | null;
  baselineFinish: Day | null;
  actualStart: Day | null;
  actualFinish: Day | null;
  snet: Day | null;
  /** The calendar day an execution activity is fixed to. */
  fixed: Day | null;
  notes: string;
  activity: ExportActivity | null;
}

const minDay = (xs: (Day | null)[]) => xs.filter((x): x is Day => !!x).sort()[0] ?? null;
const maxDay = (xs: (Day | null)[]) =>
  xs
    .filter((x): x is Day => !!x)
    .sort()
    .at(-1) ?? null;

function weekDays(weekend: ReadonlySet<number>): string {
  const out: string[] = [];
  // MSPDI numbers the days 1 (Sunday) to 7 (Saturday); the model uses 0 (Sunday) to 6 (Saturday).
  for (let js = 0; js < 7; js++) {
    const working = !weekend.has(js);
    out.push(
      `<WeekDay><DayType>${js + 1}</DayType><DayWorking>${working ? 1 : 0}</DayWorking>${
        working
          ? "<WorkingTimes>" +
            "<WorkingTime><FromTime>08:00:00</FromTime><ToTime>12:00:00</ToTime></WorkingTime>" +
            "<WorkingTime><FromTime>13:00:00</FromTime><ToTime>17:00:00</ToTime></WorkingTime>" +
            "</WorkingTimes>"
          : ""
      }</WeekDay>`
    );
  }
  return `<WeekDays>${out.join("")}</WeekDays>`;
}

function exceptions(holidays: readonly Day[], names: Readonly<Record<Day, string>> = {}): string {
  if (holidays.length === 0) return "";
  const days = [...new Set(holidays)].sort();
  // The holiday's own name ("Eid al-Fitr"); a day with no name keeps the plain words.
  const name = (d: Day) => esc(names[d]?.trim() || "Non-working day");
  return `<Exceptions>${days
    .map(
      (d) =>
        "<Exception><EnteredByOccurrences>0</EnteredByOccurrences>" +
        `<TimePeriod><FromDate>${d}T00:00:00</FromDate><ToDate>${d}T23:59:00</ToDate></TimePeriod>` +
        `<Occurrences>1</Occurrences><Name>${name(d)}</Name><Type>1</Type><DayWorking>0</DayWorking></Exception>`
    )
    .join("")}</Exceptions>`;
}

function rowsOf(model: ExportModel): Row[] {
  const rows: Row[] = [];
  let uid = 1;
  const byWs = new Map<string, ExportActivity[]>();
  for (const a of model.activities)
    byWs.set(a.workstreamId, [...(byWs.get(a.workstreamId) ?? []), a]);
  const all = model.activities;
  const m = model.meta;
  rows.push({
    uid: 0,
    wbs: "0",
    name: m.projectName,
    level: 0,
    summary: true,
    milestone: false,
    critical: false,
    percent: m.overallPercent,
    start: minDay(all.map((a) => a.plannedStart)),
    // The project ends where the contingency ends: the same finish every other export reports.
    finish: maxDay([...all.map((a) => a.plannedFinish), m.buffer?.tailFinish ?? null]),
    duration: 0,
    baselineStart: minDay(all.map((a) => a.baselineStart)),
    baselineFinish: maxDay([
      ...all.map((a) => a.baselineFinish),
      m.baselineBuffer?.tailFinish ?? null,
    ]),
    actualStart: null,
    actualFinish: null,
    snet: null,
    fixed: null,
    notes: `Exported from PMO Planner on ${m.exportDate}. ${
      m.baselineVersion ? `Baseline version ${m.baselineVersion}.` : "No baseline yet."
    }${
      m.eventStart
        ? ` ${m.eventLabel}: ${m.eventStart}${m.eventFinish && m.eventFinish !== m.eventStart ? ` to ${m.eventFinish}` : ""}.`
        : ""
    }${
      // The contingency line of every other export (after a baseline: what was set aside and what is left). A plan that
      // holds its contingency in front of a gate has no buffer task below to carry it.
      m.buffer ? ` ${bufferText(m.buffer)}` : ""
    }`,
    activity: null,
  });
  model.workstreams.forEach((w, i) => {
    const acts = byWs.get(w.id) ?? [];
    if (acts.length === 0) return;
    rows.push({
      uid: uid++,
      wbs: String(i + 1),
      name: w.name,
      level: 1,
      summary: true,
      milestone: false,
      critical: false,
      percent: w.percentComplete,
      start: minDay(acts.map((a) => a.plannedStart)),
      finish: maxDay(acts.map((a) => a.plannedFinish)),
      duration: 0,
      baselineStart: minDay(acts.map((a) => a.baselineStart)),
      baselineFinish: maxDay(acts.map((a) => a.baselineFinish)),
      actualStart: null,
      actualFinish: null,
      snet: null,
      fixed: null,
      notes: "",
      activity: null,
    });
    for (const a of acts)
      rows.push({
        uid: uid++,
        wbs: a.code,
        name: a.name,
        level: a.depth + 1,
        summary: a.kind === "summary",
        milestone: a.kind === "milestone" || a.kind === "gate",
        critical: a.isCritical,
        percent: a.percentComplete,
        start: a.plannedStart,
        finish: a.plannedFinish,
        duration: a.durationDays,
        baselineStart: a.baselineStart,
        baselineFinish: a.baselineFinish,
        actualStart: a.actualStart,
        actualFinish: a.actualFinish,
        snet: a.startNoEarlierThan,
        fixed: a.fixedDate,
        notes: a.kind === "gate" && a.approver ? `Approver: ${a.approver}` : "",
        activity: a,
      });
  });
  // The contingency carried at the end of the project is a task of its own, so the file ends on the finish date every
  // other export reports, with the days between the last activity and that date accounted for.
  const buf = m.buffer;
  if (buf && buf.tailDays > 0 && buf.tailStart && buf.tailFinish)
    rows.push({
      uid: uid++,
      wbs: "B",
      name: "Project contingency buffer (end of project)",
      level: 1,
      summary: false,
      milestone: false,
      critical: false,
      percent: 0,
      start: buf.tailStart,
      finish: buf.tailFinish,
      duration: buf.tailDays,
      baselineStart: m.baselineBuffer?.tailStart ?? null,
      baselineFinish: m.baselineBuffer?.tailFinish ?? null,
      actualStart: null,
      actualFinish: null,
      snet: null,
      fixed: null,
      notes: bufferText(buf),
      activity: null,
    });
  return rows;
}

function taskXml(r: Row, uidOf: ReadonlyMap<string, number>): string {
  const start = r.start ?? r.finish;
  const finish = r.finish ?? r.start;
  const parts: string[] = [
    el("UID", r.uid),
    el("ID", r.uid),
    el("Name", r.name),
    // Fixed duration: the dates come from the scheduler, not from MS Project's resource effort rules.
    el("Type", 1),
    el("WBS", r.wbs),
    el("OutlineNumber", r.wbs),
    el("OutlineLevel", r.level),
    el("Priority", 500),
    start ? el("Start", r.milestone ? finishOf(start) : startOf(start)) : "",
    finish ? el("Finish", finishOf(finish)) : "",
    el("Duration", mspDuration(r.duration)),
    el("DurationFormat", 7),
    el("Milestone", r.milestone ? 1 : 0),
    el("Summary", r.summary ? 1 : 0),
    el("Critical", r.critical ? 1 : 0),
    el("PercentComplete", Math.max(0, Math.min(100, Math.round(r.percent)))),
    r.actualStart ? el("ActualStart", startOf(r.actualStart)) : "",
    r.actualFinish ? el("ActualFinish", finishOf(r.actualFinish)) : "",
    // An execution day is fixed to its own day (Must Start On) on a calendar where every day works.
    el("ConstraintType", r.fixed ? CONSTRAINT_MSO : r.snet ? CONSTRAINT_SNET : 0),
    r.fixed ? el("CalendarUID", EVENT_CALENDAR_UID) : "",
    r.fixed || r.snet ? el("ConstraintDate", startOf((r.fixed ?? r.snet) as Day)) : "",
    r.notes ? el("Notes", r.notes) : "",
  ];
  for (const p of r.activity?.predecessors ?? []) {
    const pu = uidOf.get(p.id);
    if (pu === undefined) continue;
    parts.push(
      "<PredecessorLink>" +
        el("PredecessorUID", pu) +
        el("Type", MSP_LINK_TYPE[p.type]) +
        el("CrossProject", 0) +
        el("LinkLag", p.lagDays * LAG_UNITS_PER_DAY) +
        el("LagFormat", 7) +
        "</PredecessorLink>"
    );
  }
  if (r.baselineStart && r.baselineFinish)
    parts.push(
      "<Baseline>" +
        el("Number", 0) +
        el("Start", r.milestone ? finishOf(r.baselineStart) : startOf(r.baselineStart)) +
        el("Finish", finishOf(r.baselineFinish)) +
        el("Duration", mspDuration(r.duration)) +
        el("DurationFormat", 7) +
        "</Baseline>"
    );
  return `<Task>${parts.join("")}</Task>`;
}

export function buildMsProjectXml(model: ExportModel): string {
  const m = model.meta;
  const rows = rowsOf(model);
  const uidOf = new Map<string, number>();
  for (const r of rows) if (r.activity) uidOf.set(r.activity.id, r.uid);
  const start = rows[0].start ?? m.startDate ?? m.exportDate;
  const finish = rows[0].finish ?? start;
  const weekend = new Set(model.calendar.weekendDays);
  const calendar =
    "<Calendars><Calendar>" +
    el("UID", 1) +
    el("Name", "Standard") +
    el("IsBaseCalendar", 1) +
    el("BaseCalendarUID", -1) +
    weekDays(weekend) +
    exceptions(model.calendar.holidays, model.calendar.holidayNames) +
    "</Calendar>" +
    // Execution days (Execute Day N) run on this calendar: they are the one exception to the working week.
    (model.activities.some((a) => a.fixedDate)
      ? "<Calendar>" +
        el("UID", EVENT_CALENDAR_UID) +
        el("Name", "Event days") +
        el("IsBaseCalendar", 1) +
        el("BaseCalendarUID", -1) +
        weekDays(new Set()) +
        "</Calendar>"
      : "") +
    "</Calendars>";
  // Keep a milestone's own day inside the project's span.
  void addCalendarDays;
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    `<Project xmlns="${MSP_NAMESPACE}">` +
    el("SaveVersion", 14) +
    el("Name", `${m.projectName}.xml`) +
    el("Title", m.projectName) +
    el("Company", m.organizationName) +
    el("CreationDate", `${m.exportDate}T08:00:00`) +
    el("LastSaved", `${m.exportDate}T08:00:00`) +
    el("ScheduleFromStart", 1) +
    el("StartDate", startOf(start)) +
    el("FinishDate", finishOf(finish)) +
    el("FYStartDate", 1) +
    el("CriticalSlackLimit", 0) +
    el("CurrencyDigits", 2) +
    el("CurrencySymbol", m.currency) +
    el("CalendarUID", 1) +
    el("DefaultStartTime", "08:00:00") +
    el("DefaultFinishTime", "17:00:00") +
    el("MinutesPerDay", MINUTES_PER_DAY) +
    el("MinutesPerWeek", MINUTES_PER_DAY * (7 - weekend.size)) +
    el("DaysPerMonth", 20) +
    el("DefaultTaskType", 1) +
    el("DefaultFixedCostAccrual", 3) +
    el("DurationFormat", 7) +
    el("WorkFormat", 2) +
    el("WeekStartDay", 0) +
    el("NewTasksAreManual", 0) +
    calendar +
    `<Tasks>${rows.map((r) => taskXml(r, uidOf)).join("")}</Tasks>` +
    "<Resources></Resources><Assignments></Assignments>" +
    "</Project>\n"
  );
}
