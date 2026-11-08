import ExcelJS from "exceljs";
import { PREPARATION_COUNT_EXPLAINED, readyInTimeText } from "@/lib/progress/feasibility-text";
import { safeText } from "@/lib/exports/sanitize";
import type { ExportModel } from "@/lib/exports/model";
import { buildTables, type CellValue, type ExportColumn } from "@/lib/exports/tables";
import { labeller, type ExportLang, type L } from "@/lib/exports/lang";

/**
 * The Excel workbook: an "About" sheet and one sheet per table (WBS & Schedule, Stakeholders, RACI, Risks,
 * Communication Plan, Milestones, Change Log). The Change Log lists EVERY request with its status: the
 * workbook is the audit copy. Every text cell goes through `safeText` (no cell can run as a formula); dates
 * are real dates, numbers are numbers. Pure: takes the model, returns the file's bytes.
 */

const DATE_FORMAT = "yyyy-mm-dd";

const utc = (day: string): Date => new Date(`${day}T00:00:00.000Z`);

function put(cell: ExcelJS.Cell, column: ExportColumn, value: CellValue, L: L) {
  if (value === null || value === undefined || value === "") return;
  switch (column.kind) {
    case "date":
      if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
        cell.value = utc(value);
        cell.numFmt = DATE_FORMAT;
      } else cell.value = safeText(String(value));
      break;
    case "number":
      cell.value = typeof value === "number" && Number.isFinite(value) ? value : null;
      break;
    case "bool":
      cell.value = value ? L("Yes") : L("No");
      break;
    default:
      cell.value = safeText(String(value));
      // WBS codes such as 1.10 must stay text: a text number format keeps Excel from reading them as the number 1.1.
      if (column.key === "code") cell.numFmt = "@";
  }
}

export async function buildWorkbook(model: ExportModel, lang: ExportLang = "en"): Promise<Buffer> {
  const L = labeller(lang);
  const rtl = lang === "ar";
  // Arabic: sheets read right to left, and the font is one every Office installation has Arabic letters in.
  const fontName = rtl ? "Arial" : undefined;
  const wb = new ExcelJS.Workbook();
  wb.creator = safeText(model.meta.organizationName || "PMO Planner");
  wb.title = safeText(`${model.meta.projectName} (${model.meta.exportDate})`);
  wb.created = utc(model.meta.exportDate);
  wb.modified = utc(model.meta.exportDate);

  const about = wb.addWorksheet(L("About"));
  about.views = [{ rightToLeft: rtl }];
  about.getColumn(1).width = 30;
  about.getColumn(2).width = 70;
  const m = model.meta;
  const facts: [string, CellValue][] = [
    [L("Project"), m.projectName],
    [L("Organization"), m.organizationName],
    [L("Project manager"), m.projectManager],
    [L("Export date"), m.exportDate],
    [L("Baseline version"), m.baselineVersion ? `v${m.baselineVersion}` : L("No baseline yet")],
    [L("Project status"), L(m.statusLabel)],
    [L("Start"), m.startDate],
    ...(m.requestedFinish ? [[L("Requested finish"), m.requestedFinish] as [string, string]] : []),
    ...(m.preparation
      ? ([
          [L("Preparation needs (working days)"), m.preparation.neededDays],
          [
            L("Preparation needs with contingency (working days)"),
            m.preparation.neededWithContingencyDays,
          ],
          [L("Available before Event Day 1 (working days)"), m.preparation.availableDays],
          ...(readyInTimeText(m.preparation)
            ? ([[L("Ready in time"), readyInTimeText(m.preparation)]] as [string, CellValue][])
            : []),
          [L("What these count"), PREPARATION_COUNT_EXPLAINED],
        ] as [string, CellValue][])
      : []),
    [L("Baseline finish"), m.baselineFinish],
    [L("Forecast finish"), m.forecastFinish],
    [L("Schedule health (RAG)"), m.rag ? L(m.rag) : L("Not tracked yet")],
    [L("Schedule Performance Index"), m.spi === null ? null : Number(m.spi.toFixed(2))],
    [L("Overall progress (%)"), m.overallPercent],
    [
      L("Change requests"),
      L("{n} in the Change Log sheet (all statuses)", { n: model.changes.length }),
    ],
  ];
  for (const [k, v] of facts) {
    const row = about.addRow({});
    row.getCell(1).value = safeText(k);
    row.getCell(1).font = { bold: true, name: fontName };
    const c = row.getCell(2);
    if (typeof v === "number") c.value = v;
    else if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
      c.value = utc(v);
      c.numFmt = DATE_FORMAT;
      c.alignment = { horizontal: "left" };
    } else if (v !== null) c.value = safeText(String(v));
  }

  for (const table of buildTables(model, lang)) {
    const ws = wb.addWorksheet(table.sheet);
    ws.columns = table.columns.map((c) => ({ key: c.key, width: c.width ?? 16 }));
    const header = ws.addRow([]);
    table.columns.forEach((c, i) => {
      const cell = header.getCell(i + 1);
      cell.value = safeText(c.header);
      cell.font = { bold: true, color: { argb: "FFFFFFFF" }, name: fontName };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F3A5F" } };
      cell.alignment = { vertical: "middle", wrapText: true };
    });
    for (const r of table.rows) {
      const row = ws.addRow([]);
      table.columns.forEach((c, i) => {
        const cell = row.getCell(i + 1);
        put(cell, c, r[c.key] ?? null, L);
        cell.alignment = { vertical: "top", wrapText: c.kind === "text" };
        if (fontName) cell.font = { name: fontName };
      });
    }
    ws.views = [
      { state: "frozen", ySplit: 1, xSplit: table.id === "schedule" ? 2 : 0, rightToLeft: rtl },
    ];
    if (table.rows.length > 0)
      ws.autoFilter = {
        from: { row: 1, column: 1 },
        to: { row: 1, column: table.columns.length },
      };
  }
  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out as ArrayBuffer);
}
