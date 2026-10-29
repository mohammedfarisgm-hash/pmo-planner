import { safeText } from "@/lib/exports/sanitize";
import type { CellValue, ExportColumn, ExportTable } from "@/lib/exports/tables";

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

function cell(column: ExportColumn, value: CellValue): string {
  if (value === null || value === undefined || value === "") return "";
  switch (column.kind) {
    case "bool":
      return value ? "Yes" : "No";
    case "number":
      return typeof value === "number" && Number.isFinite(value) ? String(value) : "";
    case "date":
      return typeof value === "string" ? quote(safeText(value)) : "";
    default:
      return quote(safeText(String(value)));
  }
}

export function tableToCsv(table: ExportTable): string {
  const head = table.columns.map((c) => quote(safeText(c.header))).join(",");
  const lines = table.rows.map((r) =>
    table.columns.map((c) => cell(c, r[c.key] ?? null)).join(",")
  );
  return `${CSV_BOM}${[head, ...lines].join("\r\n")}\r\n`;
}
