import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { XMLParser } from "fast-xml-parser";
import { parse } from "csv-parse/sync";
import { buildTable } from "@/lib/exports/tables";
import { tableToCsv } from "@/lib/exports/csv/csv";
import { buildWorkbook } from "@/lib/exports/excel/excel";
import { buildMsProjectXml } from "@/lib/exports/msproject-xml/msproject";
import { buildPlanPdf } from "@/lib/exports/pdf/plan-document";
import { buildStatusDeck } from "@/lib/exports/pptx/status-deck";
import { applyDecisionPhrasing, statusFacts, templateStatusText } from "@/lib/exports/status-facts";
import { bufferText } from "@/lib/progress/buffer";
import { sampleModel } from "../../helpers/export-model";
import { parsePdf } from "../../helpers/pdf-text";
import { parsePptx } from "../../helpers/pptx-text";

/**
 * One finish date. The sample model is built like the real demo project: the last activity ends two working days before
 * the finish the plan quotes, because two days of contingency are carried at the end. Every export must report the SAME
 * finish, and show the buffer as a visible line, so the days between the last activity and the finish are accounted for.
 */
const model = sampleModel();
const finish = model.meta.forecastFinish!;
const buffer = model.meta.buffer!;
const lastActivity = buffer.lastActivityFinish!;

const iso = /\d{4}-\d{2}-\d{2}/;
const day = (v: unknown) => String(v instanceof Date ? v.toISOString() : v).match(iso)?.[0];

describe("every export reports the same finish date", () => {
  it("the sample has the shape of the real case: the last activity ends before the finish", () => {
    expect(buffer.tailDays).toBeGreaterThan(0);
    expect(lastActivity < finish).toBe(true);
    expect(model.meta.baselineFinish).toBe(finish);
    expect(model.meta.requestedFinish).toBe(finish);
    // And the activities themselves all end on or before the last activity.
    for (const a of model.activities) expect(a.plannedFinish! <= lastActivity).toBe(true);
  });

  it("Excel: the Timeline sheet and the schedule's last line end on the finish; the buffer is a line", async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await buildWorkbook(model)) as unknown as ExcelJS.Buffer);
    const t = wb.getWorksheet("Timeline")!;
    const facts = new Map<string, { date: unknown; note: unknown }>();
    t.eachRow((r) =>
      facts.set(String(r.getCell(1).value), { date: r.getCell(2).value, note: r.getCell(3).value })
    );
    expect(day(facts.get("Forecast finish")!.date)).toBe(finish);
    expect(day(facts.get("Baseline finish")!.date)).toBe(finish);
    expect(day(facts.get("Last activity finishes")!.date)).toBe(lastActivity);
    expect(String(facts.get("Forecast finish")!.note)).toContain("contingency buffer");
    expect(String(facts.get("Contingency buffer")!.note)).toContain(
      `${buffer.tailDays} working days at the end of the project`
    );
    const s = wb.getWorksheet("WBS & Schedule")!;
    const header = (s.getRow(1).values as unknown[]).map(String);
    const colFinish = header.indexOf("Planned finish");
    let latest = "";
    let bufferLine = "";
    s.eachRow((r, i) => {
      if (i === 1) return;
      const d = day(r.getCell(colFinish).value);
      if (d && d > latest) latest = d;
      if (String(r.getCell(2).value).startsWith("Project contingency buffer"))
        bufferLine = String(day(r.getCell(colFinish).value));
    });
    expect(latest).toBe(finish);
    expect(bufferLine).toBe(finish);
  });

  it("CSV: the timeline file and the schedule file agree", () => {
    const rows = parse(tableToCsv(buildTable(model, "timeline")), { bom: true }) as string[][];
    expect(rows.find((r) => r[0] === "Forecast finish")![1]).toContain(finish);
    const sched = parse(tableToCsv(buildTable(model, "schedule")), { bom: true }) as string[][];
    const h = sched[0];
    const dates = sched.slice(1).map((r) => r[h.indexOf("Planned finish")]);
    expect([...dates].sort().at(-1)).toContain(finish);
    expect(sched.at(-1)![1]).toContain("Project contingency buffer");
  });

  it("MS Project XML: the project and its last task end on the finish, and the buffer is a task", () => {
    const doc = new XMLParser({
      ignoreAttributes: false,
      parseTagValue: false,
      isArray: (n) => n === "Task",
    }).parse(buildMsProjectXml(model)).Project;
    expect(String(doc.FinishDate).slice(0, 10)).toBe(finish);
    const tasks = doc.Tasks.Task as Record<string, string>[];
    expect(String(tasks[0].Finish).slice(0, 10)).toBe(finish);
    const last = tasks.at(-1)!;
    expect(last.Name).toContain("Project contingency buffer");
    expect(String(last.Finish).slice(0, 10)).toBe(finish);
    // Without the buffer task the file would end on the last activity: the old mismatch.
    const real = tasks
      .slice(1)
      .filter((t) => !String(t.Name).includes("contingency buffer") && t.Finish);
    expect(
      real
        .map((t) => String(t.Finish).slice(0, 10))
        .sort()
        .at(-1)
    ).toBe(lastActivity);
  });

  it("PDF: the cover, the charter summary and the schedule all show the finish and the buffer", async () => {
    const pdf = await parsePdf(await buildPlanPdf(model));
    const cover = pdf.pages[0];
    expect(cover).toMatch(new RegExp(`Forecast finish\\s+${finish}`));
    const charter = pdf.pages.find((p) => p.includes("Charter summary"))!;
    expect(charter).toMatch(new RegExp(`Forecast finish\\s+${finish}`));
    expect(charter).toMatch(new RegExp(`Baseline finish\\s+${finish}`));
    expect(charter).toContain("Contingency buffer");
    const text = pdf.pages.join("\n");
    expect(text).toContain("Project contingency buffer (end of project)");
    expect(text).toContain(bufferText(buffer).slice(0, 40));
  }, 60_000);

  it("PowerPoint: the RAG slide shows the finish and the buffer", async () => {
    const facts = statusFacts(model);
    const pptx = await parsePptx(
      await buildStatusDeck({
        model,
        text: templateStatusText(facts),
        decisions: applyDecisionPhrasing(facts, []),
        source: "template",
      })
    );
    const all = pptx.slides.join("\n");
    expect(all).toMatch(new RegExp(`Forecast finish\\s*\\n?\\s*${finish}`));
    expect(all).toMatch(new RegExp(`Baseline finish\\s*\\n?\\s*${finish}`));
    expect(all).toContain("Contingency buffer");
    expect(all).toContain(`${buffer.tailDays} at the end`);
  }, 60_000);

  it("a plan with no end-of-project buffer needs no extra line anywhere", async () => {
    const plain = sampleModel();
    plain.meta.buffer = null;
    plain.meta.baselineBuffer = null;
    expect(buildTable(plain, "schedule").rows.some((r) => r.type === "Buffer")).toBe(false);
    expect(buildMsProjectXml(plain)).not.toContain("contingency buffer (end of project)");
  });
});

