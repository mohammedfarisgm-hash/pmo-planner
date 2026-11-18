import { beforeAll, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import * as fontkit from "fontkit";
import { LABELS_AR, MONTHS_AR } from "@/lib/exports/labels-ar";
import { buildPlanPdf } from "@/lib/exports/pdf/plan-document";
import { LRM, reshapeArabic, splitRuns } from "@/lib/exports/pdf/fonts";
import { sampleModel } from "../../helpers/export-model";
import {
  lineReadings,
  missingGlyphCount,
  parsePdf,
  type LineReading,
} from "../../helpers/pdf-text";

/** Every text the Arabic PDF asked the labeller for while it was built. */
const used = new Set<string>();
vi.mock("@/lib/exports/lang", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/exports/lang")>();
  return {
    ...real,
    labeller: (lang: "en" | "ar") => {
      const L = real.labeller(lang);
      if (lang !== "ar") return L;
      return Object.assign(
        (text: string, vars?: Record<string, string | number>) => {
          used.add(text);
          return L(text, vars);
        },
        { lang }
      ) as typeof L;
    },
  };
});

/**
 * The Arabic PDF read back the way a person's tools read it (pdf.js), not the way it was written. Two things went wrong in the
 * first version and neither showed in a test that only looked at the drawing code: the hamza-bearing letters (أ إ ئ ؤ) lost
 * their letter or turned into another one in the text layer and on the page, and a control character with no glyph stood before
 * every date. The PDF library shapes text itself; for text that is already in its final shapes, that must be switched off.
 */
const marks = /[ً-ٰٟـ]/g; // short vowels, tanween, shadda, dagger alef, tatweel
const bidi = /[‎‏‪-‮⁦-⁩]/g;
/** The Arabic words of a text: only their letters, NFKC-normalised (Presentation Forms back to the plain letters). */
const arabicWords = (text: string): string[] =>
  text
    .normalize("NFKC")
    .replace(bidi, "")
    .replace(marks, "")
    .split(/\s+/)
    .map((w) => w.replace(/[^ء-ي]/g, ""))
    .filter(Boolean);

let pages: string[] = [];
let bytes: Buffer;
let allText = "";
const model = sampleModel();
// a workstream with fifteen deliverables, so the Scope page says "and 3 more"
const crowded = model.workstreams[0].id;
model.activities.slice(0, 15).forEach((a, i) => {
  a.workstreamId = crowded;
  a.deliverable = `Deliverable ${i + 1}`;
});

beforeAll(async () => {
  used.clear();
  bytes = await buildPlanPdf(model, "ar");
  pages = (await parsePdf(bytes)).pages;
  allText = pages.join("\n");
}, 120_000);

describe("the Arabic PDF, read back with pdf.js", () => {
  it("every word of every Arabic text the document used is in its text layer, letter for letter", () => {
    const got = new Set(arabicWords(allText));
    const missing: string[] = [];
    let checked = 0;
    // asked for while the document is built, shown only when the value is missing
    const maybeNotShown = new Set(["Not set"]);
    for (const key of used) {
      if (maybeNotShown.has(key)) continue;
      const ar = LABELS_AR[key];
      if (!ar) continue;
      for (const w of arabicWords(ar.replace(/\{\w+\}/g, " "))) {
        checked++;
        if (!got.has(w)) missing.push(`${w}   <= ${ar}`);
      }
    }
    expect(checked).toBeGreaterThan(150);
    expect([...new Set(missing)]).toEqual([]);
  });

  it("the letters that went wrong are right: أ إ آ ؤ ئ ء ة ى and the first letter of a word", () => {
    const got = new Set(arabicWords(allText));
    for (const w of [
      "أبكر", // Earliest start: the alef with hamza was gone (بكر)
      "إبقاء", // Keep ... informed
      "أسبوعيا", // Weekly (tanween is a mark)
      "أيام", // days
      "طوارئ", // contingency: the hamza on yeh was an alef maqsura
      "المستوى", // Level: the alef maqsura was a yeh with hamza
      "اعتمده", // approved it: the final heh was a teh marbuta
      "أصحاب", // stakeholders: lost its first letter and changed its last
    ])
      if (arabicWords(allText).includes(w)) expect(got.has(w), w).toBe(true);
    // at least these appear in the document
    for (const w of ["أبكر", "طوارئ", "أيام"])
      expect(got.has(w), `the document says ${w}`).toBe(true);
  });

  it("has no character without a glyph: no control character, no replacement character, no (cid:...)", () => {
    for (const [i, page] of pages.entries()) {
      const bad = page.match(/[\u0000-\u0008\u000b\u000c\u000e-\u001f�]|\(cid:\d+\)/g);
      expect(bad, `page ${i + 1}`).toBeNull();
    }
  });

  it("draws no glyph its font does not have (the stray mark before every date was one)", async () => {
    expect(await missingGlyphCount(bytes)).toBe(0);
  });

  it("every date is whole and in its own order (2027-03-07, never 07-03-2027), with nothing in front of it", () => {
    const dates = allText.match(/\d{4}-\d{2}-\d{2}/g) ?? [];
    expect(dates.length).toBeGreaterThan(20);
    expect(allText).toContain("2027-03-07");
    expect(allText).not.toMatch(/\d{2}-\d{2}-\d{4}/);
  });

  it("'and N more' on the Scope page keeps its number", () => {
    const norm = allText.normalize("NFKC");
    const at = norm.indexOf("أخرى");
    expect(at, "the Scope page says 'and N more'").toBeGreaterThan(-1);
    const near = norm.slice(Math.max(0, at - 14), at + 14);
    expect(near, near).toMatch(/\b3\b/);
  });
});

