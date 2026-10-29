import { describe, expect, it } from "vitest";
import {
  FORMULA_START,
  MAX_CELL_TEXT,
  baselineTag,
  cleanFileNamePart,
  contentDisposition,
  exportFileName,
  safeText,
} from "@/lib/exports/sanitize";
import { DANGEROUS } from "../../helpers/export-model";

describe("safeText: formula injection", () => {
  it.each([
    ["equals", "=1+1"],
    ["plus", "+1"],
    ["minus", "-1"],
    ["at", "@A1"],
    ["tab", "\t1"],
    ["carriage return", "\r1"],
  ])("puts a single quote in front of a text that starts with %s", (_label, text) => {
    expect(safeText(text)).toBe(`'${text}`);
    expect(FORMULA_START.test(safeText(text))).toBe(false);
  });

  it.each(Object.entries(DANGEROUS))("defuses the %s payload", (_k, payload) => {
    expect(safeText(payload)).toBe(`'${payload}`);
  });

  it("leaves ordinary text alone, including a dangerous character that is not first", () => {
    for (const t of ["Hello", "a=b", "Q1-Q2", "mail@example.com", "1+1", " =x", "", "'=already"])
      expect(safeText(t)).toBe(t);
  });

  it("removes control characters first, so one cannot hide a formula behind them", () => {
    expect(safeText("a\u0000b\u0008c")).toBe("abc");
    expect(safeText("\u0001=1+1")).toBe("'=1+1");
    expect(safeText("line one\nline two\tend")).toBe("line one\nline two\tend");
  });

  it("caps very long text", () => {
    const out = safeText("x".repeat(MAX_CELL_TEXT + 500));
    expect(out.length).toBeLessThanOrEqual(MAX_CELL_TEXT + 3);
    expect(out.endsWith("...")).toBe(true);
  });
});

describe("export file names", () => {
  const base = { kind: "excel", date: "2027-04-12", baselineVersion: 3, ext: "xlsx" };

  it("follows <project name>_<export type>_<YYYY-MM-DD>_baseline-v<N>.<ext>", () => {
    expect(exportFileName({ ...base, projectName: "Annual Conference 2027" })).toBe(
      "Annual-Conference-2027_excel_2027-04-12_baseline-v3.xlsx"
    );
  });

  it("removes unsafe characters and cannot be steered out of a folder or into a header", () => {
    expect(exportFileName({ ...base, projectName: 'Q4 "Launch" / Plan: <v2>?' })).toBe(
      "Q4-Launch-Plan-v2_excel_2027-04-12_baseline-v3.xlsx"
    );
    const traversal = exportFileName({ ...base, projectName: "../../etc/passwd" });
    expect(traversal).not.toMatch(/[./\\]{2}/);
    expect(traversal.startsWith("etcpasswd_")).toBe(true);
    const header = exportFileName({ ...base, projectName: "a\r\nSet-Cookie: x=1" });
    expect(header).not.toMatch(/[\r\n:=]/);
    expect(exportFileName({ ...base, projectName: "=cmd|calc" })).not.toMatch(/[=|]/);
  });

  it("keeps letters of any language, and falls back for a name with nothing usable", () => {
    expect(exportFileName({ ...base, projectName: "مشروع المؤتمر" })).toContain("مشروع-المؤتمر_");
    expect(exportFileName({ ...base, projectName: "???" })).toMatch(/^project_excel_/);
  });

  it("caps the name's length", () => {
    const name = cleanFileNamePart("x".repeat(300));
    expect(name.length).toBeLessThanOrEqual(60);
  });

  it("says no-baseline before the first baseline, and refuses a malformed date or extension", () => {
    expect(baselineTag(null)).toBe("no-baseline");
    expect(baselineTag(0)).toBe("no-baseline");
    expect(exportFileName({ ...base, projectName: "P", baselineVersion: null })).toBe(
      "P_excel_2027-04-12_no-baseline.xlsx"
    );
    expect(exportFileName({ ...base, projectName: "P", date: "12/04/2027" })).toContain(
      "0000-00-00"
    );
    expect(exportFileName({ ...base, projectName: "P", ext: "x/../sx" })).toMatch(/\.xsx$/);
  });

  it("builds a Content-Disposition with an ASCII fallback and the exact name", () => {
    const h = contentDisposition("مشروع_excel_2027-04-12_baseline-v1.xlsx");
    expect(h).toMatch(/^attachment; filename="[\x20-\x7E]+"; filename\*=UTF-8''/);
    expect(h).toContain(encodeURIComponent("مشروع"));
    expect(contentDisposition('a"b.xlsx')).not.toMatch(/filename="[^"]*"[^;]*"/);
  });
});
