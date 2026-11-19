import { safeText } from "@/lib/exports/sanitize";
import type { CellValue, ExportColumn, ExportTable } from "@/lib/exports/tables";
import { labeller, type ExportLang, type L } from "@/lib/exports/lang";

/**
 * CSV for one table (RFC 4180: comma separated, CRLF line ends, quotes doubled). UTF-8 with a byte order mark so
 * Excel reads non-English text correctly. Every TEXT cell goes through `safeText`, so a value that starts with
 * `=`, `+`, `-`, `@`, a tab or a carriage return cannot run as a formula when the file is opened in a
 * spreadsheet. Numbers, dates and Yes/No are written as such and are not touched.
 */

export const CSV_BOM = "﻿";

function quote(v: string): string {
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

function cell(column: ExportColumn, value: CellValue, L: L): string {
  if (value === null || value === undefined || value === "") return "";
  switch (column.kind) {
    case "bool":
      return value ? L("Yes") : L("No");
    case "number":
      return typeof value === "number" && Number.isFinite(value) ? String(value) : "";
    case "date":
      return typeof value === "string" ? quote(safeText(value)) : "";
    default:
      return quote(safeText(String(value)));
  }
}

export function tableToCsv(table: ExportTable, lang: ExportLang = "en"): string {
  const L = labeller(lang);
  const head = table.columns.map((c) => quote(safeText(c.header))).join(",");
  // A file of one table also carries the lines the table keeps for flat files (the schedule's contingency sentence).
  const lines = [...table.rows, ...(table.flatFileRows ?? [])].map((r) =>
    table.columns.map((c) => cell(c, r[c.key] ?? null, L)).join(",")
  );
  return `${CSV_BOM}${[head, ...lines].join("\r\n")}\r\n`;
}
