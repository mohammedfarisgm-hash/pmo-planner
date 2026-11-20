import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { en } from "zod/locales";
import { LABELS_AR } from "@/lib/exports/labels-ar";
import { labeller } from "@/lib/exports/lang";
import {
  AI_SENTENCES,
  PROVIDER_FAILURES,
  REPAIR_SENTENCES,
  REPAIR_SHAPES,
  REPAIR_TEMPLATES,
} from "@/lib/screen-sentences";
import { isKnownScreenText, screenNotes, screenText } from "@/lib/screen-text";
import { failureSentence, ProviderError, type ProviderErrorKind } from "@/lib/ai/errors";
import {
  VALIDATION_FORMATS,
  VALIDATION_SUBJECTS,
  VALIDATION_TEMPLATES,
  VALIDATION_TYPES,
  isValidationDefault,
  validationText,
} from "@/lib/validation-text";

/**
 * The last English the application itself wrote on an Arabic screen: the notes a rule writes after a generation, a
 * clean-up or a change request; the validation library's default messages; and what the application says about an AI
 * provider. Like `action-sentences.test.ts`, these tests READ THE SOURCE: a new note, a note worded differently, a new
 * kind of message of the library or a new sentence of the AI layer fails here until the screens know it.
 */
const EN = labeller("en");
const AR = labeller("ar");
const ARABIC = /[؀-ۿ]/;
const latinWords = (text: string) => text.match(/[A-Za-z]{2,}/g) ?? [];
const slots = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
const read = (file: string) => fs.readFileSync(file, "utf8");

// ---------------------------------------------------------------------------------------------------------------------
// Repair notes
// ---------------------------------------------------------------------------------------------------------------------

/** The files whose rules write notes for a person (what was dropped, repaired, filled in). */
const NOTE_FILES = [
  "src/lib/plan/from-ai.ts",
  "src/lib/plan/reduce.ts",
  "src/lib/plan/cleanup.ts",
  "src/lib/raci/from-ai.ts",
  "src/lib/raci/model.ts",
  "src/lib/risks/from-ai.ts",
  "src/lib/comms/from-ai.ts",
  "src/lib/stakeholders/suggest.ts",
  "src/lib/templates/tailor.ts",
  "src/server/change-control.ts",
];

/** Skips a quoted string that starts at `i`; returns the index after its closing quote. */
function skipString(src: string, i: number): number {
  const quote = src[i];
  let j = i + 1;
  while (j < src.length && src[j] !== quote) j += src[j] === "\\" ? 2 : 1;
  return j + 1;
}

/**
 * Reads a template literal that starts at `i` (a backtick), nested ones included. Every `${...}` becomes `{}`, so the
 * result is the sentence with its gaps: "Ignored {} row{} for activities that do not exist."
 */
function readTemplate(src: string, i: number): { shape: string; end: number } {
  let j = i + 1;
  let shape = "";
  while (j < src.length) {
    const c = src[j];
    if (c === "\\") {
      shape += src[j + 1];
      j += 2;
    } else if (c === "`") return { shape, end: j + 1 };
    else if (c === "$" && src[j + 1] === "{") {
      let depth = 1;
      let k = j + 2;
      while (k < src.length && depth > 0) {
        const d = src[k];
        if (d === "`") k = readTemplate(src, k).end;
        else if (d === '"' || d === "'") k = skipString(src, k);
        else {
          if (d === "{") depth++;
          else if (d === "}") depth--;
          k++;
        }
      }
      shape += "{}";
      j = k;
    } else {
      shape += c;
      j++;
    }
  }
  throw new Error("a template literal does not end");
}

