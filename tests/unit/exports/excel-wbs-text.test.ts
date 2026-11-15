import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { buildWorkbook } from "@/lib/exports/excel/excel";
import { buildTables } from "@/lib/exports/tables";
import { sampleModel } from "../../helpers/export-model";

/**
 * A WBS code is a label, not a number: 1.10 must never show as 1.1 (Excel would read it as the number one point one and drop
 * the zero). Every WBS cell of the WBS, RACI and Milestones sheets is text AND carries the text number format, in both languages.
 */
const model = sampleModel();
const WBS_SHEETS = ["schedule", "raci", "milestones"];

describe.each(["en", "ar"] as const)("Excel WBS codes are text (%s)", (lang) => {
  it("on the WBS, RACI and Milestones sheets: a string, with the text format, 1.10 intact", async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await buildWorkbook(model, lang)) as unknown as ExcelJS.Buffer);
    const tables = buildTables(model, lang).filter((t) => WBS_SHEETS.includes(t.id));
    expect(tables.map((t) => t.id).sort()).toEqual([...WBS_SHEETS].sort());
    for (const t of tables) {
      const ws = wb.getWorksheet(t.sheet)!;
      const col = t.columns.findIndex((c) => c.key === "code") + 1;
      expect(col, t.id).toBeGreaterThan(0);
      const seen: string[] = [];
      ws.eachRow((row, n) => {
        if (n === 1) return;
        const cell = row.getCell(col);
        if (cell.value === null || cell.value === undefined || cell.value === "") return;
        expect(typeof cell.value, `${t.id} row ${n}`).toBe("string");
        expect(cell.numFmt, `${t.id} row ${n}`).toBe("@");
        seen.push(String(cell.value));
      });
      expect(seen.length, t.id).toBeGreaterThan(3);
      // the codes that a number would have damaged are all there as written
      if (t.id !== "milestones") {
        expect(seen).toContain("1.10");
        expect(seen).not.toContain("1.1 ");
      }
      expect(new Set(seen).size, `${t.id}: no code was merged with another`).toBe(seen.length);
    }
  });

  it("the cell is not a number type even when the code looks like one", async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await buildWorkbook(model, lang)) as unknown as ExcelJS.Buffer);
    const t = buildTables(model, lang).find((x) => x.id === "schedule")!;
    const ws = wb.getWorksheet(t.sheet)!;
    ws.eachRow((row, n) => {
      if (n === 1) return;
      const cell = row.getCell(1);
      if (cell.value !== null && /^\d+\.\d+$/.test(String(cell.value)))
        expect(cell.type, `row ${n} ${cell.value}`).toBe(ExcelJS.ValueType.String);
    });
  });
});
