"use client";

import { useTranslations } from "next-intl";
import { useLabeller } from "@/i18n/labeller";
import { screenNotes } from "@/lib/screen-text";
import { Spinner } from "@/components/ui/spinner";

/** Live "what is the AI doing" line shown while a generation is running. */
export function GenerationProgress({
  progress,
  fallback,
}: {
  progress: string[];
  fallback: string;
}) {
  const current = progress.at(-1) ?? fallback;
  return (
    <div role="status" aria-live="polite" className="flex items-center gap-2 text-sm">
      <Spinner />
      <span>{current}</span>
    </div>
  );
}

/** Friendly notice when the built-in template (not the AI) produced the result. */
export function NoticeBanner({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p
      role="note"
      className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
    >
      {message}
    </p>
  );
}

/** What the rules repaired in a model's answer. The notes arrive in English and are said in the reader's language. */
export function RepairsNote({ repairs }: { repairs: string[] | undefined }) {
  const t = useTranslations("wizard.generation");
  const L = useLabeller();
  if (!repairs?.length) return null;
  return (
    <details className="rounded-md border p-3 text-sm">
      <summary className="cursor-pointer">{t("adjusted", { n: repairs.length })}</summary>
      <ul className="text-muted-foreground mt-2 list-disc space-y-1 ps-5">
        {screenNotes(repairs.slice(0, 20), L).map((r) => (
          <li key={r}>{r}</li>
        ))}
      </ul>
    </details>
  );
}
