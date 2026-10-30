import { describe, expect, it } from "vitest";
import { XMLParser } from "fast-xml-parser";
import {
  CONSTRAINT_SNET,
  LAG_UNITS_PER_DAY,
  MSP_LINK_TYPE,
  MSP_NAMESPACE,
  buildMsProjectXml,
  mspDuration,
} from "@/lib/exports/msproject-xml/msproject";
import type { ExportModel } from "@/lib/exports/model";
import { SAMPLE_HOLIDAY, sampleModel } from "../../helpers/export-model";

interface Link {
  PredecessorUID: number;
  Type: number;
  LinkLag: number;
  LagFormat: number;
}
interface Task {
  UID: number;
  ID: number;
  Name: string;
  WBS: string;
  OutlineLevel: number;
  Start?: string;
  Finish?: string;
  Duration: string;
  Milestone: number;
  Summary: number;
  PercentComplete: number;
  ConstraintType: number;
  ConstraintDate?: string;
  PredecessorLink?: Link[];
  Baseline?: { Number: number; Start: string; Finish: string }[];
}
interface WeekDay {
  DayType: number;
  DayWorking: number;
  WorkingTimes?: unknown;
}

// Everything is read as text (a WBS code such as "2.10" must not become the number 2.1), then the numeric fields are converted.
const parser = new XMLParser({
  ignoreAttributes: false,
  parseTagValue: false,
  isArray: (name) =>
    ["Task", "PredecessorLink", "Baseline", "WeekDay", "Exception", "Calendar"].includes(name),
});
const NUMERIC = new Set([
  "UID",
  "ID",
  "OutlineLevel",
  "Milestone",
  "Summary",
  "Critical",
  "PercentComplete",
  "ConstraintType",
  "PredecessorUID",
  "Type",
  "LinkLag",
  "LagFormat",
  "Number",
  "DayType",
  "DayWorking",
  "CalendarUID",
  "MinutesPerDay",
  "ScheduleFromStart",
]);
function numeric<T>(node: T): T {
  if (Array.isArray(node)) return node.map(numeric) as T;
  if (node && typeof node === "object")
    return Object.fromEntries(
      Object.entries(node).map(([k, v]) => [
        k,
        NUMERIC.has(k) && typeof v === "string" ? Number(v) : numeric(v),
      ])
    ) as T;
  return node;
}

function read(model: ExportModel) {
  const xml = buildMsProjectXml(model);
  const doc = numeric(parser.parse(xml));
  const project = doc.Project;
  return {
    xml,
    project,
    tasks: project.Tasks.Task as Task[],
    calendar: project.Calendars.Calendar[0] as {
      UID: number;
      Name: string;
      WeekDays: { WeekDay: WeekDay[] };
      Exceptions?: {
        Exception: { TimePeriod: { FromDate: string; ToDate: string }; DayWorking: number }[];
      };
    },
  };
}

const model = sampleModel();
const { xml, project, tasks, calendar } = read(model);
const byWbs = new Map(tasks.map((t) => [String(t.WBS), t]));
const day = (s: string) => s.slice(0, 10);

describe("MS Project XML: structure", () => {
  it("is well-formed MSPDI with the Microsoft project namespace", () => {
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>')).toBe(true);
    expect(project["@_xmlns"]).toBe(MSP_NAMESPACE);
    expect(project.Title).toBe("Annual Conference 2027");
    expect(project.ScheduleFromStart).toBe(1);
    expect(project.MinutesPerDay).toBe(480);
    expect(project.CalendarUID).toBe(calendar.UID);
  });

  it("has the project summary task, one summary per workstream, then every activity, with unique UIDs", () => {
    expect(tasks[0]).toMatchObject({
      UID: 0,
      OutlineLevel: 0,
      Summary: 1,
      Name: "Annual Conference 2027",
    });
    const uids = tasks.map((t) => t.UID);
    expect(new Set(uids).size).toBe(uids.length);
    // The contingency buffer is a task of its own (WBS "B"), after the workstreams.
    const workstreamSummaries = tasks.filter((t) => t.OutlineLevel === 1 && String(t.WBS) !== "B");
    expect(workstreamSummaries.map((t) => t.Name)).toEqual(model.workstreams.map((w) => w.name));
    expect(tasks).toHaveLength(1 + model.workstreams.length + model.activities.length + 1);
    for (const a of model.activities) {
      const t = byWbs.get(a.code)!;
      expect(t, a.code).toBeDefined();
      expect(t.Name).toBe(a.name);
      expect(t.OutlineLevel).toBe(a.depth + 1);
    }
  });

  it("lists a parent before its children, so the outline reads top to bottom", () => {
    let last = 0;
    for (const t of tasks) {
      expect(t.OutlineLevel).toBeLessThanOrEqual(last + 1);
      last = t.OutlineLevel;
    }
  });
});

