import { LABELS_AR } from "@/lib/exports/labels-ar";

/**
 * The language of an export file. English is what every export has always been and is the default: with "en" the labeller
 * returns its input unchanged, so no English file can differ from what it was. "ar" translates the fixed words of the
 * files (headings, column names, sheet names, Yes/No, status words) through `labels-ar.ts`, and the writers mirror their
 * layout (right to left) and use an Arabic font where the format needs one.
 *
 * NOT translated in an Arabic file: text written by people or by a model (activity names, risks, notes), and the
 * sentences built from figures in `src/lib/progress` (the preparation count, the contingency, the RAG reasons). Those
 * stay in English; see docs/PROGRESS.md section 1ai.
 */
export const EXPORT_LANGS = ["en", "ar"] as const;
export type ExportLang = (typeof EXPORT_LANGS)[number];

export const isExportLang = (v: unknown): v is ExportLang =>
  typeof v === "string" && (EXPORT_LANGS as readonly string[]).includes(v);

export const exportDirOf = (lang: ExportLang): "ltr" | "rtl" => (lang === "ar" ? "rtl" : "ltr");

/** A labeller: `L("Task")`, or with values `L("{n} days", { n: 3 })`. A word with no Arabic entry stays as it is. */
export type L = (text: string, vars?: Record<string, string | number>) => string;

const fill = (text: string, vars?: Record<string, string | number>) =>
  vars ? text.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : text;

export function labeller(lang: ExportLang): L {
  return lang === "ar"
    ? (text, vars) => fill(LABELS_AR[text] ?? text, vars)
    : (text, vars) => fill(text, vars);
}
