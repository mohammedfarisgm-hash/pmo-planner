import ExcelJS from "exceljs";
import { parse } from "csv-parse/sync";
import { parsePdf } from "./pdf-text";
import { parsePptx } from "./pptx-text";

/** Every piece of text a person would read in an export file, one string per cell, line, paragraph or text item. */
export async function workbookTexts(body: Buffer | Uint8Array): Promise<string[]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(body as unknown as ExcelJS.Buffer);
  const out: string[] = [];
  for (const ws of wb.worksheets) {
    out.push(ws.name);
    ws.eachRow((r) =>
      r.eachCell((c) => {
        const v = c.value;
        if (typeof v === "string") out.push(v);
        else if (v && typeof v === "object" && "richText" in v)
          out.push((v.richText as { text: string }[]).map((x) => x.text).join(""));
        else if (v && typeof v === "object" && "text" in v) out.push(String(v.text));
      })
    );
  }
  return out;
}

export function csvTexts(body: Buffer | string): string[] {
  const rows = parse(typeof body === "string" ? body : body.toString("utf8"), {
    bom: true,
  }) as string[][];
  return rows.flat();
}

export async function pptxTexts(body: Buffer | Uint8Array): Promise<string[]> {
  const p = await parsePptx(body);
  return [...p.slides, ...p.notes].flatMap((t) => t.split("\n"));
}

/** The PDF's text items (pdf.js), NFKC-normalised: Arabic Presentation Forms come back as plain letters. */
export async function pdfTexts(body: Buffer | Uint8Array): Promise<string[]> {
  const p = await parsePdf(body);
  return p.pages.map((t) => t.normalize("NFKC"));
}

import type { ExportModel } from "@/lib/exports/model";
import { UNITS_AR } from "@/lib/exports/labels-ar";

/**
 * The text of an export model that a person (or a built-in plan or template) WROTE: it stays as written in an Arabic export.
 * Everything else a file says is the application's own wording and must be Arabic. `extra` adds written text that is not in the
 * model (the names of activities that only a rejected or withdrawn change request mentions).
 */
export function authoredTexts(m: ExportModel, extra: readonly string[] = []): string[] {
  const out: string[] = [...extra];
  const add = (...v: (string | null | undefined)[]) => v.forEach((x) => x && out.push(x));
  const me = m.meta;
  add(
    me.projectName,
    me.organizationName,
    me.projectManager,
    me.description,
    me.constraints,
    me.deliverables,
    me.pmPosition
  );
  for (const a of m.activities)
    add(
      a.name,
      a.workstreamName,
      a.description,
      a.deliverable,
      a.ownerRole,
      a.assignee,
      a.approver
    );
  for (const w of m.workstreams) add(w.name, w.description);
  for (const s of m.stakeholders)
    add(s.name, s.roleTitle, s.concerns, s.engagementStrategy, s.contactEmail);
  for (const r of m.raci.stakeholders) add(r.name);
  for (const r of m.risks)
    add(r.title, r.description, r.cause, r.mitigationActions, r.ownerRole, r.trigger, r.workstream);
  for (const c of m.comms)
    add(c.audience, c.stakeholder, c.informationNeeded, c.format, c.channel, c.ownerRole);
  for (const c of m.changes)
    add(
      c.title,
      c.reason,
      c.raisedBy,
      c.decidedBy,
      c.decisionComment,
      c.selfApprovalReason,
      c.acknowledgementReason
    );
  return out;
}

/** Latin words left in `text` once the written text, digits and standard notations are taken out: the English the app wrote. */
export function leftoverEnglish(text: string, authored: readonly string[]): string[] {
  let t = text;
  for (const a of [...new Set(authored)].sort((x, y) => y.length - x.length))
    if (a.length >= 2) t = t.split(a).join(" ");
  // notations that are the same in every language
  const KEEP = new Set([
    "RACI",
    "WBS",
    "RAG",
    "SPI",
    "PMBOK",
    "USD",
    "EUR",
    "SAR",
    "AED",
    "FS",
    "SS",
    "FF",
    "SF",
    "PERT",
    "PDF",
    "XML",
    "AM",
    "PM",
    "Excel",
  ]);
  return (t.match(/[A-Za-z][A-Za-z'’-]+/g) ?? []).filter((w) => !KEEP.has(w));
}

/**
 * The figures of a sentence, in order, with Arabic's counted words read back as numbers: "يوم عمل واحد" is 1 and
 * "يوما عمل" is 2 (Arabic writes one and two as words, `UNITS_AR`). "Event Day 1" is a name, not a figure. Used to check
 * that an Arabic sentence states the same figures and dates as the English one.
 */
export function arabicFigures(text: string): string {
  const t = countsAsDigits(text.replace(/Event Day 1/g, ""));
  return (t.match(/\d+(?:[-.:]\d+)*/g) ?? []).join(" ");
}

/** The text with Arabic's counted words for one and two written as the digits 1 and 2. */
export function countsAsDigits(text: string): string {
  let t = text;
  const forms = Object.values(UNITS_AR).flatMap((f) => [
    [f.one, "1"],
    [f.two, "2"],
  ]);
  // longest first, so a shape that contains another is read whole
  for (const [words, digit] of forms.sort((x, y) => y[0].length - x[0].length))
    t = t.split(words).join(` ${digit} `);
  return t;
}