describe("MS Project XML: the working calendar", () => {
  const days = calendar.WeekDays.WeekDay;
  const working = (dayType: number) => days.find((d) => d.DayType === dayType)!.DayWorking;

  it("makes Friday and Saturday the weekend and the other days working", () => {
    // MSPDI: 1 = Sunday ... 6 = Friday, 7 = Saturday.
    expect(days.map((d) => d.DayType).sort()).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect([working(6), working(7)]).toEqual([0, 0]);
    expect([1, 2, 3, 4, 5].map(working)).toEqual([1, 1, 1, 1, 1]);
    expect(days.find((d) => d.DayType === 6)!.WorkingTimes).toBeUndefined();
    expect(days.find((d) => d.DayType === 2)!.WorkingTimes).toBeDefined();
  });

  it("follows the organization's own weekend (Saturday and Sunday here)", () => {
    const m = sampleModel();
    m.calendar = { weekendDays: [0, 6], holidays: [] };
    const c = read(m).calendar.WeekDays.WeekDay;
    expect(c.find((d) => d.DayType === 1)!.DayWorking).toBe(0);
    expect(c.find((d) => d.DayType === 7)!.DayWorking).toBe(0);
    expect(c.find((d) => d.DayType === 6)!.DayWorking).toBe(1);
  });

  it("lists each holiday as a non-working exception", () => {
    const ex = calendar.Exceptions!.Exception;
    expect(ex).toHaveLength(model.calendar.holidays.length);
    expect(day(ex[0].TimePeriod.FromDate)).toBe(SAMPLE_HOLIDAY);
    expect(day(ex[0].TimePeriod.ToDate)).toBe(SAMPLE_HOLIDAY);
    expect(ex[0].DayWorking).toBe(0);
  });

  it("no task starts or finishes on a weekend day or a holiday", () => {
    for (const t of tasks) {
      for (const stamp of [t.Start, t.Finish]) {
        if (!stamp) continue;
        const d = new Date(`${day(stamp)}T00:00:00Z`).getUTCDay();
        expect(model.calendar.weekendDays.includes(d), `${t.WBS} ${stamp}`).toBe(false);
        expect(model.calendar.holidays.includes(day(stamp)), `${t.WBS} ${stamp}`).toBe(false);
      }
    }
  });
});

describe("MS Project XML: tasks, durations and dates", () => {
  it("writes dates from the plan and durations in working days (8 hours each)", () => {
    for (const a of model.activities.filter((x) => x.kind === "task")) {
      const t = byWbs.get(a.code)!;
      expect(day(t.Start!)).toBe(a.plannedStart);
      expect(day(t.Finish!)).toBe(a.plannedFinish);
      expect(t.Duration).toBe(mspDuration(a.durationDays));
      expect(t.Duration).toBe(`PT${a.durationDays * 8}H0M0S`);
      expect(t.Milestone).toBe(0);
    }
  });

  it("flags milestones and gates, with zero duration", () => {
    const events = model.activities.filter((a) => a.kind === "milestone" || a.kind === "gate");
    expect(events.length).toBeGreaterThan(0);
    for (const a of events) {
      const t = byWbs.get(a.code)!;
      expect(t.Milestone).toBe(1);
      expect(t.Duration).toBe("PT0H0M0S");
      expect(t.Start).toBe(t.Finish!.replace(/T.*/, "T17:00:00"));
    }
  });

  it("carries progress and the critical flag", () => {
    const done = model.activities.find((a) => a.status === "DONE")!;
    expect(byWbs.get(done.code)!.PercentComplete).toBe(100);
    const critical = tasks.filter((t) => (t as unknown as { Critical: number }).Critical === 1);
    expect(critical.length).toBe(model.activities.filter((a) => a.isCritical).length);
  });
});

