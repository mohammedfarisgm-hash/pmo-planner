import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { parse } from "csv-parse/sync";
import { LABELS_AR } from "@/lib/exports/labels-ar";
import { labeller, isExportLang, exportDirOf } from "@/lib/exports/lang";
import { buildTable, buildTables, TABLE_IDS } from "@/lib/exports/tables";
import { tableToCsv, CSV_BOM } from "@/lib/exports/csv/csv";
import { buildWorkbook } from "@/lib/exports/excel/excel";
import { buildPlanPdf } from "@/lib/exports/pdf/plan-document";
import { reshapeArabic, splitRuns } from "@/lib/exports/pdf/fonts";
import { buildStatusDeck } from "@/lib/exports/pptx/status-deck";
import { applyDecisionPhrasing, statusFacts, templateStatusText } from "@/lib/exports/status-facts";
import { CATEGORY_LABELS, LEVEL_LABELS, STATUS_LABELS, STRATEGY_LABELS } from "@/lib/risks/model";
import { COMM_FREQUENCIES } from "@/lib/comms/model";
import { ATTITUDE_LABELS, QUADRANT_LABELS } from "@/lib/stakeholders/model";
import { PROJECT_STATUS_LABELS } from "@/lib/labels";
import { BLOCKER_SENTENCES } from "@/lib/exports/model";
import { FIXED_SENTENCES, PLAN_ISSUE_REASONS, TEMPLATES } from "@/lib/screen-text";
import {
  ACTION_SENTENCES,
  ACTION_SHAPES,
  ACTION_TEMPLATES,
  AI_SENTENCES,
  FOLLOW_UPS,
  LEAD_INS,
  PROVIDER_FAILURES,
  REPAIR_SENTENCES,
  REPAIR_SHAPES,
  REPAIR_TEMPLATES,
} from "@/lib/screen-sentences";
import {
  VALIDATION_FORMATS,
  VALIDATION_SUBJECTS,
  VALIDATION_TEMPLATES,
  VALIDATION_TYPES,
} from "@/lib/validation-text";
import { RAG_WORD } from "@/lib/exports/status-facts";
import { DECISION_KIND_WORD } from "@/lib/exports/pptx/status-deck";
import { FIELD_TEXT } from "@/lib/change/governance";
import { PREPARATION_COUNT_EXPLAINED } from "@/lib/progress/feasibility-text";
import { PROJECT_SCALE_LABELS, PROJECT_TYPES } from "@/lib/plan/project-types";
import { UNITS_AR } from "@/lib/exports/labels-ar";
import { countOf } from "@/lib/exports/lang";
import { sampleModel } from "../../helpers/export-model";
import { arabicFigures } from "../../helpers/export-text";
import { parsePdf } from "../../helpers/pdf-text";
import { parsePptx } from "../../helpers/pptx-text";

/**
 * Arabic exports (Phase 10, slice 8). English is the default and must come out exactly as it always did; Arabic changes the
 * fixed WORDS and the layout, never a number or a date.
 */
const model = sampleModel();
const ARABIC = /[؀-ۿ]/;
const root = (p: string) => readFileSync(p, "utf8");