/** Every sentence pushed into a list of notes, or handed to the tailoring rules' `ignore`, with the file it is in. */
function notesInSource(): Map<string, string> {
  const out = new Map<string, string>();
  const call = /(?:\b(?:notes|repairs|merged)\.push|\breport\.repairs\.push|\bignore)\(\s*/g;
  for (const file of NOTE_FILES) {
    const src = read(file);
    for (const m of src.matchAll(call)) {
      const at = m.index + m[0].length;
      if (src[at] === "`") out.set(readTemplate(src, at).shape.replace(/\s+/g, " "), file);
      else if (src[at] === '"')
        out.set(JSON.parse(src.slice(at, skipString(src, at))) as string, file);
      // anything else is a variable or a spread (the notes of another rule, which is read where it is written)
    }
  }
  return out;
}

/**
 * A real sentence, or several, for every note that has names or figures in it. The key is the note as the source writes
 * it, with `{}` where an expression stands.
 */
const SAMPLES: Record<string, string[]> = {
  // plan/from-ai.ts
  'Dropped a dependency of "{}" on an unknown activity ({}).': [
    'Dropped a dependency of "Book venue" on an unknown activity (a99).',
  ],
  'Dropped a self-dependency on "{}".': ['Dropped a self-dependency on "Book venue".'],
  'Ignored a duplicate activity key "{}" ("{}").': [
    'Ignored a duplicate activity key "a3" ("Book venue").',
  ],
  '"{}" named an unknown parent ({}); moved to the top level.': [
    '"Book venue" named an unknown parent (a77); moved to the top level.',
  ],
  '"{}" had a parent in another workstream; moved to the top level.': [
    '"Book venue" had a parent in another workstream; moved to the top level.',
  ],
  'Broke a nesting loop at "{}".': ['Broke a nesting loop at "Book venue".'],
  'Removed a circular dependency: "{}" -> "{}".': [
    'Removed a circular dependency: "Book venue" -> "Sign contract".',
  ],
  'Removed a circular dependency involving "{}".': [
    'Removed a circular dependency involving "Book venue".',
  ],
  // plan/reduce.ts, plan/cleanup.ts
  '"{}" no longer lists "{}": it already waits for it through another activity.': [
    '"Sign contract" no longer lists "Book venue": it already waits for it through another activity.',
  ],
  '"{}" was a second copy of "{}" and was merged into it.': [
    '"Charter sign off" was a second copy of "Charter Sign-off" and was merged into it.',
  ],
  // raci/from-ai.ts, raci/model.ts
  "Ignored {} row{} for activities that do not exist.": [
    "Ignored 1 row for activities that do not exist.",
    "Ignored 4 rows for activities that do not exist.",
  ],
  "Ignored {} reference{} to stakeholders that do not exist.": [
    "Ignored 1 reference to stakeholders that do not exist.",
    "Ignored 12 references to stakeholders that do not exist.",
  ],
  "Ignored {} repeated row{} for the same activity.": [
    "Ignored 1 repeated row for the same activity.",
    "Ignored 2 repeated rows for the same activity.",
  ],
  "{}: the gate's approver is its Accountable person.": [
    "1.12 Go-Live Approval: the gate's approver is its Accountable person.",
  ],
  "{}: kept one Accountable person.": ["2.3 Book venue: kept one Accountable person."],
  "{}: added a Responsible person.": ["2.3 Book venue: added a Responsible person."],
  "{}: added an Accountable person.": ["2.3 Book venue: added an Accountable person."],
  "{}: made one of the Responsible people Accountable.": [
    "2.3 Book venue: made one of the Responsible people Accountable.",
  ],
  "{}: the Sponsor approves, the Project Manager prepares.": [
    "1.2 Charter Sign-off: the Sponsor approves, the Project Manager prepares.",
  ],
  "{}: the Sponsor is not responsible for day-to-day work; the Project Manager is.": [
    "2.3 Book venue: the Sponsor is not responsible for day-to-day work; the Project Manager is.",
  ],
  // risks/from-ai.ts
  "Ignored {} risk{} for workstreams that do not exist.": [
    "Ignored 1 risk for workstreams that do not exist.",
    "Ignored 3 risks for workstreams that do not exist.",
  ],
  "Left out {} risk{} whose title was already in the register.": [
    "Left out 1 risk whose title was already in the register.",
    "Left out 5 risks whose title was already in the register.",
  ],
  "Kept the {} highest-scoring risks in {} workstream{}.": [
    "Kept the 6 highest-scoring risks in 1 workstream.",
    "Kept the 6 highest-scoring risks in 2 workstreams.",
  ],
  "Added {} standard risk{} so every workstream has at least {}.": [
    "Added 1 standard risk so every workstream has at least 2.",
    "Added 4 standard risks so every workstream has at least 2.",
  ],
  // comms/from-ai.ts
  "{} item{} to a stakeholder that does not exist and {} kept as a group.": [
    "1 item referred to a stakeholder that does not exist and was kept as a group.",
    "3 items referred to a stakeholder that does not exist and were kept as a group.",
  ],
  "Added a standard item for {} stakeholder{} the answer left out.": [
    "Added a standard item for 1 stakeholder the answer left out.",
    "Added a standard item for 2 stakeholders the answer left out.",
  ],
  // stakeholders/suggest.ts
  'Dropped a duplicate suggestion for "{}".': [
    'Dropped a duplicate suggestion for "Venue Manager".',
  ],
  "{} suggested quadrant{} recalculated from power and interest using your organization's threshold.":
    [
      "1 suggested quadrant was recalculated from power and interest using your organization's threshold.",
      "3 suggested quadrants were recalculated from power and interest using your organization's threshold.",
    ],
  // templates/tailor.ts
  'Rename ignored: no activity "{}".': ['Rename ignored: no activity "a9".'],
  '"{}" is a standard or event item and keeps its name.': [
    '"Charter Sign-off" is a standard or event item and keeps its name.',
  ],
  'Duration ignored: no activity "{}".': ['Duration ignored: no activity "a9".'],
  '"{}" has a fixed length and keeps it.': ['"Execute Day 1" has a fixed length and keeps it.'],
  'Removal ignored: no activity "{}".': ['Removal ignored: no activity "a9".'],
  '"{}" cannot be removed.': ['"Charter Sign-off" cannot be removed.'],
  '"{}" has sub-activities and cannot be removed.': [
    '"Venue" has sub-activities and cannot be removed.',
  ],
  '"{}" is the last activity of its workstream and stays.': [
    '"Book venue" is the last activity of its workstream and stays.',
  ],
  'Addition "{}" ignored: its key must be new.': [
    'Addition "Rehearsal" ignored: its key must be new.',
  ],
  'Addition "{}" ignored: no workstream "{}".': [
    'Addition "Rehearsal" ignored: no workstream "w9".',
  ],
  'Addition "{}" ignored: it contains an e-mail address.': [
    'Addition "Rehearsal" ignored: it contains an e-mail address.',
  ],
  // server/change-control.ts
  "{}: approver set to {} (the suggested approver).": [
    "1.12 Go-Live Approval: approver set to Project Sponsor (the suggested approver).",
  ],
  "{}: Responsible {}, Accountable {} (filled in from the default RACI).": [
    "2.9 Extra rehearsal: Responsible Venue Manager, Accountable Project Manager (filled in from the default RACI).",
    "2.9 Extra rehearsal: Responsible nobody, Accountable Project Sponsor, Venue Manager (filled in from the default RACI).",
  ],
};
// Names that the samples put in the gaps: they stay as they are in an Arabic sentence.
const SAMPLE_NAMES =
  /Book venue|Sign contract|Charter sign off|Charter Sign-off|Go-Live Approval|Venue Manager|Project Sponsor|Project Manager|Execute Day|Extra rehearsal|Rehearsal|Venue|RACI|\ba\d+\b|\bw\d+\b/g;

/** "Ignored {} row{} for ..." as a pattern a real sentence must fit. */
const fits = (shape: string, sentence: string) =>
  new RegExp(
    `^${shape
      .split("{}")
      .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join(".*")}$`
  ).test(sentence);

describe("repair notes: every note a rule writes is known to the screens", () => {
  const found = notesInSource();

  it("the scan finds the notes (it would pass emptily if the files moved)", () => {
    expect(found.size).toBeGreaterThanOrEqual(44);
    for (const file of NOTE_FILES)
      expect([...found.values()].includes(file), `no note found in ${file}`).toBe(true);
  });

  it("a note with nothing to fill in is a fixed sentence the screens know", () => {
    const fixed = [...found.keys()].filter((shape) => !shape.includes("{}"));
    expect(fixed.sort()).toEqual([...REPAIR_SENTENCES].filter((s) => found.has(s)).sort());
    for (const s of fixed) expect(isKnownScreenText(s), s).toBe(true);
    // "No changes were needed." is written inside an expression, not pushed on its own: it is in the file all the same
    expect(read("src/lib/templates/tailor.ts")).toContain('["No changes were needed."]');
    for (const s of REPAIR_SENTENCES)
      expect(found.has(s) || s === "No changes were needed.", s).toBe(true);
  });

  it("a note with names or figures has a real sentence here, and every one is known", () => {
    const shaped = [...found].filter(([shape]) => shape.includes("{}"));
    const missing = shaped
      .filter(([shape]) => !(shape in SAMPLES))
      .map(([shape, file]) => `${shape}  (${file})`);
    expect(missing).toEqual([]);
    // the list above names notes that exist (one that was reworded must be updated, not left behind)
    for (const shape of Object.keys(SAMPLES)) expect(found.has(shape), shape).toBe(true);
    for (const [shape, sentences] of Object.entries(SAMPLES))
      for (const sentence of sentences) {
        expect(fits(shape, sentence), `${sentence}  <=  ${shape}`).toBe(true);
        expect(isKnownScreenText(sentence), sentence).toBe(true);
      }
  });

  it("the summary of a tailoring is written as the source writes it", () => {
    const tailor = read("src/lib/templates/tailor.ts");
    for (const piece of [
      "`${counts.renamed} renamed`",
      "`${counts.retimed} re-timed`",
      "`${counts.removed} removed`",
      "`${counts.added} added`",
      '`Changes: ${summary.join(", ")}.`',
    ])
      expect(tailor, piece).toContain(piece);
    expect(screenText("Changes: 2 renamed, 1 re-timed, 3 removed, 1 added.", AR)).toBe(
      "التغييرات: أُعيدت تسمية 2، عُدّلت مدة 1، حُذف 3، أُضيف 1."
    );
    expect(screenText("Changes: 1 added.", AR)).toBe("التغييرات: أُضيف 1.");
    expect(isKnownScreenText("Changes: 2 renamed, 1 removed.")).toBe(true);
    // not a summary of ours: left alone
    expect(screenText("Changes: everything.", AR)).toBe("Changes: everything.");
  });

  it("in Arabic a note keeps its names and figures and has no English word left", () => {
    const sentences = [...REPAIR_SENTENCES, ...Object.values(SAMPLES).flat()];
    for (const sentence of sentences) {
      const said = screenText(sentence, AR);
      expect(said, sentence).not.toBe(sentence);
      expect(said, sentence).toMatch(ARABIC);
      for (const quoted of sentence.match(/"[^"]+"/g) ?? [])
        expect(said, sentence).toContain(quoted);
      for (const figure of sentence.match(/\d+(?:\.\d+)*/g) ?? [])
        expect(said, sentence).toContain(figure);
      expect(latinWords(said.replace(SAMPLE_NAMES, "")), `${sentence}\n${said}`).toEqual([]);
      // English is never touched
      expect(screenText(sentence, EN)).toBe(sentence);
    }
    expect(
      screenText(
        "2.9 Extra rehearsal: Responsible nobody, Accountable Project Sponsor (filled in from the default RACI).",
        AR
      )
    ).toBe(
      "2.9 Extra rehearsal: المسؤول عن التنفيذ لا أحد، والمُساءَل Project Sponsor (مُلئت من مصفوفة RACI الافتراضية)."
    );
  });

  it("every shape and piece has Arabic with the same gaps", () => {
    const all = [...REPAIR_SENTENCES, ...REPAIR_SHAPES, ...Object.values(REPAIR_TEMPLATES)];
    expect(new Set(all).size, "a note is listed twice").toBe(all.length);
    for (const s of all) {
      expect(LABELS_AR[s], s).toBeDefined();
      expect(LABELS_AR[s], s).toMatch(ARABIC);
      expect(slots(LABELS_AR[s]), s).toEqual(slots(s));
    }
  });

  it("the model's own words in the notes of a tailoring are left as it wrote them", () => {
    const notes = ["I shortened the venue work for a smaller event.", "Changes: 1 re-timed."];
    expect(screenNotes(notes, AR)).toEqual([notes[0], "التغييرات: عُدّلت مدة 1."]);
    expect(screenNotes(notes, EN)).toEqual(notes);
  });
});

describe("repair notes: every place that draws them says them in the reader's language", () => {
  const walk = (dir: string): string[] =>
    fs
      .readdirSync(dir, { withFileTypes: true })
      .flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
  const screens = [...walk("src/components"), ...walk("src/app")]
    .filter((f) => /\.tsx$/.test(f))
    .map((f) => ({ file: f.replace(/\\/g, "/"), text: read(f) }));

  it("no screen draws a list of notes as it arrived", () => {
    // `x.repairs.map(`, `applied.notes.map(`, `cleanup.merged.map(`, `repairs.slice(0, 20).map(` ...
    const raw =
      /(?<!screenNotes\()\b[\w.]*\b(?:repairs|notes|merged)\b(?:\.slice\([^)]*\))?\.map\(/g;
    const hits = screens.flatMap((s) => [...s.text.matchAll(raw)].map((m) => `${s.file}: ${m[0]}`));
    expect(hits).toEqual([]);
  });

  it("the four places that draw notes use screenNotes", () => {
    const uses = (file: string) =>
      (screens.find((s) => s.file === file)?.text.match(/screenNotes\(/g) ?? []).length;
    expect(uses("src/components/wizard/generation-ui.tsx")).toBe(1);
    expect(uses("src/components/wizard/template-applied.tsx")).toBe(1);
    expect(uses("src/components/change/impact-view.tsx")).toBe(1);
    // the clean-up of duplicate standard items: what would be merged, and what was
    expect(uses("src/components/wizard/wbs-editor.tsx")).toBe(2);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The validation library's default messages
// ---------------------------------------------------------------------------------------------------------------------

type Issue = Parameters<ReturnType<typeof en>["localeError"]>[0];
const say = en().localeError as (issue: Issue) => string;
const issue = (fields: Record<string, unknown>) =>
  say({ input: "", ...fields } as unknown as Issue);

/** One made-up issue, or several, for every `case` of the library's English locale. */
const CASES: Record<string, string[]> = {
  invalid_type: [
    issue({ code: "invalid_type", expected: "string", input: undefined }),
    issue({ code: "invalid_type", expected: "number", input: null }),
    issue({ code: "invalid_type", expected: "number", input: "seven" }),
    issue({ code: "invalid_type", expected: "boolean", input: 1 }),
    issue({ code: "invalid_type", expected: "array", input: {} }),
    issue({ code: "invalid_type", expected: "string", input: [] }),
    issue({ code: "invalid_type", expected: "date", input: "soon" }),
    issue({ code: "invalid_type", expected: "number", input: Number.NaN }),
  ],
  invalid_value: [
    issue({ code: "invalid_value", values: ["FS"] }),
    issue({ code: "invalid_value", values: ["MOST_LIKELY", "PERT"] }),
    issue({ code: "invalid_value", values: [1, 2, 3] }),
  ],
  too_big: [
    issue({ code: "too_big", origin: "string", maximum: 200, inclusive: true }),
    issue({ code: "too_big", origin: "string", maximum: 200, inclusive: false }),
    issue({ code: "too_big", origin: "string", maximum: 8, inclusive: true, exact: true }),
    issue({ code: "too_big", origin: "array", maximum: 100, inclusive: true }),
    issue({ code: "too_big", origin: "set", maximum: 3, inclusive: true }),
    issue({ code: "too_big", origin: "map", maximum: 3, inclusive: true }),
    issue({ code: "too_big", origin: "file", maximum: 1000000, inclusive: true }),
    issue({ code: "too_big", origin: "number", maximum: 50, inclusive: true }),
    issue({ code: "too_big", origin: "number", maximum: 0.5, inclusive: false }),
    issue({ code: "too_big", origin: "int", maximum: 60, inclusive: true }),
    issue({ code: "too_big", origin: undefined, maximum: 5, inclusive: true }),
  ],
  too_small: [
    issue({ code: "too_small", origin: "string", minimum: 1, inclusive: true }),
    issue({ code: "too_small", origin: "string", minimum: 10, inclusive: false }),
    issue({ code: "too_small", origin: "string", minimum: 8, inclusive: true, exact: true }),
    issue({ code: "too_small", origin: "array", minimum: 1, inclusive: true }),
    issue({ code: "too_small", origin: "number", minimum: 0, inclusive: true }),
    issue({ code: "too_small", origin: "number", minimum: -2.5, inclusive: false }),
    issue({ code: "too_small", origin: "int", minimum: 1, inclusive: true }),
  ],
  invalid_format: [
    issue({ code: "invalid_format", format: "starts_with", prefix: "new-" }),
    issue({ code: "invalid_format", format: "ends_with", suffix: ".json" }),
    issue({ code: "invalid_format", format: "includes", includes: "@" }),
    issue({ code: "invalid_format", format: "regex", pattern: "/^[a-z0-9]+$/" }),
    issue({ code: "invalid_format", format: "email" }),
    issue({ code: "invalid_format", format: "url" }),
    issue({ code: "invalid_format", format: "date" }),
    issue({ code: "invalid_format", format: "datetime" }),
    issue({ code: "invalid_format", format: "uuid" }),
    issue({ code: "invalid_format", format: "template_literal" }),
  ],
  not_multiple_of: [issue({ code: "not_multiple_of", divisor: 0.5 })],
  unrecognized_keys: [
    issue({ code: "unrecognized_keys", keys: ["ownerId"] }),
    issue({ code: "unrecognized_keys", keys: ["ownerId", "organizationId"] }),
  ],
  invalid_key: [issue({ code: "invalid_key", origin: "record" })],
  invalid_union: [
    issue({ code: "invalid_union" }),
    issue({ code: "invalid_union", inclusive: false }),
    issue({ code: "invalid_union", options: ["ADD_ACTIVITY", "REMOVE_ACTIVITY"] }),
  ],
  invalid_element: [issue({ code: "invalid_element", origin: "map" })],
  // the library's fallback for a kind of issue it has no words for (a refinement with no message)
  custom: [issue({ code: "custom" })],
};
// What stays in Latin letters inside the Arabic of such a message: the value, the pattern or the name the library gave.
const KEPT =
  /"[^"]*"|'[^']*'|\/\^.*\$\/|\bUUID\b|\bJSON\b|MOST_LIKELY|PERT|ADD_ACTIVITY|REMOVE_ACTIVITY|ownerId|organizationId/g;

describe("the validation library's default messages are said again in Arabic", () => {
  const all = Object.values(CASES).flat();

  it("the cases above are the cases of the installed library's English locale", () => {
    const locale = read("node_modules/zod/v4/locales/en.js");
    const cases = [...locale.matchAll(/case "(\w+)":/g)].map((m) => m[1]).sort();
    expect(cases.length).toBeGreaterThanOrEqual(10);
    expect(
      Object.keys(CASES)
        .filter((c) => c !== "custom")
        .sort()
    ).toEqual(cases);
    // every name of a text format the locale has is one the last rule accepts
    const names = [...locale.matchAll(/^\s+\w+: "([^"]+)",$/gm)]
      .map((m) => m[1])
      .filter((n) => !["characters", "bytes", "items", "entries", "to have", "NaN"].includes(n));
    expect(names.length).toBeGreaterThanOrEqual(30);
    for (const name of names) expect(isValidationDefault(`Invalid ${name}`), name).toBe(true);
  });

  it("every one of them is read back", () => {
    for (const message of all) {
      expect(isValidationDefault(message), message).toBe(true);
      expect(isKnownScreenText(message), message).toBe(true);
    }
  });

  it("the real library says the same sentences for the rules our forms use", () => {
    const first = (schema: z.ZodType, value: unknown) => {
      const r = schema.safeParse(value);
      if (r.success) throw new Error("the value was meant to be refused");
      return r.error.issues[0].message;
    };
    const real = [
      first(z.string().min(1), ""),
      first(z.string().max(5), "123456"),
      first(z.string().length(4), "12345"),
      first(z.string(), undefined),
      first(z.string(), 7),
      first(z.number().min(0), -1),
      first(z.number().max(50), 51),
      first(z.number().int(), 1.5),
      first(z.number().positive(), 0),
      first(z.number().multipleOf(0.5), 0.3),
      first(z.boolean(), "yes"),
      first(z.enum(["MOST_LIKELY", "PERT"]), "FAST"),
      first(z.literal("FS"), "SS"),
      first(z.array(z.string()).min(1), []),
      first(z.array(z.string()).max(2), ["a", "b", "c"]),
      first(z.email(), "nobody"),
      first(z.url(), "nowhere"),
      first(z.iso.date(), "tomorrow"),
      first(z.string().regex(/^[a-z]+$/), "A1"),
      first(z.string().startsWith("new-"), "old-1"),
      first(z.strictObject({ name: z.string() }), { name: "x", ownerId: "y" }),
      first(z.union([z.string(), z.number()]), true),
      first(z.record(z.string(), z.number()), { a: "b" }),
      first(
        z.string().refine(() => false),
        "x"
      ),
    ];
    for (const message of real) expect(isKnownScreenText(message), message).toBe(true);
    // (the made-up issues above cover what these do not reach)
    expect(new Set(real).size).toBeGreaterThanOrEqual(20);
  });

  it("in Arabic each keeps its figures and has no English word left; English is not touched", () => {
    for (const message of all) {
      const said = screenText(message, AR);
      expect(said, message).not.toBe(message);
      expect(said, message).toMatch(ARABIC);
      expect(latinWords(said.replace(KEPT, "")), `${message}\n${said}`).toEqual([]);
      expect(screenText(message, EN)).toBe(message);
    }
    expect(screenText("Too big: expected string to have <=200 characters", AR)).toBe(
      "عدد الأحرف يجب ألا يزيد على 200"
    );
    expect(screenText("Too small: expected string to have >=1 characters", AR)).toBe(
      "عدد الأحرف يجب ألا يقل عن 1"
    );
    expect(screenText("Too small: expected number to be >0", AR)).toBe(
      "المقدار يجب أن يكون أكثر من 0"
    );
    expect(screenText("Too big: expected array to have <=100 items", AR)).toBe(
      "عدد العناصر يجب ألا يزيد على 100"
    );
    expect(screenText("Invalid input: expected string, received undefined", AR)).toBe(
      "هذا الحقل مطلوب"
    );
    expect(screenText("Invalid input: expected number, received string", AR)).toBe(
      "قيمة غير صالحة: المتوقع رقم، والمُدخل نص"
    );
    expect(screenText('Invalid option: expected one of "MOST_LIKELY"|"PERT"', AR)).toBe(
      'اختيار غير صالح: المتوقع أحد "MOST_LIKELY"|"PERT"'
    );
    expect(screenText("Invalid email address", AR)).toBe("غير صالح: المتوقع عنوان بريد إلكتروني");
    expect(screenText("Invalid UUID", AR)).toBe("غير صالح: المتوقع UUID");
  });

  it("a sentence of the application that begins the same way is not taken for one of the library's", () => {
    for (const ours of [
      "Invalid change",
      "Invalid timeline",
      "Invalid blackout",
      "Invalid settings",
      "Invalid stakeholder role",
      "Invalid template details",
      "Invalid note",
      "Invalid progress update",
      "Invalid RACI matrix",
      "Invalid title",
      "Invalid email or password",
    ]) {
      expect(isValidationDefault(ours), ours).toBe(false);
      expect(validationText(ours, AR), ours).toBeNull();
    }
  });

  it("inside the sentences that carry it: a full stop, a change's number, the path of a field, several at once", () => {
    const small = "Too small: expected string to have >=1 characters";
    const big = "Too big: expected string to have <=200 characters";
    const ar = { small: "عدد الأحرف يجب ألا يقل عن 1", big: "عدد الأحرف يجب ألا يزيد على 200" };
    // src/lib/change/governance.ts: `Change ${n}: ${issue}.`
    expect(screenText(`Change 2: ${small}.`, AR)).toBe(`التغيير 2: ${ar.small}.`);
    // src/lib/change/ops.ts: `${issue} (change ${n})`
    expect(screenText(`${big} (change 3)`, AR)).toBe(`${ar.big} (التغيير 3)`);
    expect(screenText("Add at least one change (change 1)", AR)).toMatch(/\(التغيير 1\)$/);
    // src/server/governance.ts, stakeholders.ts, wizard.ts: the path of the field, then the message
    expect(screenText(`risks.0.title: ${small}`, AR)).toBe(`risks.0.title: ${ar.small}`);
    expect(screenText(`risks.0.title: ${small}; risks.2.title: ${big}`, AR)).toBe(
      `risks.0.title: ${ar.small}; risks.2.title: ${ar.big}`
    );
    expect(screenText(`${small}; ${big}`, AR)).toBe(`${ar.small}; ${ar.big}`);
    // src/lib/templates/schema.ts: "Invalid template: <path>: <message>; ..."
    expect(screenText(`Invalid template: activities.0.name: ${big}; ${small}`, AR)).toBe(
      `قالب غير صالح: activities.0.name: ${ar.big}; ${ar.small}`
    );
    // a part that is not a sentence of ours leaves the whole line as it was
    expect(screenText(`risks.0.title: ${small}; something else`, AR)).toBe(
      `risks.0.title: ${small}; something else`
    );
    expect(isKnownScreenText(`risks.0.title: ${small}; risks.2.title: ${big}`)).toBe(true);
    expect(isKnownScreenText("risks.0.title: something else")).toBe(false);
    // the source really writes those shapes
    expect(read("src/lib/change/ops.ts")).toContain(
      '`${issue?.message ?? "Invalid change"}${where}`'
    );
    expect(read("src/lib/templates/schema.ts")).toContain('`${i.path.join(".")}: ${i.message}`');
    expect(read("src/server/governance.ts")).toContain(
      '`${i.path.join(".") || "risks"}: ${i.message}`'
    );
  });

  it("every sentence, subject, kind of value and format has Arabic", () => {
    const words = [
      ...Object.values(VALIDATION_TEMPLATES),
      ...Object.values(VALIDATION_SUBJECTS),
      ...Object.values(VALIDATION_TYPES),
      ...Object.values(VALIDATION_FORMATS),
    ];
    for (const w of new Set(words)) {
      expect(LABELS_AR[w], w).toBeDefined();
      expect(LABELS_AR[w], w).toMatch(ARABIC);
      expect(slots(LABELS_AR[w]), w).toEqual(slots(w));
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// What the application writes about an AI provider
// ---------------------------------------------------------------------------------------------------------------------

describe("what the application says about an AI provider is said in Arabic", () => {
  const aiFiles = [
    ...fs.readdirSync("src/lib/ai/providers").map((f) => `src/lib/ai/providers/${f}`),
    "src/lib/ai/config.ts",
    "src/lib/ai/orchestrator.ts",
    "src/server/ai-admin.ts",
  ];
  // Thrown for a programming error (a provider id that does not exist): no screen can make it happen.
  const NOT_SHOWN = ["Unknown provider: ${}", "Not an OpenAI-compatible provider: ${}"];

  it("every sentence the AI layer throws or answers with is known", () => {
    const unknown: string[] = [];
    let seen = 0;
    for (const file of aiFiles) {
      const src = read(file);
      const fixed = [
        ...src.matchAll(/throw new (?:Error|AIConfigError)\(\s*"((?:[^"\\]|\\.)*)"/g),
        ...src.matchAll(/\berror: "((?:[^"\\]|\\.)*)"/g),
      ].map((m) => JSON.parse(`"${m[1]}"`) as string);
      for (const sentence of fixed) {
        seen++;
        if (!isKnownScreenText(sentence)) unknown.push(`${sentence}  (${file})`);
      }
      for (const m of src.matchAll(/throw new Error\(`((?:[^`\\]|\\.)*)`\)/g)) {
        seen++;
        const shape = m[1].replace(/\$\{[^}]*\}/g, "${}");
        if (NOT_SHOWN.includes(shape)) continue;
        if (!isKnownScreenText(m[1].replace(/\$\{[^}]*\}/g, "OPENAI")))
          unknown.push(`${m[1]}  (${file})`);
      }
    }
    expect(unknown).toEqual([]);
    expect(seen).toBeGreaterThanOrEqual(8);
    for (const s of AI_SENTENCES) {
      expect(isKnownScreenText(s), s).toBe(true);
      expect(LABELS_AR[s], s).toMatch(ARABIC);
      expect(screenText(s, EN)).toBe(s);
    }
  });

  it("the notices of a generation that fell back to the built-in plan are known", () => {
    const orchestrator = read("src/lib/ai/orchestrator.ts");
    for (const notice of [
      "Configure an AI provider (Admin > AI Providers) to get AI-generated plans. Showing the built-in template instead.",
      "The AI provider could not produce a valid result. Showing the built-in template instead; you can retry or edit it.",
    ]) {
      expect(orchestrator).toContain(notice);
      expect(screenText(notice, AR)).toMatch(ARABIC);
      expect(screenText(notice, AR)).not.toBe(notice);
    }
  });

  it("a failed connection test: the sentence is ours, what the provider said stays as it was received", () => {
    const kinds = read("src/lib/ai/errors.ts").match(/export type ProviderErrorKind =([^;]+);/)![1];
    const named = [...kinds.matchAll(/"(\w+)"/g)].map((m) => m[1]).sort();
    expect(named).toEqual(Object.keys(PROVIDER_FAILURES).sort());
    // every adapter words a failure the same way, and never with a code word in front (slice B2)
    const adapters = ["anthropic", "bedrock", "gemini", "openai-compatible"];
    for (const a of adapters) {
      expect(read(`src/lib/ai/providers/${a}.ts`), a).toContain("error: failureSentence(err)");
      expect(read(`src/lib/ai/providers/${a}.ts`), a).not.toContain("${err.kind}: ");
    }
    const body =
      '401 {"error":{"message":"Incorrect API key provided: sk-a...wxyz","type":"invalid_request_error"}}';
    for (const kind of named) {
      const sentence = failureSentence(
        new ProviderError("OPENAI", kind as ProviderErrorKind, body)
      );
      expect(sentence.endsWith(`The provider said: ${body}`), kind).toBe(true);
      expect(sentence, kind).not.toMatch(new RegExp(`^${kind}:`));
      const said = screenText(sentence, AR);
      expect(said, kind).toMatch(ARABIC);
      expect(said.endsWith(`: ${body}`), kind).toBe(true);
      // nothing of ours is left in English in front of the provider's words
      // ("API" and "URL" stay in Latin letters, as in the Arabic of the AI settings page)
      expect(
        latinWords(said.slice(0, -body.length)).filter((w) => w !== "API" && w !== "URL"),
        kind
      ).toEqual([]);
      expect(screenText(sentence, EN)).toBe(sentence);
      expect(LABELS_AR[PROVIDER_FAILURES[kind as keyof typeof PROVIDER_FAILURES]]).toMatch(ARABIC);
    }
    // a body of several lines is kept whole, and so is one with the characters a replacement would read as patterns
    for (const details of ["line one\nline two", "cost $& and $1 (not a pattern)"])
      expect(screenText(failureSentence(new ProviderError("OLLAMA", "server", details)), AR)).toBe(
        `تعطّلت خدمة المزوّد نفسها. أعد المحاولة لاحقاً. قال المزوّد: ${details}`
      );
    // a provider's words on their own (the list of models that could not be loaded) are not ours to say again
    expect(screenText(body, AR)).toBe(body);
  });

  it("who a usage row belongs to, when it is not a person of the organization", () => {
    const admin = read("src/server/ai-admin.ts");
    expect(admin).toContain('(k === "system" ? "System" : "Unknown user")');
    expect(screenText("System", AR)).toBe("النظام");
    expect(screenText("Unknown user", AR)).toBe("مستخدم غير معروف");
    expect(read("src/app/(app)/admin/ai/usage/page.tsx")).toContain(
      "label: await forReader(r.label)"
    );
  });
});
