import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { LABELS_AR } from "@/lib/exports/labels-ar";
import { labeller } from "@/lib/exports/lang";
import {
  ACTION_SENTENCES,
  ACTION_SHAPES,
  ACTION_TEMPLATES,
  FOLLOW_UPS,
  LEAD_INS,
} from "@/lib/screen-sentences";
import { isKnownScreenText, screenLine, screenText } from "@/lib/screen-text";
import { SAVED_TEMPLATE_REMINDER, SAVE_TEMPLATE_WARNING } from "@/lib/templates/view";

/**
 * Slice 7f: what a server action answers with, "saved" messages and the progress lines of a generation are said in the
 * reader's language. These tests read the SOURCE for what is thrown, flashed and streamed: a new sentence, or one worded
 * differently, fails here until `screen-sentences.ts` and `labels-ar.ts` know it.
 */
const EN = labeller("en");
const AR = labeller("ar");
const ARABIC = /[؀-ۿ]/;
// What stays in Latin letters inside an Arabic sentence: names of standards, file types, formats.
const KEPT_LATIN =
  /PMBOK|RACI|PNG|JPEG|WebP|JSON|PMO Planner|YYYY-MM-DD|new-|\bAPI\b|\{\w+\}|Alpha One|Beta Two/g;
const latinLeft = (text: string) => text.replace(KEPT_LATIN, "").match(/[A-Za-z]{2,}/g) ?? [];
const slots = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

const walk = (dir: string): string[] =>
  fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const SOURCES = [...walk("src/server"), ...walk("src/app"), ...walk("src/lib")]
  .filter((f) => /\.tsx?$/.test(f))
  .map((f) => ({ file: f.replace(/\\/g, "/"), text: fs.readFileSync(f, "utf8") }));
const isAction = (s: { file: string; text: string }) =>
  /^"use server";/.test(s.text) || s.file.endsWith("api/wizard/generate/route.ts");

// Error classes whose message never reaches a person as it is: programming errors, the export API, what is sent back to
// a model (AIValidationError) and what a provider said (ProviderError: its words are kept as received, see
// generated-sentences.test.ts). RateLimitError takes a scope, not a sentence: its own sentence has a test of its own below.
// A configuration refusal (AIConfigError) IS shown, and is read here like any other thrown sentence.
const NOT_SHOWN_CLASS =
  /^(Error|TypeError|RangeError|TenantAccessError|AIValidationError|ProviderError|ExportError|RateLimitError|LoginLockedSignin)$/;

/** Thrown with a fixed sentence, by a class a server action or a screen passes on. */
function thrownFixed(): Map<string, string> {
  const out = new Map<string, string>();
  for (const s of SOURCES)
    for (const m of s.text.matchAll(/throw new (\w+)\(\s*"((?:[^"\\]|\\.)*)"/g))
      if (!NOT_SHOWN_CLASS.test(m[1])) out.set(m[2], `${m[1]} in ${s.file}`);
  return out;
}

/** Thrown with a sentence that has names or figures in it (a template literal), one line of text. */
function thrownTemplates(): Map<string, string> {
  const out = new Map<string, string>();
  for (const s of SOURCES)
    for (const m of s.text.matchAll(/throw new (\w+)\(\s*`((?:[^`\\]|\\.)*)`/g))
      if (!NOT_SHOWN_CLASS.test(m[1]))
        out.set(m[2].replace(/\s+/g, " ").trim(), `${m[1]} in ${s.file}`);
  return out;
}

/** The fixed sentences a server action, the generation route or a service's progress line says itself. */
function saidByActions(): Map<string, string> {
  const out = new Map<string, string>();
  const add = (text: string, where: string) => out.set(text, where);
  for (const s of SOURCES) {
    // progress lines of a generation, wherever they are written
    for (const m of s.text.matchAll(/onProgress\?\.\(\s*"((?:[^"\\]|\\.)*)"/g)) add(m[1], s.file);
    if (!isAction(s)) continue;
    for (const line of s.text.split("\n")) {
      if (
        /^\s*(import|\/\/|\*|\/\*)/.test(line) ||
        /console\.|revalidatePath|redirect\(`/.test(line)
      )
        continue;
      // a sentence: starts with a capital, has a space, ends with a letter or a full stop
      for (const m of line.matchAll(/"([A-Z][^"]* [^"]*[a-z.])"/g)) add(m[1], s.file);
    }
  }
  return out;
}

