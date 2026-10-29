import type { Day } from "@/lib/scheduler";

/**
 * Making what goes into export files safe, and naming the files. Pure.
 *
 * FORMULA INJECTION: a spreadsheet runs a cell as a formula when its text starts with `=`, `+`, `-`, `@`, a
 * tab or a carriage return. Activity names, stakeholder names, risks and comments are typed by people (and
 * written by an AI), so any of them could be `=HYPERLINK(...)`. Every TEXT value in a CSV or an Excel file
 * goes through \`safeText\`, which puts a single quote in front of such a value so it is shown as text and
 * never evaluated. Numbers and dates are written as numbers and dates, not as text, and are not touched.
 */

/** The characters that make a spreadsheet read a text cell as a formula. */
export const FORMULA_START = /^[=+\-@\t\r]/;

/** Control characters XML (and so xlsx) cannot carry. Tab, line feed and carriage return are kept. */
const XML_UNSAFE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

export const MAX_CELL_TEXT = 32_000;

export function stripControl(value: string): string {
  return value.replace(XML_UNSAFE, "");
}

/** Text for a spreadsheet or CSV cell: control characters removed, formulas defused, length capped. */
export function safeText(value: string): string {
  let v = stripControl(value);
  if (v.length > MAX_CELL_TEXT) v = `${v.slice(0, MAX_CELL_TEXT)}...`;
  return FORMULA_START.test(v) ? `'${v}` : v;
}

// ---------------------------------------------------------------------------------------------
// File names
// ---------------------------------------------------------------------------------------------

/** What an export is called in its file name. */
export type ExportKind = string;

const MAX_NAME = 60;

/** A project name made safe for a file name: letters, digits, spaces, dashes and underscores only. */
export function cleanFileNamePart(name: string): string {
  const kept = name
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}\p{M} _-]+/gu, "")
    .trim()
    .replace(/[\s_]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "");
  return kept.slice(0, MAX_NAME).replace(/-+$/g, "");
}

export function baselineTag(version: number | null): string {
  return version ? `baseline-v${version}` : "no-baseline";
}

/** "<project name>_<export type>_<YYYY-MM-DD>_baseline-v<N>.<ext>" with anything unsafe removed. */
export function exportFileName(input: {
  projectName: string;
  kind: ExportKind;
  date: Day;
  baselineVersion: number | null;
  ext: string;
}): string {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(input.date) ? input.date : "0000-00-00";
  const name = cleanFileNamePart(input.projectName) || "project";
  const kind = cleanFileNamePart(input.kind) || "export";
  const ext = input.ext.replace(/[^a-z0-9]/gi, "").toLowerCase();
  return `${name}_${kind}_${date}_${baselineTag(input.baselineVersion)}.${ext}`;
}

/** A Content-Disposition value: an ASCII fallback plus the exact UTF-8 name. */
export function contentDisposition(fileName: string): string {
  const ascii = fileName.replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}