describe("MS Project XML: dependencies with type and lag", () => {
  const uidOfCode = (code: string) => byWbs.get(code)!.UID;

  it("writes every predecessor link, pointing at the right task", () => {
    let links = 0;
    for (const a of model.activities) {
      const t = byWbs.get(a.code)!;
      const written = t.PredecessorLink ?? [];
      expect(written, a.code).toHaveLength(a.predecessors.length);
      a.predecessors.forEach((p, i) => {
        expect(written[i].PredecessorUID).toBe(uidOfCode(p.code));
        links++;
      });
    }
    expect(links).toBeGreaterThan(10);
  });

  it("maps each link type to MSPDI's number (FF 0, FS 1, SF 2, SS 3) and the lag to tenths of a minute", () => {
    expect(MSP_LINK_TYPE).toEqual({ FF: 0, FS: 1, SF: 2, SS: 3 });
    const m = sampleModel();
    const succ = m.activities.find((a) => a.predecessors.length > 0)!;
    const pred = succ.predecessors[0];
    succ.predecessors = [
      { ...pred, type: "SS", lagDays: 2 },
      { ...pred, type: "FF", lagDays: -1 },
      { ...pred, type: "SF", lagDays: 0 },
      { ...pred, type: "FS", lagDays: 5 },
    ];
    const r = read(m);
    const links = r.tasks.find((t) => String(t.WBS) === succ.code)!.PredecessorLink!;
    expect(links.map((l) => [l.Type, l.LinkLag, l.LagFormat])).toEqual([
      [3, 2 * LAG_UNITS_PER_DAY, 7],
      [0, -1 * LAG_UNITS_PER_DAY, 7],
      [2, 0, 7],
      [1, 5 * LAG_UNITS_PER_DAY, 7],
    ]);
    expect(LAG_UNITS_PER_DAY).toBe(4800);
  });
});

describe("MS Project XML: constraints", () => {
  it("writes 'start no earlier than' as constraint type 4 with its date, and every other task as as-soon-as-possible", () => {
    const constrained = model.activities.filter((a) => a.startNoEarlierThan);
    expect(constrained).toHaveLength(1);
    const t = byWbs.get(constrained[0].code)!;
    expect(t.ConstraintType).toBe(CONSTRAINT_SNET);
    expect(CONSTRAINT_SNET).toBe(4);
    expect(day(t.ConstraintDate!)).toBe("2027-03-14");
    const others = tasks.filter((x) => x.UID !== t.UID);
    expect(others.every((x) => x.ConstraintType === 0 && x.ConstraintDate === undefined)).toBe(
      true
    );
  });
});

describe("MS Project XML: baseline", () => {
  it("writes the baseline's dates as Baseline 0 for every activity", () => {
    for (const a of model.activities) {
      const t = byWbs.get(a.code)!;
      expect(t.Baseline, a.code).toHaveLength(1);
      expect(t.Baseline![0].Number).toBe(0);
      expect(day(t.Baseline![0].Start)).toBe(a.baselineStart);
      expect(day(t.Baseline![0].Finish)).toBe(a.baselineFinish);
    }
  });

  it("states the baseline version, and writes no baseline before the first one", () => {
    expect(String((tasks[0] as unknown as { Notes: string }).Notes)).toContain(
      "Baseline version 2"
    );
    const m = sampleModel();
    m.meta.baselineVersion = null;
    for (const a of m.activities) {
      a.baselineStart = null;
      a.baselineFinish = null;
    }
    m.meta.baselineBuffer = null;
    const r = read(m);
    expect(r.tasks.every((t) => t.Baseline === undefined)).toBe(true);
    expect(String((r.tasks[0] as unknown as { Notes: string }).Notes)).toContain("No baseline yet");
  });
});

describe("MS Project XML: text", () => {
  it("escapes markup in names and drops characters XML cannot carry", () => {
    const m = sampleModel();
    m.activities[0].name = 'Rent <hall> & "AV" gear\u0001';
    m.meta.projectName = "A & B <Launch>";
    const r = read(m);
    expect(r.tasks.find((t) => String(t.WBS) === m.activities[0].code)!.Name).toBe(
      'Rent <hall> & "AV" gear'
    );
    expect(r.project.Title).toBe("A & B <Launch>");
    expect(r.xml).not.toContain("<hall>");
    expect(r.xml).not.toMatch(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/);
  });
});
