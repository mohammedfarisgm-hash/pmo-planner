import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { parse } from "csv-parse/sync";
import { buildTable, buildTables, TABLE_IDS } from "@/lib/exports/tables";
import { tableToCsv } from "@/lib/exports/csv/csv";
import { buildWorkbook } from "@/lib/exports/excel/excel";
import { FORMULA_START } from "@/lib/exports/sanitize";
import { bufferText } from "@/lib/progress/buffer";
import { DANGEROUS, sampleModel } from "../../helpers/export-model";

/** XML turns a bare carriage return into a line feed when a file is read back; the cell still starts with the quote. */
const norm = (s: string) => s.replace(/\r\n?/g, "\n");
const evil = sampleModel({ evil: true });
const plain = sampleModel();

/** A number such as -2 starts with "-" but is data, not text, and cannot run. */
const isPlainNumber = (s: string) => /^-?\d+(\.\d+)?$/.test(s);

function readCsv(text: string): string[][] {
  return parse(text, { bom: true, relax_column_count: false }) as string[][];
}

describe("tables", () => {
  it("has the tables the spec asks for (and the timeline), with the Change Log last", () => {
    const tables = buildTables(plain);
    expect(tables.map((t) => t.sheet)).toEqual([
      "Timeline",
      "WBS & Schedule",
      "Stakeholders",
      "RACI",
      "Risks",
      "Communication Plan",
      "Milestones",
      "Change Log",
    ]);
    expect(tables.map((t) => t.id)).toEqual([...TABLE_IDS]);
  });

  it("the schedule carries predecessors with type and lag, baseline dates and the constraint", () => {
    const t = buildTable(plain, "schedule");
    const withLag = plain.activities.find((a) => a.predecessors.some((p) => p.lagDays !== 0));
    if (withLag) {
      const row = t.rows.find((r) => r.code === withLag.code)!;
      expect(String(row.predecessors)).toMatch(/[A-Z]{2}[+-]\d+d/);
    }
    const snet = t.rows.find((r) => r.snet);
    expect(snet?.snet).toBe("2027-03-14");
    expect(t.rows.every((r) => r.baselineStart && r.baselineFinish)).toBe(true);
    // One row per activity, and the contingency carried at the end of the project as the last line.
    expect(t.rows).toHaveLength(plain.activities.length + 1);
    expect(t.rows.at(-1)!.type).toBe("Buffer");
  });

  it("the Change Log lists every request with its status (the Excel file is the audit copy)", () => {
    const t = buildTable(plain, "changes");
    expect(t.rows.map((r) => r.status)).toEqual(["Approved", "Rejected", "Withdrawn", "Pending"]);
    expect(t.rows[0].version).toBe(2);
    expect(t.rows[1].version).toBeNull();
  });
});

