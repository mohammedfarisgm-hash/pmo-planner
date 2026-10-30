import { describe, expect, it } from "vitest";
import { XMLParser } from "fast-xml-parser";
import ExcelJS from "exceljs";
import { buildTable } from "@/lib/exports/tables";
import { tableToCsv } from "@/lib/exports/csv/csv";
import { buildWorkbook } from "@/lib/exports/excel/excel";
import {
  CONSTRAINT_MSO,
  EVENT_CALENDAR_UID,
  buildMsProjectXml,
} from "@/lib/exports/msproject-xml/msproject";
import { buildPlanPdf } from "@/lib/exports/pdf/plan-document";
import { sampleModel, sampleModelWithEventDays } from "../../helpers/export-model";
import { parsePdf } from "../../helpers/pdf-text";

const withDays = sampleModelWithEventDays();

describe("Excel and CSV carry the event dates", () => {
  it("the Timeline table lists the earliest start, the event, each execution day and whether the date can move", () => {
    const t = buildTable(withDays, "timeline");
    const text = (k: string) => t.rows.map((r) => String(r[k] ?? ""));
    expect(text("item")).toEqual(
      expect.arrayContaining([
        "Earliest day work can start",
        "Event start",
        "Event finish",
        "Date flexible",
        "Requested finish",
      ])
    );
    expect(t.rows.filter((r) => String(r.item).includes("Execute Day"))).toHaveLength(2);
    expect(text("note").join("|")).toContain("Held to this day, even if it is a weekend day");
    expect(t.rows.find((r) => r.item === "Date flexible")!.note).toMatch(/^No:/);
  });

  it("the schedule carries the event day number and the fixed date of each execution activity", () => {
    const t = buildTable(withDays, "schedule");
    const rows = t.rows.filter((r) => r.eventDay);
    expect(rows.map((r) => r.eventDay)).toEqual([1, 2]);
    expect(rows.map((r) => String(r.fixedDate).slice(0, 10))).toEqual(["2027-05-20", "2027-05-21"]);
    // An ordinary activity has neither.
    expect(t.rows.find((r) => !r.eventDay)!.fixedDate).toBeNull();
  });

  it("a flexible date says so; no fixed date says that instead", () => {
    const flexible = sampleModelWithEventDays();
    flexible.meta.eventFlexible = true;
    expect(
      buildTable(flexible, "timeline").rows.find((r) => r.item === "Date flexible")!.note
    ).toMatch(/^Yes/);
    const none = sampleModel();
    Object.assign(none.meta, {
      eventStart: null,
      eventFinish: null,
      eventDayCount: 0,
      dateMode: "none",
    });
    const t = buildTable(none, "timeline");
    expect(t.rows.map((r) => r.note).join("|")).toContain(
      "No fixed date: the finish is calculated"
    );
    expect(t.rows.some((r) => r.item === "Event start")).toBe(false);
  });

  it("the CSV and the workbook have the Timeline sheet", async () => {
    const csv = tableToCsv(buildTable(withDays, "timeline"));
    expect(csv).toContain("Event start");
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await buildWorkbook(withDays)) as unknown as ExcelJS.Buffer);
    const ws = wb.getWorksheet("Timeline")!;
    expect(ws).toBeDefined();
    const items: string[] = [];
    ws.eachRow((r) => items.push(String(r.getCell(1).value)));
    expect(items).toContain("Event start");
    expect(items.filter((i) => i.includes("Execute Day"))).toHaveLength(2);
  });
});

describe("MS Project XML fixes execution days to their own day", () => {
  const parser = new XMLParser({
    ignoreAttributes: false,
    parseTagValue: false,
    isArray: (n) => ["Task", "Calendar", "WeekDay"].includes(n),
  });
  const doc = parser.parse(buildMsProjectXml(withDays)).Project;
  const tasks = doc.Tasks.Task as Record<string, string>[];
  const calendars = doc.Calendars.Calendar as {
    UID: string;
    Name: string;
    WeekDays: { WeekDay: { DayType: string; DayWorking: string }[] };
  }[];

  it("adds a second calendar where every day is a working day", () => {
    expect(calendars).toHaveLength(2);
    const event = calendars.find((c) => Number(c.UID) === EVENT_CALENDAR_UID)!;
    expect(event.Name).toBe("Event days");
    expect(event.WeekDays.WeekDay.every((d) => d.DayWorking === "1")).toBe(true);
    // The project's own calendar still has its weekend.
    const standard = calendars.find((c) => c.Name === "Standard")!;
    expect(standard.WeekDays.WeekDay.filter((d) => d.DayWorking === "0")).toHaveLength(2);
  });

  it("each execution day is 'Must Start On' its day, on the event calendar", () => {
    const fixed = tasks.filter((t) => /^Execute Day/.test(t.Name));
    expect(fixed).toHaveLength(2);
    expect(fixed.map((t) => t.ConstraintDate?.slice(0, 10))).toEqual(["2027-05-20", "2027-05-21"]);
    for (const t of fixed) {
      expect(Number(t.ConstraintType)).toBe(CONSTRAINT_MSO);
      expect(Number(t.CalendarUID)).toBe(EVENT_CALENDAR_UID);
      expect(t.Start.slice(0, 10)).toBe(t.ConstraintDate.slice(0, 10));
      expect(t.Duration).toBe("PT8H0M0S");
    }
  });

  it("no other task is on the event calendar or fixed to a day", () => {
    for (const t of tasks.filter((x) => !/^Execute Day/.test(x.Name))) {
      expect(t.CalendarUID, t.Name).toBeUndefined();
      expect(Number(t.ConstraintType), t.Name).not.toBe(CONSTRAINT_MSO);
    }
  });

  it("without execution days there is one calendar and no fixed constraints", () => {
    const d = parser.parse(buildMsProjectXml(sampleModel())).Project;
    expect(d.Calendars.Calendar).toHaveLength(1);
    expect(
      (d.Tasks.Task as Record<string, string>[]).some((t) => Number(t.ConstraintType) === 2)
    ).toBe(false);
  });

  it("notes the event on the project summary task", () => {
    expect(tasks[0].Notes).toContain("Event: 2027-05-20 to 2027-05-21");
  });
});

describe("the PDF names the event", () => {
  it("the cover and the charter summary show the event dates and its length", async () => {
    const pdf = await parsePdf(await buildPlanPdf(withDays));
    expect(pdf.pages[0]).toMatch(/Earliest start/);
    expect(pdf.pages[0]).toMatch(/Event\s+2027-05-20 to 2027-05-21 \(2 days\)/);
    const charter = pdf.pages.find((p) => p.includes("Charter summary"))!;
    expect(charter).toMatch(/Event\s+2027-05-20 to 2027-05-21 \(2 days\)/);
  }, 60_000);

  it("a project with no fixed date says so instead", async () => {
    const none = sampleModel();
    Object.assign(none.meta, {
      eventStart: null,
      eventFinish: null,
      eventDayCount: 0,
      dateMode: "none",
    });
    const pdf = await parsePdf(await buildPlanPdf(none));
    expect(pdf.pages[0]).toContain("None (finish calculated)");
  }, 60_000);
});