describe("the Arabic dictionary and what the writers ask for", () => {
  const files = [
    "src/lib/exports/tables.ts",
    "src/lib/exports/csv/csv.ts",
    "src/lib/exports/excel/excel.ts",
    "src/lib/exports/pdf/plan-document.tsx",
    "src/lib/exports/pptx/status-deck.ts",
    "src/lib/progress/feasibility-text.ts",
    "src/lib/progress/buffer.ts",
    "src/lib/progress/metrics.ts",
    "src/lib/exports/status-facts.ts",
    "src/lib/exports/model.ts",
    "src/lib/exports/change-lines.ts",
    "src/lib/baseline/readiness-text.ts",
    "src/lib/progress/gantt-rows.ts",
  ];
  // Every plain string passed to the labeller: L("..."), also over several lines.
  const asked = new Set<string>();
  for (const f of files)
    for (const m of root(f).matchAll(/\bL\(\s*"((?:[^"\\]|\\.)*)"/g))
      asked.add(JSON.parse(`"${m[1]}"`) as string);
  // Words that reach the labeller through a variable: the PDF's table headers and fact keys, the deck's table headings.
  for (const f of [
    "src/lib/exports/pdf/plan-document.tsx",
    "src/lib/exports/pptx/status-deck.ts",
  ]) {
    const src = root(f);
    for (const m of src.matchAll(/header:\s*"((?:[^"\\]|\\.)*)"/g))
      asked.add(JSON.parse(`"${m[1]}"`) as string);
    for (const m of src.matchAll(/\bk="((?:[^"\\]|\\.)*)"/g))
      asked.add(JSON.parse(`"${m[1]}"`) as string);
    for (const m of src.matchAll(/\[((?:\s*"[^"]+",?)+)\s*\]\.map\(\(h\)/g))
      for (const w of m[1].matchAll(/"([^"]+)"/g)) asked.add(w[1]);
  }
  // Words that reach the labeller from a table of words in the code, or are built from a template.
  const fromTables = new Set<string>([
    "Level of effort",
    "Group",
    "Task",
    "Milestone",
    "Approval gate",
    "Not started",
    "In progress",
    "Blocked",
    "Done",
    "Pending",
    "Approved",
    "Rejected",
    "Withdrawn",
    ...Object.values(QUADRANT_LABELS).map((v) => v.toLowerCase()),
    ...Object.values(ATTITUDE_LABELS).map((v) => v.toLowerCase()),
    ...Object.values(CATEGORY_LABELS),
    ...Object.values(STRATEGY_LABELS),
    ...Object.values(STATUS_LABELS),
    ...Object.values(LEVEL_LABELS),
    ...COMM_FREQUENCIES,
    ...Object.values(PROJECT_STATUS_LABELS),
    "GREEN",
    "AMBER",
    "RED",
    "not started",
    "in progress",
    "blocked",
    "done",
    "Event start",
    "Event finish",
    "Go-live / deadline date start",
    "Go-live / deadline date finish",
    "Event",
    "Go-live / deadline date",
    "{n} working day later",
    "{n} working days later",
    "{n} working day earlier",
    "{n} working days earlier",
    "Green: on track",
    "Amber: at risk",
    "Red: off track",
    "manage closely",
    "keep satisfied",
    "keep informed",
    "monitor",
    // sentences the application builds from figures: the words and the ternaries the pattern above cannot see
    PREPARATION_COUNT_EXPLAINED,
    "critical path",
    "preparation path",
    'Change request #{n} "{title}" is waiting for a decision (finish {shift}).',
    "{count} later",
    "{count} earlier",
    ...Object.values(BLOCKER_SENTENCES),
    "The plan cannot be baselined yet.",
    'Critical risk "{title}" (score {score}) has no owner.',
    ...Object.values(RAG_WORD),
    "{count} later than the baseline finish",
    "{count} earlier than the baseline finish",
    "{count} is overdue.",
    "{count} are overdue.",
    "{count} later than baseline",
    "{count} earlier than baseline",
    ...Object.values(DECISION_KIND_WORD),
    "gate",
    "milestone",
    "activity",
    'Add {kind} "{name}" ({code})',
    'Remove "{name}" ({code})',
    'Add stakeholder "{name}"',
    'Edit stakeholder "{name}": {fields}',
    ...Object.values(FIELD_TEXT),
    'Remove stakeholder "{name}"',
    ...PROJECT_TYPES.map((t) => t.charAt(0) + t.slice(1).toLowerCase().replace(/_/g, " ")),
    ...Object.values(PROJECT_SCALE_LABELS),
    // sentences written by services and rules, said again on Arabic screens (src/lib/screen-text.ts)
    ...FIXED_SENTENCES,
    ...PLAN_ISSUE_REASONS,
    ...Object.values(TEMPLATES),
    // what a server action answers with, "saved" messages, generation progress (src/lib/screen-sentences.ts)
    ...ACTION_SENTENCES,
    ...ACTION_SHAPES,
    ...LEAD_INS,
    ...FOLLOW_UPS,
    ...Object.values(ACTION_TEMPLATES),
    // repair notes, what the application says about an AI provider, the validation library's default messages
    ...REPAIR_SENTENCES,
    ...REPAIR_SHAPES,
    ...Object.values(REPAIR_TEMPLATES),
    ...AI_SENTENCES,
    ...Object.values(PROVIDER_FAILURES),
    ...Object.values(VALIDATION_TEMPLATES),
    ...Object.values(VALIDATION_SUBJECTS),
    ...Object.values(VALIDATION_TYPES),
    ...Object.values(VALIDATION_FORMATS),
  ]);

  it("has an Arabic text for everything a writer asks for, and for every word of the code's own tables", () => {
    const missing = [...asked, ...fromTables].filter((k) => !(k in LABELS_AR));
    expect(missing).toEqual([]);
  });

  it("has nothing unused", () => {
    const known = new Set([...asked, ...fromTables]);
    const unused = Object.keys(LABELS_AR).filter((k) => !known.has(k));
    expect(unused).toEqual([]);
  });

  it("counts follow Arabic grammar: one and two are words, three to ten the plural, eleven and more the singular", () => {
    for (const [noun, f] of Object.entries(UNITS_AR)) {
      // one and two are written out (no digit); the other shapes carry the figure
      for (const shape of [f.one, f.two]) expect(shape, noun).not.toContain("{n}");
      for (const shape of [f.few, f.many]) expect(shape, noun).toContain("{n}");
      // no two shapes of one noun may be read as each other
      expect(new Set([f.one, f.two]).size, noun).toBe(2);
    }
    const ar = labeller("ar");
    const en = labeller("en");
    expect(countOf(en, 1, "working day")).toBe("1 working day");
    expect(countOf(en, 3, "working day")).toBe("3 working days");
    expect(countOf(en, 3, "activity", "activities")).toBe("3 activities");
    expect(countOf(ar, 1, "working day")).toBe("يوم عمل واحد");
    expect(countOf(ar, 2, "working day")).toBe("يوما عمل");
    expect(countOf(ar, 3, "working day")).toBe("3 أيام عمل");
    expect(countOf(ar, 10, "working day")).toBe("10 أيام عمل");
    expect(countOf(ar, 11, "working day")).toBe("11 يوم عمل");
    expect(countOf(ar, 0, "working day")).toBe("0 يوم عمل");
    expect(countOf(ar, 1, "link")).toBe("رابط واحد");
    expect(countOf(ar, 2, "link")).toBe("رابطان");
    expect(countOf(ar, 3, "link")).toBe("3 روابط");
    // read back as figures, the Arabic states what the English states
    expect(arabicFigures(countOf(ar, 1, "working day"))).toBe("1");
    expect(arabicFigures(countOf(ar, 2, "link"))).toBe("2");
    expect(arabicFigures(countOf(ar, 7, "activity"))).toBe("7");
  });

  it("keeps the {values} of every text the same in Arabic as in English", () => {
    const vars = (s: string) =>
      [...s.matchAll(/\{(\w+)\}/g)]
        .map((m) => m[1])
        .sort()
        .join(",");
    for (const [en, ar] of Object.entries(LABELS_AR)) expect(vars(ar), en).toBe(vars(en));
  });

  it("the labeller: English is the identity, Arabic translates, an unknown word stays, values are filled", () => {
    const en = labeller("en");
    const ar = labeller("ar");
    expect(en("Task")).toBe("Task");
    expect(ar("Task")).toBe(LABELS_AR.Task);
    expect(ar("A word nobody translated")).toBe("A word nobody translated");
    expect(en("{n} days", { n: 3 })).toBe("3 days");
    expect(ar("{n} days", { n: 3 })).toContain("3");
    expect(isExportLang("ar")).toBe(true);
    expect(isExportLang("fr")).toBe(false);
    expect(exportDirOf("ar")).toBe("rtl");
    expect(exportDirOf("en")).toBe("ltr");
  });
});

describe("the tables", () => {
  it("English is what it always was: the default and 'en' are the same tables", () => {
    expect(buildTables(model)).toEqual(buildTables(model, "en"));
  });

  it("Arabic changes words and never a number or a date", () => {
    const en = buildTables(model, "en");
    const ar = buildTables(model, "ar");
    expect(ar.map((t) => t.id)).toEqual(en.map((t) => t.id));
    for (const [i, te] of en.entries()) {
      const ta = ar[i];
      expect(ta.columns.map((c) => c.key)).toEqual(te.columns.map((c) => c.key));
      expect(ta.rows.length).toBe(te.rows.length);
      // Sheet name and every header are in Arabic (31 characters at most for a sheet name).
      expect(ta.sheet).toMatch(ARABIC);
      expect(ta.sheet.length).toBeLessThanOrEqual(31);
      for (const [ci, c] of te.columns.entries()) {
        if (c.key.startsWith("s") && te.id === "raci") continue; // a stakeholder's own name
        expect(ta.columns[ci].header, `${te.id}/${c.key}`).toMatch(ARABIC);
        if (c.kind === "number" || c.kind === "date" || c.kind === "bool")
          te.rows.forEach((r, ri) =>
            expect(ta.rows[ri][c.key], `${te.id}/${c.key}`).toEqual(r[c.key])
          );
      }
    }
  });
});

describe("CSV", () => {
  it("Arabic: a BOM, Arabic headers, Yes/No in Arabic, the same figures", () => {
    for (const id of TABLE_IDS) {
      const en = tableToCsv(buildTable(model, id));
      const ar = tableToCsv(buildTable(model, id, "ar"), "ar");
      expect(ar.startsWith(CSV_BOM)).toBe(true);
      const re = parse(en.slice(1), { columns: false }) as string[][];
      const ra = parse(ar.slice(1), { columns: false }) as string[][];
      expect(ra.length).toBe(re.length);
      expect(ra[0].some((h) => ARABIC.test(h))).toBe(true);
      // Every cell that is a number or a date is the same text in both.
      for (let r = 1; r < re.length; r++)
        for (let c = 0; c < re[r].length; c++)
          if (/^[\d.\-: ]+$/.test(re[r][c])) expect(ra[r][c], `${id} r${r} c${c}`).toBe(re[r][c]);
    }
    expect(tableToCsv(buildTable(model, "schedule"), "en")).toBe(
      tableToCsv(buildTable(model, "schedule"))
    );
  });
});

describe("Excel", () => {
  it("Arabic: sheets read right to left with Arabic names and an Arabic font; English is unchanged", async () => {
    const en = new ExcelJS.Workbook();
    await en.xlsx.load((await buildWorkbook(model)) as never);
    const ar = new ExcelJS.Workbook();
    await ar.xlsx.load((await buildWorkbook(model, "ar")) as never);
    expect(ar.worksheets.length).toBe(en.worksheets.length);
    for (const ws of ar.worksheets) {
      expect(ws.name).toMatch(ARABIC);
      expect(ws.views[0]?.rightToLeft).toBe(true);
    }
    for (const ws of en.worksheets) {
      expect(ws.name).not.toMatch(ARABIC);
      expect(ws.views[0]?.rightToLeft ?? false).toBe(false);
    }
    // A number and a date cell are the same in both languages.
    const sched = (wb: ExcelJS.Workbook, i: number) => wb.worksheets[i];
    const cell = (wb: ExcelJS.Workbook, r: number, c: number) =>
      sched(wb, 1).getRow(r).getCell(c).value;
    for (const [r, c] of [
      [2, 6],
      [2, 8],
      [3, 7],
    ])
      expect(String(cell(ar, r, c))).toBe(String(cell(en, r, c)));
    const about = ar.worksheets[0].getRow(1).getCell(1);
    expect(String(about.value)).toMatch(ARABIC);
    expect(about.font?.name).toBe("Arial");
  });
});

describe("PDF", () => {
  it("splits text into the runs the two font files can draw", () => {
    expect(splitRuns("abc")).toEqual([{ text: "abc", arabic: false }]);
    expect(splitRuns("مرحبا")).toEqual([{ text: "مرحبا", arabic: true }]);
    expect(splitRuns("مرحبا بالعالم")).toEqual([{ text: "مرحبا بالعالم", arabic: true }]);
    expect(splitRuns("المرحلة 2: Setup")).toEqual([
      { text: "المرحلة", arabic: true },
      { text: " 2: Setup", arabic: false },
    ]);
    expect(splitRuns("")).toEqual([]);
  });

  it("joins letters into their connected forms before the PDF library sees them", () => {
    expect(reshapeArabic("ب")).toBe("ﺏ"); // alone: isolated
    expect(reshapeArabic("خطة")).toBe("ﺧﻄﺔ"); // initial, medial, final
    expect(reshapeArabic("برتقالي")).toBe("ﺑﺮﺗﻘﺎﻟﻲ"); // ر and ا do not join the next letter
    expect(reshapeArabic("لا")).toBe("ﻻ"); // lam + alef is one ligature
    expect(reshapeArabic("ال")).toBe("ﺍﻝ"); // alef never joins forward
    expect(reshapeArabic("abc 2027-05-22")).toBe("abc 2027-05-22"); // not Arabic: untouched
    expect(reshapeArabic("")).toBe("");
  });

  it("Arabic: the same number of pages and the same figures, Arabic headings, the Arabic font embedded", async () => {
    const enBytes = await buildPlanPdf(model);
    const en = await parsePdf(enBytes);
    const bytes = await buildPlanPdf(model, "ar");
    const ar = await parsePdf(bytes);
    // Arabic letters are wider and wrap more: more pages, never fewer, never absurdly many.
    expect(ar.pages.length).toBeGreaterThanOrEqual(en.pages.length);
    expect(ar.pages.length).toBeLessThanOrEqual(en.pages.length * 3);
    expect(ar.text).toMatch(ARABIC);
    // The letters reached the file already joined (see reshapeArabic): presentation forms, not the plain letters.
    expect(ar.text).toMatch(/[ﹰ-﻿]/);
    expect(en.text).not.toMatch(/[ﹰ-﻿]/);
    // The dates are the model's, untouched.
    for (const d of [model.meta.baselineFinish!, model.meta.forecastFinish!, model.meta.exportDate])
      expect(ar.text).toContain(d);
    expect(Buffer.from(bytes).toString("latin1")).toMatch(/NotoSansArabic/);
    // English has no Arabic font in it.
    expect(Buffer.from(enBytes).toString("latin1")).not.toMatch(/NotoSansArabic/);
  });
});

describe("PowerPoint", () => {
  async function deck(lang?: "ar") {
    const facts = statusFacts(model);
    return buildStatusDeck({
      model,
      text: templateStatusText(facts),
      decisions: applyDecisionPhrasing(facts, []),
      source: "template",
      lang,
    });
  }

  it("Arabic: eight slides, Arabic titles, right to left; English has neither", async () => {
    const en = await parsePptx(await deck());
    const bytes = await deck("ar");
    const ar = await parsePptx(bytes);
    expect(ar.slides.length).toBe(en.slides.length);
    expect(ar.slides[1]).toContain("الملخص التنفيذي");
    expect(en.slides.join("\n")).not.toMatch(ARABIC);
    const zip = await JSZip.loadAsync(bytes);
    const xml = await zip.file("ppt/slides/slide2.xml")!.async("string");
    expect(xml).toMatch(/rtl="1"/);
    const enXml = await (
      await JSZip.loadAsync(await deck())
    )
      .file("ppt/slides/slide2.xml")!
      .async("string");
    expect(enXml).not.toMatch(/rtl="1"/);
    // The dates of the report are the model's.
    expect(ar.slides.join("\n")).toContain(model.meta.exportDate);
  });
});