describe("CSV", () => {
  it("is UTF-8 with a byte order mark and CRLF line ends, and reads back with a parser", () => {
    const t = buildTable(plain, "schedule");
    const text = tableToCsv(t);
    expect(text.charCodeAt(0)).toBe(0xfeff);
    expect(text.endsWith("\r\n")).toBe(true);
    const rows = readCsv(text);
    expect(rows[0]).toEqual(t.columns.map((c) => c.header));
    // + the header, + the buffer carried at the end of the project, + the contingency sentence
    expect(rows).toHaveLength(plain.activities.length + 3);
    // The last line is the sentence the Timeline carries, in the activity column, with nothing in any other cell.
    expect(rows.at(-1)![1]).toBe(`Contingency buffer: ${bufferText(plain.meta.buffer)}`);
    expect(rows.at(-1)!.filter((cell) => cell !== "")).toHaveLength(1);
    expect(rows.at(-2)![1]).toBe("Project contingency buffer (end of project)");
    // The workbook does not get that line: its Timeline sheet has the sentence.
    expect(t.rows).toHaveLength(plain.activities.length + 1);
    expect(t.flatFileRows).toHaveLength(1);
    // Every row has every column: quoting held.
    for (const r of rows) expect(r).toHaveLength(t.columns.length);
    const first = plain.activities[0];
    expect(rows[1][0]).toBe(first.code);
    expect(rows[1][1]).toBe(first.name);
  });

  it("quotes commas, quotes and line breaks so values round-trip exactly", () => {
    const m = sampleModel();
    m.changes[0].summary = ['Add "Extra, rehearsal"', "second line"];
    m.changes[0].reason = 'He said "yes", then left\nand came back';
    const rows = readCsv(tableToCsv(buildTable(m, "changes")));
    const header = rows[0];
    expect(rows[1][header.indexOf("Changes")]).toBe('Add "Extra, rehearsal"\nsecond line');
    expect(rows[1][header.indexOf("Reason")]).toBe('He said "yes", then left\nand came back');
  });

  it("writes numbers, Yes/No and dates as such", () => {
    const rows = readCsv(tableToCsv(buildTable(plain, "schedule")));
    const h = rows[0];
    const r = rows[1];
    expect(r[h.indexOf("Critical")]).toMatch(/^(Yes|No)$/);
    expect(r[h.indexOf("Planned start")]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(r[h.indexOf("% complete")]).toMatch(/^\d+$/);
  });

  it.each(TABLE_IDS)("the %s table parses with a consistent column count", (id) => {
    const t = buildTable(evil, id);
    for (const row of readCsv(tableToCsv(t))) expect(row).toHaveLength(t.columns.length);
  });

  it("FORMULA INJECTION: a malicious activity name is written with a leading quote, and no text cell can run", () => {
    const rows = readCsv(tableToCsv(buildTable(evil, "schedule")));
    const name = rows.find(
      (r) => r[0] === evil.activities.find((a) => a.name === DANGEROUS.equals)!.code
    )![1];
    expect(name).toBe(`'${DANGEROUS.equals}`);
    expect(name.startsWith("=")).toBe(false);
  });

  it("FORMULA INJECTION: every payload, in every table and every header, is defused", () => {
    for (const id of TABLE_IDS) {
      const rows = readCsv(tableToCsv(buildTable(evil, id)));
      for (const row of rows)
        for (const cellText of row)
          if (!isPlainNumber(cellText))
            expect(FORMULA_START.test(cellText), `${id}: ${JSON.stringify(cellText)}`).toBe(false);
    }
    // The payloads really are in the data, so the check above is not vacuous.
    const everything = TABLE_IDS.map((id) => tableToCsv(buildTable(evil, id))).join("");
    for (const p of [DANGEROUS.plus, DANGEROUS.minus, DANGEROUS.at])
      expect(everything).toContain(`'${p}`);
    // A stakeholder named like a payload is a RACI column header: headers are defused too.
    expect(readCsv(tableToCsv(buildTable(evil, "raci")))[0]).toContain(`'${DANGEROUS.at}`);
  });

  it("does not touch negative numbers: they are numbers, not text", () => {
    const m = sampleModel();
    m.changes[1].finishShiftWorkingDays = -2;
    const rows = readCsv(tableToCsv(buildTable(m, "changes")));
    const h = rows[0];
    expect(rows[2][h.indexOf("Finish shift (working days)")]).toBe("-2");
  });
});

describe("Excel workbook", () => {
  it("opens with a parser and has the About sheet and every sheet", async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await buildWorkbook(plain)) as unknown as ExcelJS.Buffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual([
      "About",
      "Timeline",
      "WBS & Schedule",
      "Stakeholders",
      "RACI",
      "Risks",
      "Communication Plan",
      "Milestones",
      "Change Log",
    ]);
    const about = wb.getWorksheet("About")!;
    const facts = new Map<string, unknown>();
    about.eachRow((r) => facts.set(String(r.getCell(1).value), r.getCell(2).value));
    expect(facts.get("Project")).toBe("Annual Conference 2027");
    expect(facts.get("Baseline version")).toBe("v2");
    expect(facts.get("Schedule health (RAG)")).toBe("AMBER");
    expect(wb.title).toContain("2027-04-12");
  });

  it("the schedule sheet has one row per activity, real dates, numbers and frozen headers", async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await buildWorkbook(plain)) as unknown as ExcelJS.Buffer);
    const ws = wb.getWorksheet("WBS & Schedule")!;
    expect(ws.rowCount).toBe(plain.activities.length + 2); // header + activities + the buffer line
    const header = ws.getRow(1).values as string[];
    const col = (name: string) => header.indexOf(name);
    const first = ws.getRow(2);
    expect(first.getCell(col("WBS")).value).toBe(plain.activities[0].code);
    const start = first.getCell(col("Planned start")).value;
    expect(start).toBeInstanceOf(Date);
    expect((start as Date).toISOString().slice(0, 10)).toBe(plain.activities[0].plannedStart);
    expect(typeof first.getCell(col("Duration (working days)")).value).toBe("number");
    expect(ws.views[0]).toMatchObject({ state: "frozen", ySplit: 1 });
    expect(ws.getRow(1).getCell(1).font?.bold).toBe(true);
    // Predecessors with type, and the constraint.
    const snetRow = [...Array(ws.rowCount).keys()]
      .map((i) => ws.getRow(i + 1))
      .find((r) => r.getCell(col("Start no earlier than")).value instanceof Date)!;
    expect((snetRow.getCell(col("Start no earlier than")).value as Date).toISOString()).toContain(
      "2027-03-14"
    );
  });

  it("the Change Log sheet has every request with a Status column", async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await buildWorkbook(plain)) as unknown as ExcelJS.Buffer);
    const ws = wb.getWorksheet("Change Log")!;
    const header = ws.getRow(1).values as string[];
    const status = header.indexOf("Status");
    const statuses = [2, 3, 4, 5].map((r) => ws.getRow(r).getCell(status).value);
    expect(statuses).toEqual(["Approved", "Rejected", "Withdrawn", "Pending"]);
    expect(ws.getRow(2).getCell(header.indexOf("Baseline version created")).value).toBe(2);
    expect(ws.rowCount).toBe(5);
  });

  it("the RACI sheet is a matrix of R, A, C and I", async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await buildWorkbook(plain)) as unknown as ExcelJS.Buffer);
    const ws = wb.getWorksheet("RACI")!;
    const header = ws.getRow(1).values as string[];
    expect(header).toEqual(
      expect.arrayContaining(["WBS", "Activity", "Project Sponsor", "Project Manager"])
    );
    const values = new Set<unknown>();
    ws.eachRow((r, n) => {
      if (n > 1) r.eachCell((c, i) => i > 2 && values.add(c.value));
    });
    expect([...values].sort()).toEqual(["A", "I", "R"]);
  });

  it("FORMULA INJECTION: a malicious activity name is stored as text with a leading quote, never as a formula", async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await buildWorkbook(evil)) as unknown as ExcelJS.Buffer);
    const ws = wb.getWorksheet("WBS & Schedule")!;
    const name = ws
      .getRow(2 + evil.activities.findIndex((a) => a.name === DANGEROUS.equals))
      .getCell(2);
    expect(name.type).toBe(ExcelJS.ValueType.String);
    expect(name.value).toBe(`'${DANGEROUS.equals}`);
    expect(name.formula).toBeUndefined();
  });

  it("FORMULA INJECTION: no cell in any sheet is a formula or a text that starts like one", async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await buildWorkbook(evil)) as unknown as ExcelJS.Buffer);
    let strings = 0;
    for (const ws of wb.worksheets)
      ws.eachRow((row) =>
        row.eachCell((c) => {
          expect(c.type, `${ws.name}!${c.address}`).not.toBe(ExcelJS.ValueType.Formula);
          expect(c.type).not.toBe(ExcelJS.ValueType.Hyperlink);
          if (typeof c.value === "string") {
            strings++;
            expect(
              FORMULA_START.test(c.value),
              `${ws.name}!${c.address}: ${JSON.stringify(c.value)}`
            ).toBe(false);
          }
        })
      );
    expect(strings).toBeGreaterThan(50);
    // Each payload is present, defused.
    const all: string[] = [];
    for (const ws of wb.worksheets)
      ws.eachRow((row) => row.eachCell((c) => typeof c.value === "string" && all.push(c.value)));
    for (const p of [
      DANGEROUS.equals,
      DANGEROUS.plus,
      DANGEROUS.minus,
      DANGEROUS.at,
      DANGEROUS.tab,
      DANGEROUS.cr,
    ])
      expect(
        all.some((s) => norm(s) === norm(`'${p}`)),
        JSON.stringify(p)
      ).toBe(true);
  });

  it("keeps numbers as numbers: a negative variance is not turned into text", async () => {
    const m = sampleModel();
    m.changes[1].finishShiftWorkingDays = -2;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await buildWorkbook(m)) as unknown as ExcelJS.Buffer);
    const ws = wb.getWorksheet("Change Log")!;
    const header = ws.getRow(1).values as string[];
    expect(ws.getRow(3).getCell(header.indexOf("Finish shift (working days)")).value).toBe(-2);
  });
});