/** Messages a form's field must satisfy (the schemas of the services) and other sentences returned as they are. */
function validationMessages(): Map<string, string> {
  const out = new Map<string, string>();
  const schema =
    /\.(?:min|max|regex|refine|email|length)\((?:[^()]|\([^()]*\))*?,\s*"((?:[^"\\]|\\.)*)"\s*\)|message:\s*"([A-Z](?:[^"\\]|\\.)*)"/g;
  for (const s of SOURCES) {
    // The AI layer's and the exports' own objects are not form messages; what the readiness check says has its own
    // wording functions and tests (`blockerText`, `warningText`).
    if (/^src\/lib\/(ai|exports|baseline)\//.test(s.file)) continue;
    for (const m of s.text.matchAll(schema)) {
      const text = m[1] ?? m[2];
      if (/ /.test(text)) out.set(text, s.file);
    }
  }
  for (const file of ["src/lib/org/settings.ts", "src/lib/baseline/readiness.ts"]) {
    const text = fs.readFileSync(file, "utf8");
    for (const m of text.matchAll(/return "([A-Z][^"]* [^"]*)";/g)) out.set(m[1], file);
  }
  return out;
}

// Sentences the scan finds that a person is never shown.
const NOT_SHOWN: Record<string, string> = {
  "Bad request":
    "the body of an HTTP 400 answer; the screen shows its own words for a failed request",
};

describe("server-written sentences: every one has Arabic", () => {
  const all = [
    ...ACTION_SENTENCES,
    ...ACTION_SHAPES,
    ...LEAD_INS,
    ...FOLLOW_UPS,
    ...Object.values(ACTION_TEMPLATES),
  ];

  it("has an Arabic text with the same things to fill in", () => {
    expect(new Set(all).size, "a sentence is listed twice").toBe(all.length);
    for (const s of all) {
      const ar = LABELS_AR[s];
      expect(ar, s).toBeDefined();
      expect(ar, s).toMatch(ARABIC);
      expect(slots(ar), s).toEqual(slots(s));
      expect(latinLeft(ar), s).toEqual([]);
    }
  });

  it("a fixed sentence is unchanged in English and Arabic in Arabic", () => {
    for (const s of ACTION_SENTENCES) {
      expect(screenText(s, EN)).toBe(s);
      expect(screenText(s, AR)).toBe(LABELS_AR[s]);
      expect(isKnownScreenText(s), s).toBe(true);
    }
  });

  it("a sentence with names or figures keeps them, in an Arabic sentence", () => {
    for (const shape of ACTION_SHAPES) {
      // two different values so that a shape that swaps them is seen
      const names = [...new Set(slots(shape))];
      const values = Object.fromEntries(
        names.map((n, i) => [n, i === 0 ? "Alpha One" : i === 1 ? "Beta Two" : "37"])
      );
      const sentence = EN(shape, values);
      expect(isKnownScreenText(sentence), sentence).toBe(true);
      expect(screenText(sentence, EN)).toBe(sentence);
      const said = screenText(sentence, AR);
      expect(said, sentence).toBe(AR(shape, values));
      expect(said, sentence).toMatch(ARABIC);
      for (const v of Object.values(values)) expect(said, sentence).toContain(v);
      expect(latinLeft(said), sentence).toEqual([]);
    }
  });
});

describe("server-written sentences: what the source really writes is known", () => {
  it("every fixed sentence that is thrown", () => {
    const unknown = [...thrownFixed()]
      .filter(([text]) => !isKnownScreenText(text) && !(text in NOT_SHOWN))
      .map(([text, where]) => `${text}  (${where})`);
    expect(unknown).toEqual([]);
    expect(thrownFixed().size).toBeGreaterThan(90);
  });

  it("every sentence a server action, the generation route or a progress line says itself", () => {
    const said = saidByActions();
    const unknown = [...said]
      .filter(([text]) => !isKnownScreenText(text) && !(text in NOT_SHOWN))
      .map(([text, where]) => `${text}  (${where})`);
    expect(unknown).toEqual([]);
    for (const expected of [
      "Something went wrong. Please try again.",
      "Template renamed.",
      "Saving the plan...",
      "Reviewing your intake...",
      "Provider order saved.",
    ])
      expect(said.has(expected), expected).toBe(true);
  });

  it("every message a form's fields can be refused with", () => {
    const found = validationMessages();
    const unknown = [...found]
      .filter(([text]) => !isKnownScreenText(text) && !(text in NOT_SHOWN))
      .map(([text, where]) => `${text}  (${where})`);
    expect(unknown).toEqual([]);
    expect(found.size).toBeGreaterThan(25);
    expect(found.has("Write a reason.")).toBe(true);
    expect(found.has("Give the project a name")).toBe(true);
  });

  // A thrown sentence with names or figures: the real sentence, for the ones a "7" in each gap does not make.
  const SAMPLES: Record<string, string[]> = {
    "${e.message} The plan changed since this request was raised: refresh it, or withdraw it and raise a new one.":
      [
        "Change 1: that workstream does not exist. The plan changed since this request was raised: refresh it, or withdraw it and raise a new one.",
      ],
    "${e.message} The request can no longer be applied as written: withdraw it and raise a new one.":
      [
        "Change 2: 1.3 Book venue is not an approval gate. The request can no longer be applied as written: withdraw it and raise a new one.",
      ],
    '${issue?.message ?? "Invalid change"}${where}': ["Invalid change", "Add at least one change"],
    "A change request needs a reason. ${err}": [
      "A change request needs a reason. Write a reason.",
      "A change request needs a reason. Write a reason of at least 10 characters.",
    ],
    "A re-baseline needs a reason. ${err}": [
      "A re-baseline needs a reason. Keep the reason under 2000 characters.",
    ],
    "Say why the request is rejected. ${err}": ["Say why the request is rejected. Write a reason."],
    "The plan misses the requested finish date. ${err}": [
      "The plan misses the requested finish date. Write a reason of at least 10 characters.",
    ],
    "You raised this request. Write why you are approving it yourself. ${err}": [
      "You raised this request. Write why you are approving it yourself. Write a reason.",
    ],
    "Change ${n}: ${e.message}": [
      "Change 3: Activity not found",
      "Change 3: Move the event once per request.",
    ],
    'Change ${n}: ${parsed.error.issues[0]?.message ?? "invalid stakeholder"}.': [
      "Change 2: invalid stakeholder.",
      "Change 2: Give the stakeholder a name.",
    ],
    'Change ${n}: that stakeholder does not exist${isNewId(ref) ? " (add it earlier in this request)" : " (any more)"}.':
      [
        "Change 4: that stakeholder does not exist (add it earlier in this request).",
        "Change 4: that stakeholder does not exist (any more).",
      ],
    'The baseline cannot be set yet: ${readiness.blockers.length} thing${readiness.blockers.length === 1 ? "" : "s"} to fix.':
      [
        "The baseline cannot be set yet: 1 thing to fix.",
        "The baseline cannot be set yet: 4 things to fix.",
      ],
    'The change cannot be approved yet: ${readiness.blockers.length} thing${readiness.blockers.length === 1 ? "" : "s"} to fix.':
      [
        "The change cannot be approved yet: 1 thing to fix.",
        "The change cannot be approved yet: 2 things to fix.",
      ],
    'Unsupported template version ${typeof v === "number" ? v : "(none)"}; this app reads version ${TEMPLATE_SCHEMA_VERSION}.':
      [
        "Unsupported template version 9; this app reads version 1.",
        "Unsupported template version (none); this app reads version 1.",
      ],
    'The plan would have errors: ${issues .filter((x) => x.severity === "error") .slice(0, 3) .map((x) => x.message) .join(" ")}':
      ["The plan would have errors: 1.2 Book venue: depends on itself"],
    "Circular dependency: ${planCycle.map((id) =>": ["Circular dependency: A -> B -> A"],
    "These activities cannot be ordered because of a circular or self-referencing link through a group: ${stuck .slice(0, 6) .map((id) =>":
      [
        "These activities cannot be ordered because of a circular or self-referencing link through a group: A, B",
      ],
  };
  // Broken invariants of the scheduler's own input: plan validation refuses such a plan long before, with its own words.
  const INTERNAL = [
    "Day number ${n} is not a whole number",
    "Duplicate activity id ${a.id}",
    "Invalid duration ${raw}",
    "Weekend day ${String(d)} must be a whole number from 0 (Sunday) to 6 (Saturday)",
    "Working days to add (${n}) must be a whole number",
    "Working-day index ${i} is out of range",
  ];

  it("every thrown sentence with names or figures in it", () => {
    const templates = thrownTemplates();
    expect(templates.size).toBeGreaterThan(45);
    const unknown: string[] = [];
    for (const [template, where] of templates) {
      if (INTERNAL.includes(template)) continue;
      const samples = SAMPLES[template] ?? [template.replace(/\$\{[^}]*\}/g, "7")];
      for (const sample of samples)
        if (!isKnownScreenText(sample)) unknown.push(`${sample}  <=  ${template}  (${where})`);
    }
    expect(unknown).toEqual([]);
    // the lists above name real templates (one that was reworded must be updated, not left behind)
    for (const t of [...Object.keys(SAMPLES), ...INTERNAL]) expect(templates.has(t), t).toBe(true);
  });

  it("the progress lines with a provider's name in them", () => {
    const orchestrator = fs.readFileSync("src/lib/ai/orchestrator.ts", "utf8");
    expect(orchestrator).toContain("`Contacting ${t.target.providerId}...`");
    expect(orchestrator).toContain(
      "`${t.target.providerId} is busy, retrying in ${Math.ceil(waitMs / 1000)}s (${retry})...`"
    );
    expect(screenText("Contacting gemini...", AR)).toBe("جارٍ الاتصال بـ gemini...");
    expect(screenText("gemini is busy, retrying in 4s (2)...", AR)).toBe(
      "gemini مشغول، إعادة المحاولة بعد 4 ث (2)..."
    );
    const errors = fs.readFileSync("src/lib/ai/errors.ts", "utf8");
    expect(errors).toContain(
      "`AI rate limit reached for this ${scope}. Try again in ${retryAfterSec}s.`"
    );
    expect(errors).toContain('scope: "user" | "org"');
    for (const scope of ["user", "org"]) {
      const said = screenText(`AI rate limit reached for this ${scope}. Try again in 12s.`, AR);
      expect(said).toMatch(ARABIC);
      expect(said).toContain("12");
      expect(latinLeft(said)).toEqual([]);
    }
  });
});

describe("server-written sentences: sentences inside sentences", () => {
  it("what is wrong with one change of a request", () => {
    expect(screenText("Change 2: 1.3 Book venue is not an approval gate.", AR)).toBe(
      "التغيير 2: 1.3 Book venue ليس بوابة اعتماد."
    );
    expect(screenText("Change 2: Give the stakeholder a name.", AR)).toBe(
      "التغيير 2: اكتب اسماً لصاحب المصلحة."
    );
    expect(screenText("Change 5: there is no such link to remove.", AR)).toBe(
      "التغيير 5: لا يوجد رابط كهذا لحذفه."
    );
    // English is never touched
    expect(screenText("Change 2: Give the stakeholder a name.", EN)).toBe(
      "Change 2: Give the stakeholder a name."
    );
  });

  it("a sentence that leads in, and one that follows", () => {
    const said = screenText(
      "A change request needs a reason. Write a reason of at least 10 characters.",
      AR
    );
    expect(said).toBe(
      `${LABELS_AR["A change request needs a reason."]} ${AR("Write a reason of at least {n} characters.", { n: 10 })}`
    );
    const three = screenText(
      "Change 1: that workstream does not exist. The request can no longer be applied as written: withdraw it and raise a new one.",
      AR
    );
    expect(three).toBe(
      `التغيير 1: مسار العمل ذلك غير موجود. ${LABELS_AR["The request can no longer be applied as written: withdraw it and raise a new one."]}`
    );
    expect(latinLeft(three)).toEqual([]);
    expect(
      screenText(`Saved as a template. Find it under Templates. ${SAVED_TEMPLATE_REMINDER}`, AR)
    ).toBe(
      `${LABELS_AR["Saved as a template. Find it under Templates."]} ${LABELS_AR[SAVED_TEMPLATE_REMINDER]}`
    );
    // After the save the caution is about the template that now exists: "before you save" is only said in the form.
    expect(SAVED_TEMPLATE_REMINDER).not.toMatch(/before you save/);
    expect(SAVE_TEMPLATE_WARNING).toMatch(/before you save/);
    // the action really writes that sentence
    expect(fs.readFileSync("src/app/(app)/templates/actions.ts", "utf8")).toContain(
      "`Saved as a template. Find it under Templates. ${SAVED_TEMPLATE_REMINDER}`"
    );
  });

  it("a count follows Arabic grammar", () => {
    expect(screenText("The baseline cannot be set yet: 1 thing to fix.", AR)).toBe(
      "لا يمكن اعتماد خط الأساس بعد: يجب إصلاح أمر واحد."
    );
    expect(screenText("The baseline cannot be set yet: 2 things to fix.", AR)).toContain("أمرين");
    expect(screenText("The change cannot be approved yet: 3 things to fix.", AR)).toBe(
      "لا يمكن الموافقة على التغيير بعد: يجب إصلاح 3 أمور."
    );
    expect(screenText("The change cannot be approved yet: 12 things to fix.", AR)).toContain(
      "12 أمراً"
    );
  });

  it("a sentence it does not know stays as it is, and is reported as not known", () => {
    expect(screenText("The moon is made of cheese.", AR)).toBe("The moon is made of cheese.");
    expect(isKnownScreenText("The moon is made of cheese.")).toBe(false);
    // the known part is still said in Arabic; the guard tests above see the unknown part
    expect(screenText("Change 2: the moon is made of cheese.", AR)).toBe(
      "التغيير 2: the moon is made of cheese."
    );
    expect(isKnownScreenText("Change 2: the moon is made of cheese.")).toBe(false);
    expect(isKnownScreenText("A change request needs a reason. The moon is made of cheese.")).toBe(
      false
    );
  });

  it("a line of a generation's stream: its sentences are said again, the rest is passed on", () => {
    const progress = { type: "progress", message: "Saving the plan..." };
    expect(screenLine(progress, EN)).toBe(progress);
    expect(screenLine(progress, AR)).toEqual({ type: "progress", message: "جارٍ حفظ الخطة..." });
    const done = {
      type: "done",
      source: "template",
      notice:
        "Configure an AI provider (Admin > AI Providers) to get AI-generated plans. Showing the built-in template instead.",
      repairs: ["Saving the plan..."],
      added: 3,
      plan: { message: "Saving the plan..." },
    };
    const said = screenLine(done, AR);
    expect(said.notice).toMatch(ARABIC);
    // only the line's own sentences: nothing nested is touched
    expect(said.repairs).toEqual(["Saving the plan..."]);
    expect(said.plan).toEqual({ message: "Saving the plan..." });
    expect(said.added).toBe(3);
    expect(screenLine({ type: "done", notice: null }, AR)).toEqual({ type: "done", notice: null });
    expect(screenLine({ type: "error", error: "Activity not found" }, AR)).toEqual({
      type: "error",
      error: "النشاط غير موجود",
    });
  });
});

describe("server-written sentences: every way out of the server says them in the reader's language", () => {
  const actions = SOURCES.filter((s) => /^"use server";/.test(s.text));

  it("a server action that answers with a sentence passes it through the reader's language", () => {
    expect(actions.length).toBeGreaterThan(10);
    // a value given to `error` or `message` (not the type of a parameter)
    const answering = actions.filter((s) => /\b(?:error|message): (?!string\b)/.test(s.text));
    expect(
      answering.map((s) => path.basename(path.dirname(s.file)) + "/" + path.basename(s.file))
    ).toEqual(expect.arrayContaining(["projects/wizard-actions.ts", "ai/actions.ts"]));
    for (const s of answering) {
      // the untranslated helpers of before are gone
      expect(s.text, s.file).not.toMatch(/function (toError|fail)\(/);
      expect(s.text, s.file).toMatch(/\b(answerForReader|forReader)\(/);
      // an answer built on the spot is said in the reader's language too: only the plain helpers may build one bare
      const bare = /return \{ (?:ok: (?:true|false), )?(?:error|message): (?!await forReader\()/g;
      for (const m of s.text.matchAll(bare)) {
        const before = s.text.slice(0, m.index);
        const inside = before.lastIndexOf("function plain") > before.lastIndexOf("\n}\n");
        expect(inside, `${s.file}: an answer that is not said in the reader's language`).toBe(true);
      }
    }
    // what the plain helpers build is what the actions return, said again
    const helpers = actions.filter((s) => /function plain(Error|Failure)\(/.test(s.text));
    expect(helpers).toHaveLength(6);
    for (const s of helpers)
      expect(s.text, s.file).toMatch(
        /const (toError|fail) = (async )?\(e: unknown\) =>\s+(answerForReader|say)\(plain(Error|Failure)\(e\)\);/
      );
  });

  it("a page never shows a text carried in the address as it is", () => {
    const pages = SOURCES.filter(
      (s) => s.file.endsWith(".tsx") && /\bsp\.(saved|error)\b/.test(s.text)
    );
    expect(pages.length).toBeGreaterThanOrEqual(6);
    for (const s of pages) {
      expect(s.text, s.file).not.toMatch(/\{sp\.(saved|error)\}/);
      if (/\{[^{}]*sp\.error[^{}]*\}/.test(s.text.replace(/\{sp\.error && \(/g, "")))
        expect(s.text, s.file).toContain("{await forReader(sp.error)}");
    }
  });

  it("the generation route says every line of its stream in the reader's language", () => {
    const route = fs.readFileSync("src/app/api/wizard/generate/route.ts", "utf8");
    expect(route).toContain("const L = await readerLabeller();");
    expect(route).toContain("JSON.stringify(screenLine(obj, L))");
    // nothing is put on the stream except through `send`
    expect(route.match(/controller\.enqueue\(/g)).toHaveLength(1);
  });

  it("the work-breakdown editor says a refused edit in the reader's language", () => {
    const editor = fs.readFileSync("src/components/wizard/wbs-editor.tsx", "utf8");
    expect(editor).toContain("setOpError(screenText(e.message, L))");
  });
});
