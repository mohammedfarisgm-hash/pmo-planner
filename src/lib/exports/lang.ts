import { LABELS_AR, UNITS_AR } from "@/lib/exports/labels-ar";

/**
 * The language of an export file. English is what every export has always been and is the default: with "en" the labeller
 * returns its input unchanged, so no English file can differ from what it was. "ar" translates the fixed words of the
 * files (headings, column names, sheet names, Yes/No, status words) through `labels-ar.ts`, and the writers mirror their
 * layout (right to left) and use an Arabic font where the format needs one.
 *
 * Every SENTENCE the application writes itself (the preparation count, the contingency, the RAG reasons, the decisions, the
 * summary and next steps of the deck, the lines of a change request) is built through the same labeller from a template with
 * named values (`L("... {n} ...", { n })`), so an Arabic file has them in Arabic with the same figures and dates.
 *
 * NOT translated in an Arabic file: text typed by people or taken from the built-in plans and templates (activity names,
 * risks, notes, stakeholder and role names), exactly as it was written.
 */
export const EXPORT_LANGS = ["en", "ar"] as const;
export type ExportLang = (typeof EXPORT_LANGS)[number];

export const isExportLang = (v: unknown): v is ExportLang =>
  typeof v === "string" && (EXPORT_LANGS as readonly string[]).includes(v);

export const exportDirOf = (lang: ExportLang): "ltr" | "rtl" => (lang === "ar" ? "rtl" : "ltr");

/** A labeller: `L("Task")`, or with values `L("{n} days", { n: 3 })`. A word with no Arabic entry stays as it is. */
export interface L {
  (text: string, vars?: Record<string, string | number>): string;
  /** The language this labeller writes. */
  readonly lang: ExportLang;
}

const fill = (text: string, vars?: Record<string, string | number>) =>
  vars ? text.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : text;

function make(
  lang: ExportLang,
  f: (text: string, vars?: Record<string, string | number>) => string
): L {
  return Object.assign(f, { lang }) as L;
}

const EN: L = make("en", (text, vars) => fill(text, vars));
const AR: L = make("ar", (text, vars) => fill(LABELS_AR[text] ?? text, vars));

export function labeller(lang: ExportLang): L {
  return lang === "ar" ? AR : EN;
}

/** The English labeller: what every sentence function uses when no language is given. */
export const ENGLISH: L = EN;

/**
 * "3 working days", "1 activity": a count with its noun. English adds an "s" to the noun (or uses `many`); Arabic has four
 * shapes (one, two, three to ten, eleven and more) written out in `UNITS_AR`.
 */
export function countOf(L: L, n: number, noun: string, many = `${noun}s`): string {
  if (L.lang === "ar") {
    const forms = UNITS_AR[noun];
    if (forms) {
      const shape =
        n === 1 ? forms.one : n === 2 ? forms.two : n >= 3 && n <= 10 ? forms.few : forms.many;
      return fill(shape, { n });
    }
  }
  return `${n} ${n === 1 ? noun : many}`;
}

/** A list separator: ", " in English, the Arabic comma in Arabic. */
export const comma = (L: L) => (L.lang === "ar" ? "، " : ", ");
export const semicolon = (L: L) => (L.lang === "ar" ? "؛ " : "; ");