/**
 * The text layer is in DISPLAY order (pieces from the left edge to the right edge, one per font), so a line that mixes
 * Arabic and Latin is not in reading order as it comes: "و3 أخرى" comes out as "أخرى 3 و", and a reader that turns every
 * such line round loses "4.5 Registration closes" in front of "(معلم)". Nothing is missing from the file. These tests read
 * each line the way it was written (`lineReadings`) and ask for the exact sentence.
 */
describe("mixed lines of the Arabic PDF, read in the order they were written", () => {
  let lines: LineReading[] = [];
  beforeAll(async () => {
    lines = await lineReadings(bytes);
  });

  it("the Scope page says exactly 'و3 أخرى' (and 3 more): the word, the number and the conjunction", () => {
    const expected = LABELS_AR["and {n} more"].replace("{n}", "3");
    expect(expected).toBe("و3 أخرى");
    const found = lines.filter((l) => l.rtl === expected);
    expect(found.length, "one line reads و3 أخرى").toBe(1);
    // the three pieces are there separately as well: nothing was dropped on the way to the text layer
    const page = pages[found[0].page - 1].normalize("NFKC");
    for (const piece of ["و", "3", "أخرى"]) expect(page).toContain(piece);
  });

  it("every activity's WBS number and name is on the WBS page as one line, with its Arabic tag after it", () => {
    const wbsTitle = LABELS_AR["Work breakdown structure"];
    const wbsPages = new Set(lines.filter((l) => l.rtl === wbsTitle).map((l) => l.page));
    expect(wbsPages.size).toBeGreaterThan(0);
    const onWbs = lines.filter((l) => wbsPages.has(l.page) || wbsPages.has(l.page - 1));
    const tag = { milestone: LABELS_AR[" (milestone)"], gate: LABELS_AR[" (approval gate)"] };
    const missing: string[] = [];
    let milestones = 0;
    for (const a of model.activities) {
      const base = `${a.code} ${a.name}`;
      const expected =
        a.kind === "milestone" ? base + tag.milestone : a.kind === "gate" ? base + tag.gate : base;
      if (a.kind === "milestone" || a.kind === "gate") milestones++;
      if (!onWbs.some((l) => l.ltr === expected)) missing.push(expected);
    }
    expect(model.activities.length).toBeGreaterThan(30);
    expect(
      milestones,
      "the plan has milestones and gates, whose lines mix the two scripts"
    ).toBeGreaterThan(3);
    expect(missing).toEqual([]);
  });

  it("an English line reads the same both ways, and an Arabic heading too", () => {
    const plain = lines.find(
      (l) => l.ltr === `${model.activities[0].code} ${model.activities[0].name}`
    )!;
    expect(plain.rtl).toBe(plain.ltr);
    const heading = lines.find((l) => l.rtl === LABELS_AR["Work breakdown structure"])!;
    expect(heading.ltr).toBe(heading.rtl);
  });
});

describe("the fonts have a glyph for everything the document can send them", () => {
  const regular = fontkit.create(readFileSync("assets/fonts/noto-sans-arabic/arabic-400.woff"));
  const bold = fontkit.create(readFileSync("assets/fonts/noto-sans-arabic/arabic-700.woff"));
  // what Helvetica (WinAnsi) can draw
  const winAnsi = (cp: number) =>
    (cp >= 0x20 && cp <= 0x7e) ||
    (cp >= 0xa0 && cp <= 0xff) ||
    [0x2013, 0x2014, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2026, 0x20ac].includes(cp);

  const strings = [
    ...Object.values(LABELS_AR).map((v) => v.replace(/\{\w+\}/g, "1")),
    ...MONTHS_AR,
  ];

  it("Arabic letters, marks and the left-to-right mark are in both Noto files; everything else is in Helvetica", () => {
    const noGlyph: string[] = [];
    for (const text of strings)
      for (const run of splitRuns(text)) {
        const out = run.arabic ? reshapeArabic(run.text) + LRM : run.text;
        for (const ch of out) {
          const cp = ch.codePointAt(0)!;
          const ok = run.arabic
            ? regular.hasGlyphForCodePoint(cp) && bold.hasGlyphForCodePoint(cp)
            : winAnsi(cp);
          if (!ok) noGlyph.push(`U+${cp.toString(16)} in ${text}`);
        }
      }
    expect([...new Set(noGlyph)]).toEqual([]);
  });

  it("the left-to-right mark is never in a Latin run (Helvetica has no glyph for it)", () => {
    for (const text of strings)
      for (const run of splitRuns(text)) if (!run.arabic) expect(run.text).not.toContain(LRM);
  });
});

describe("reshaping keeps what it must", () => {
  it("joins letters, keeps the marks after their letter and joins across them", () => {
    // beh + fatha + kaf: the mark does not break the connection: initial beh, mark, final kaf
    expect(reshapeArabic("بَك")).toBe(String.fromCodePoint(0xfe91, 0x064e, 0xfeda));
    // lam + alef is one ligature glyph
    expect(reshapeArabic("لا")).toBe(String.fromCodePoint(0xfefb));
    // hamza-bearing letters keep their own presentation forms
    expect(reshapeArabic("أ")).toBe(String.fromCodePoint(0xfe83));
    expect(reshapeArabic("إ")).toBe(String.fromCodePoint(0xfe87));
    // non-Arabic text passes through
    expect(reshapeArabic("12 ab")).toBe("12 ab");
  });
});
