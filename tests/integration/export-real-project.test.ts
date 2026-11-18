import { afterAll, beforeAll, describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { prisma } from "@/lib/db/prisma";
import { createExport, loadExportModel } from "@/server/exports";
import { loadCore } from "@/server/tracking";
import { loadPlan } from "@/server/wizard";
import { reduceTransitive } from "@/lib/plan/reduce";
import { buildTables, TABLE_IDS } from "@/lib/exports/tables";
import { raciHeaders } from "@/lib/exports/raci-layout";
import type { ExportModel } from "@/lib/exports/model";
import {
  addCalendarDays,
  computePlanSchedule,
  createCalendar,
  dayOfWeek,
  workingDaysBetween,
  workingDaysInclusive,
} from "@/lib/scheduler";
import { fixToday, resetClock } from "@/lib/clock";
import { REAL_SAMPLE, buildRealSample, type RealSampleProject } from "../helpers/real-sample";
import {
  arabicFigures,
  authoredTexts,
  csvTexts,
  leftoverEnglish,
  pdfTexts,
  pptxTexts,
  workbookTexts,
} from "../helpers/export-text";
import { parsePptx } from "../helpers/pptx-text";

/**
 * The exports of ONE real project, built only through the application's services (tests/helpers/real-sample.ts): the figures
 * in the files are the scheduler's own, the dates tell one story, and an Arabic file has no sentence the application wrote in
 * English. (The sample files of the review are made from the same project: tests/integration/export-samples.test.ts.)
 */
let s: RealSampleProject;
let en: ExportModel;
const day = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;

beforeAll(async () => {
  s = await buildRealSample(`rp${Date.now()}`);
  fixToday(REAL_SAMPLE.exportDate);
  en = await loadExportModel(s.pm, s.projectId, "en");
}, 300_000);
afterAll(async () => {
  resetClock();
  await s?.cleanup();
  await prisma.$disconnect();
});

describe("the figures are the scheduler's own", () => {
  it("every activity's forecast, the finish, the preparation and the contingency equal what the scheduler computes", async () => {
    const core = await loadCore(s.pm, s.projectId);
    expect(core.scheduleInput).not.toBeNull();
    const sched = computePlanSchedule(core.scheduleInput!);
    let checked = 0;
    for (const a of en.activities) {
      const r = sched.schedule.byId[a.id];
      if (!r) continue; // a group
      expect(a.forecastStart, `${a.code} forecast start`).toBe(r.start);
      expect(a.forecastFinish, `${a.code} forecast finish`).toBe(r.finish);
      checked++;
    }
    expect(checked).toBeGreaterThan(30);
    expect(en.meta.forecastFinish).toBe(sched.projectedFinish);
    expect(en.meta.preparation).toEqual(sched.feasibility.preparation);
    const gates = Object.values(sched.bufferBefore).reduce((n, d) => n + d, 0);
    expect(en.meta.buffer?.totalDays).toBe(gates + sched.tailBuffer);
  });

  it("the preparation's available days are the working days from today to the day before the event", () => {
    const cal = createCalendar({
      weekendDays: en.calendar.weekendDays,
      holidays: en.calendar.holidays,
    });
    // an independent count on the project's calendar (Sunday to Thursday, 1 April a holiday)
    expect(en.calendar.weekendDays).toEqual([5, 6]);
    expect(en.calendar.holidays).toContain(REAL_SAMPLE.holiday);
    expect(en.meta.preparation!.availableDays).toBe(
      workingDaysInclusive(cal, REAL_SAMPLE.exportDate, addCalendarDays(REAL_SAMPLE.eventStart, -1))
    );
  });

  it("the stored dates are the exported dates: planned, baseline and actual", async () => {
    const rows = await prisma.activity.findMany({ where: { projectId: s.projectId } });
    const byCode = new Map(en.activities.map((a) => [a.code, a]));
    expect(rows.length).toBe(en.activities.length);
    for (const r of rows) {
      const a = byCode.get(r.wbsCode)!;
      expect(a, r.wbsCode).toBeDefined();
      expect(a.plannedStart, r.wbsCode).toBe(day(r.plannedStart));
      expect(a.plannedFinish, r.wbsCode).toBe(day(r.plannedFinish));
      expect(a.baselineStart, r.wbsCode).toBe(day(r.baselineStart));
      expect(a.baselineFinish, r.wbsCode).toBe(day(r.baselineFinish));
      expect(a.actualStart, r.wbsCode).toBe(day(r.actualStart));
      expect(a.actualFinish, r.wbsCode).toBe(day(r.actualFinish));
    }
  });
});

describe("the event days", () => {
  it("is three days and includes the weekend: Thursday, Friday and Saturday", () => {
    expect(en.meta.eventDayCount).toBe(3);
    expect(
      [
        REAL_SAMPLE.eventStart,
        addCalendarDays(REAL_SAMPLE.eventStart, 1),
        REAL_SAMPLE.eventFinish,
      ].map(dayOfWeek)
    ).toEqual([4, 5, 6]);
    expect(en.meta.eventStart).toBe(REAL_SAMPLE.eventStart);
    expect(en.meta.eventFinish).toBe(REAL_SAMPLE.eventFinish);
  });

  it("Execute Day N is held to the Nth day of the event in the model, the Excel timeline and the CSV", async () => {
    const days = en.activities.filter((a) => a.eventDay !== null);
    expect(days.map((a) => a.eventDay).sort()).toEqual([1, 2, 3]);
    for (const a of days) {
      const expected = addCalendarDays(REAL_SAMPLE.eventStart, a.eventDay! - 1);
      expect(a.plannedStart, a.name).toBe(expected);
      expect(a.plannedFinish, a.name).toBe(expected);
      expect(a.fixedDate, a.name).toBe(expected);
      expect(a.forecastStart, a.name).toBe(expected);
    }
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(
      (await createExport(s.pm, s.projectId, "excel")).body as unknown as ExcelJS.Buffer
    );
    const timeline = wb.getWorksheet("Timeline")!;
    const rows: [string, string][] = [];
    timeline.eachRow((r) => {
      const item = String(r.getCell(1).value ?? "");
      const date = r.getCell(2).value;
      if (/Execute Day \d/.test(item) && date instanceof Date)
        rows.push([item, date.toISOString().slice(0, 10)]);
    });
    expect(rows.length).toBe(3);
    for (const [item, date] of rows) {
      const n = Number(item.match(/Execute Day (\d)/)![1]);
      expect(date, item).toBe(addCalendarDays(REAL_SAMPLE.eventStart, n - 1));
    }
    const csv = csvTexts((await createExport(s.pm, s.projectId, "csv")).body);
    for (const d of [
      REAL_SAMPLE.eventStart,
      addCalendarDays(REAL_SAMPLE.eventStart, 1),
      REAL_SAMPLE.eventFinish,
    ])
      expect(csv, d).toContain(d);
  });

  it("the project's stored event dates are the model's", async () => {
    const p = await prisma.project.findUniqueOrThrow({ where: { id: s.projectId } });
    expect(day(p.eventStartDate)).toBe(en.meta.eventStart);
    expect(day(p.eventFinishDate)).toBe(en.meta.eventFinish);
  });
});

describe("one story in time", () => {
  it("history was recorded on the days it happened (superuser database: the stamps could be moved)", () => {
    expect(s.historyAligned).toBe(true);
  });

  it("no actual date is after the export date, and no actual start is after its finish", () => {
    let withActuals = 0;
    for (const a of en.activities) {
      for (const d of [a.actualStart, a.actualFinish])
        if (d) expect(d <= en.meta.exportDate, `${a.code} ${d}`).toBe(true);
      if (a.actualStart && a.actualFinish)
        expect(a.actualStart <= a.actualFinish, a.code).toBe(true);
      if (a.actualStart || a.actualFinish) withActuals++;
    }
    expect(withActuals).toBeGreaterThan(10);
    // a done activity has an actual finish; an activity not done has none
    for (const a of en.activities.filter((x) => x.isLeaf))
      expect(!!a.actualFinish, `${a.code} ${a.status}`).toBe(a.status === "DONE");
  });

  it("no request, decision or baseline is dated after the export date, and the baseline came first", () => {
    for (const c of en.changes) {
      expect(c.raisedAt.slice(0, 10) <= en.meta.exportDate, `#${c.number} raised`).toBe(true);
      if (c.decidedAt) {
        expect(c.decidedAt.slice(0, 10) <= en.meta.exportDate, `#${c.number} decided`).toBe(true);
        expect(c.decidedAt >= c.raisedAt, `#${c.number} decided after raised`).toBe(true);
      }
      expect(c.raisedAt.slice(0, 10) >= REAL_SAMPLE.start).toBe(true);
    }
    expect(en.meta.baselineCreatedAt!.slice(0, 10) <= en.meta.exportDate).toBe(true);
  });

  it("the overdue count is the number of unfinished activities that were planned to finish before the export date", async () => {
    const overdue = en.activities.filter(
      (a) =>
        a.kind !== "summary" &&
        a.status !== "DONE" &&
        a.plannedFinish &&
        a.plannedFinish < en.meta.exportDate
    );
    expect(overdue.length).toBeGreaterThan(0);
    expect(en.overdueCount).toBe(overdue.length);
    const slide = (
      await parsePptx((await createExport(s.pm, s.projectId, "pptx")).body)
    ).slides[2].split("\n");
    expect(slide[slide.indexOf("Overdue activities") + 1]).toBe(String(overdue.length));
  });
});

describe("change requests", () => {
  const cal = () =>
    createCalendar({ weekendDays: en.calendar.weekendDays, holidays: en.calendar.holidays });

  it("the finish shift of every request is the working days between its two dates", () => {
    for (const c of en.changes)
      expect(c.finishShiftWorkingDays, `#${c.number}`).toBe(
        workingDaysBetween(cal(), c.finishBefore, c.finishAfter)
      );
    // the request that moves the event really moves the finish
    const moved = en.changes.find((c) => c.title.startsWith("Move the event"))!;
    expect(moved.finishShiftWorkingDays).toBe(5);
    expect(moved.finishAfter > moved.finishBefore).toBe(true);
  });

  it("a withdrawn request was decided by the person who raised it; the others by someone else", () => {
    const by = (status: string) => en.changes.filter((c) => c.status === status);
    expect(by("WITHDRAWN").length).toBe(1);
    for (const c of by("WITHDRAWN")) {
      expect(c.decidedBy).toBeTruthy();
      expect(c.decidedBy).toBe(c.raisedBy);
    }
    for (const c of [...by("APPROVED"), ...by("REJECTED")]) {
      expect(c.decidedBy).toBeTruthy();
      expect(c.decidedBy).not.toBe(c.raisedBy);
    }
    for (const c of by("PENDING")) {
      expect(c.decidedBy).toBe("");
      expect(c.decidedAt).toBe("");
    }
  });

  it("an approved request created the next baseline version; the others created none", () => {
    for (const c of en.changes)
      expect(c.resultingVersion === null, `#${c.number} ${c.status}`).toBe(c.status !== "APPROVED");
    expect(en.meta.baselineVersion).toBe(2);
  });
});

describe("a fixed-date event has no requested finish and its state does not follow the SPI", () => {
  it("is an event project, with no requested finish and a RAG reason that is not the SPI", () => {
    expect(en.meta.dateMode).toBe("event");
    expect(en.meta.requestedFinish).toBeNull();
    expect(en.meta.spi).not.toBeNull();
    expect(en.meta.spi!).toBeLessThan(0.8); // the SPI is low (work is behind) ...
    expect(en.meta.rag).toBe("AMBER"); // ... and the state follows the preparation and the contingency instead
    for (const r of en.meta.ragReasons) expect(r).not.toMatch(/Schedule performance/);
    expect(en.meta.ragReasons.join(" ")).toMatch(/contingency needs/);
  });

  it.each(["en", "ar"] as const)("no file prints a requested finish (%s)", async (lang) => {
    const word = lang === "en" ? "Requested finish" : "النهاية المطلوبة";
    const texts = [
      ...(await workbookTexts((await createExport(s.pm, s.projectId, "excel", { lang })).body)),
      ...(await pptxTexts((await createExport(s.pm, s.projectId, "pptx", { lang })).body)),
      ...(await pdfTexts((await createExport(s.pm, s.projectId, "pdf", { lang })).body)),
      ...csvTexts((await createExport(s.pm, s.projectId, "csv", { lang, table: "timeline" })).body),
    ];
    expect(texts.filter((t) => t.includes(word))).toEqual([]);
  });
});

describe("the plan behind the sample: approvers, event days and links", () => {
  const stakeholderId = (name: string) => en.raci.stakeholders.find((x) => x.name === name)!.id;

  it("every gate's approver is its Accountable person in the RACI (Plan Approval: the Steering Committee)", () => {
    const gates = en.activities.filter((a) => a.kind === "gate");
    expect(gates.length).toBe(4);
    for (const g of gates) {
      expect(g.approver, g.name).toBeTruthy();
      const letters = en.raci.stakeholders
        .map((x) => [x.name, en.raci.letters[`${g.id}|${x.id}`]] as const)
        .filter(([, l]) => l === "A" || l === "A/R");
      expect(letters, g.name).toEqual([[g.approver, "A"]]);
    }
    const plan = gates.find((g) => g.name === "Plan Approval")!;
    expect(plan.approver).toBe("Steering Committee");
    expect(en.raci.letters[`${plan.id}|${stakeholderId("Project Sponsor")}`]).toBe("C");
    const steering = en.stakeholders.find((x) => x.name === "Steering Committee")!;
    expect([steering.power, steering.interest]).toEqual([5, 4]);
    expect(steering.roleTitle).toBe("Oversees the project and approves key decisions");
  });

  it("the three event days are numbered together and have the same owner and the same RACI", () => {
    const days = en.activities
      .filter((a) => a.eventDay !== null)
      .sort((x, y) => x.eventDay! - y.eventDay!);
    expect(days.map((d) => d.name)).toEqual(["Execute Day 1", "Execute Day 2", "Execute Day 3"]);
    const [ws, first] = days[0].code.split(".").map(Number);
    expect(days.map((d) => d.code)).toEqual([0, 1, 2].map((k) => `${ws}.${first + k}`));
    expect(new Set(days.map((d) => d.ownerRole)).size).toBe(1);
    expect(days[0].ownerRole).not.toBe("Project Manager");
    const row = (id: string) =>
      en.raci.stakeholders.map((x) => en.raci.letters[`${id}|${x.id}`] ?? "").join("|");
    expect(row(days[1].id)).toBe(row(days[0].id));
    expect(row(days[2].id)).toBe(row(days[0].id));
    expect(row(days[0].id)).toMatch(/R/);
  });

  it("no activity lists a predecessor it already waits for through another one", async () => {
    const plan = await loadPlan(s.pm, s.projectId);
    const redundant = reduceTransitive(plan);
    expect(redundant.notes).toEqual([]);
    const byName = new Map(en.activities.map((a) => [a.name, a]));
    const codeOf = new Map(en.activities.map((a) => [a.code, a.name]));
    const preds = (name: string) => byName.get(name)!.predecessors.map((p) => codeOf.get(p.code));
    expect(preds("Lessons Learned")).not.toContain("Go-Live Approval");
    expect(preds("Go-Live Approval").length).toBeLessThan(10);
    expect(preds("Plan Approval").length).toBeLessThan(8);
  });

  it("MS Project names the holiday; the PDF's Gantt names its months with the year in full, from March", async () => {
    const xml = (await createExport(s.pm, s.projectId, "msproject")).body.toString("utf8");
    expect(xml).toContain("<Name>Public holiday</Name>");
    expect(xml).not.toContain("<Name>Non-working day</Name>");
    const pdf = (await pdfTexts((await createExport(s.pm, s.projectId, "pdf")).body)).join("\n");
    for (const month of ["Mar 2027", "Apr 2027", "May 2027", "Jun 2027"])
      expect(pdf).toContain(month);
  });
});

describe("Excel: a WBS code is text, so 1.10 never turns into 1.1", () => {
  it.each(["en", "ar"] as const)("on the WBS, RACI and Milestones sheets (%s)", async (lang) => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(
      (await createExport(s.pm, s.projectId, "excel", { lang })).body as unknown as ExcelJS.Buffer
    );
    const model = await loadExportModel(s.pm, s.projectId, lang);
    const tables = buildTables(model, lang).filter((t) =>
      ["schedule", "raci", "milestones"].includes(t.id)
    );
    expect(tables.length).toBe(3);
    for (const t of tables) {
      const ws = wb.getWorksheet(t.sheet)!;
      const codeCol = t.columns.findIndex((c) => c.key === "code") + 1;
      expect(codeCol, t.id).toBeGreaterThan(0);
      let seen10 = false;
      let rows = 0;
      ws.eachRow((row, n) => {
        if (n === 1) return;
        const cell = row.getCell(codeCol);
        if (cell.value === null || cell.value === undefined || cell.value === "") return;
        rows++;
        expect(typeof cell.value, `${t.id} row ${n}`).toBe("string");
        expect(cell.numFmt, `${t.id} row ${n}`).toBe("@");
        if (cell.value === "1.10") seen10 = true;
      });
      expect(rows, t.id).toBeGreaterThan(3);
      if (t.id !== "milestones") expect(seen10, `${t.id} has an activity 1.10`).toBe(true);
    }
  });
});