describe("every export reports the same preparation count", () => {
  const prep = model.meta.preparation!;
  const flat = (s: string) => s.replace(/\s+/g, " ");

  it("the sample is a fixed event with a preparation count", () => {
    expect(prep.neededDays).toBeLessThan(prep.neededWithContingencyDays);
    expect(prep.neededWithContingencyDays).toBeLessThanOrEqual(prep.availableDays);
  });

  it("Excel About sheet and the CSV timeline carry the three numbers and what they count", async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await buildWorkbook(model)) as unknown as ExcelJS.Buffer);
    const about = new Map<string, unknown>();
    wb.getWorksheet("About")!.eachRow((r) =>
      about.set(String(r.getCell(1).value), r.getCell(2).value)
    );
    expect(about.get("Preparation needs (working days)")).toBe(prep.neededDays);
    expect(about.get("Preparation needs with contingency (working days)")).toBe(
      prep.neededWithContingencyDays
    );
    expect(about.get("Available before Event Day 1 (working days)")).toBe(prep.availableDays);
    expect(String(about.get("What these count"))).toContain("closing, survey, settlement");
    const rows = parse(tableToCsv(buildTable(model, "timeline")), { bom: true }) as string[][];
    const line = rows.find((r) => r[0] === "Preparation (working days)")!;
    expect(line[2]).toContain(
      `${prep.neededDays} working days (${prep.neededWithContingencyDays} with the contingency); ${prep.availableDays} are available before Event Day 1`
    );
  });

  it("PDF charter summary and the status deck show them too", async () => {
    const pdf = await parsePdf(await buildPlanPdf(model));
    const text = flat(pdf.pages.join("\n"));
    expect(text).toContain(
      `needs ${prep.neededDays} working days (${prep.neededWithContingencyDays} with the contingency); ${prep.availableDays} are available before Event Day 1`
    );
    const facts = statusFacts(model);
    const pptx = await parsePptx(
      await buildStatusDeck({
        model,
        text: templateStatusText(facts),
        decisions: applyDecisionPhrasing(facts, []),
        source: "template",
      })
    );
    expect(flat(pptx.slides.join("\n"))).toContain(
      `Needs ${prep.neededDays} (${prep.neededWithContingencyDays} with contingency); ${prep.availableDays} available before Event Day 1`
    );
  }, 60_000);
});