describe("Arabic: every sentence the application writes is Arabic", () => {
  it("no Latin word is left in any file once what people and the built-in plans wrote is taken out", async () => {
    const authored = authoredTexts(en, [
      ...raciHeaders(en.raci.stakeholders.map((x) => x.name)).map((h) => h.label),
      // the names of the activities that only the rejected and the withdrawn request mention
      "Plan the VIP reception",
      "Set up a live stream of the keynote",
      "Book the photo booth",
    ]);
    const files: Record<string, string[]> = {
      xlsx: await workbookTexts(
        (await createExport(s.pm, s.projectId, "excel", { lang: "ar" })).body
      ),
      pptx: await pptxTexts((await createExport(s.pm, s.projectId, "pptx", { lang: "ar" })).body),
      pdf: await pdfTexts((await createExport(s.pm, s.projectId, "pdf", { lang: "ar" })).body),
    };
    for (const t of TABLE_IDS)
      files[`csv-${t}`] = csvTexts(
        (await createExport(s.pm, s.projectId, "csv", { lang: "ar", table: t })).body
      );
    const leaks: string[] = [];
    for (const [name, texts] of Object.entries(files))
      for (const t of texts) {
        const left = leftoverEnglish(t, authored);
        if (left.length) leaks.push(`${name}: ${left.join(" ")}  <=  ${t.slice(0, 140)}`);
      }
    expect(leaks).toEqual([]);
  });

  it("the Arabic files carry the same numbers and dates as the English ones", async () => {
    const ar = await loadExportModel(s.pm, s.projectId, "ar");
    expect({ ...ar.meta, ragReasons: [], statusLabel: "" }).toEqual({
      ...en.meta,
      ragReasons: [],
      statusLabel: "",
    });
    expect(ar.activities).toEqual(en.activities);
    expect(ar.decisions.length).toBe(en.decisions.length);
    expect(ar.changes.map((c) => [c.number, c.finishShiftWorkingDays])).toEqual(
      en.changes.map((c) => [c.number, c.finishShiftWorkingDays])
    );
    // every decision names the same facts: the figures inside it are the same in both languages
    // (Arabic writes one and two as words; `arabicFigures` reads them back as 1 and 2)
    const nums = arabicFigures;
    en.decisions.forEach((d, i) => expect(nums(ar.decisions[i].text), d.text).toBe(nums(d.text)));
    en.meta.ragReasons.forEach((r, i) => expect(nums(ar.meta.ragReasons[i]), r).toBe(nums(r)));
  });
});
