import { useTranslations } from "next-intl";
import { useLabeller } from "@/i18n/labeller";
import { screenNotes } from "@/lib/screen-text";
import type { TemplateApplication } from "@/server/template-apply";

/**
 * Step 3, for a project that started from a template: which one, and what the AI changed. The notes are the model's own
 * words plus the rules' account of what was applied and what was refused (a standard item that cannot be renamed, a key that
 * does not exist). Nothing here is editable: the plan below is.
 */
export function TemplateApplied({ applied }: { applied: TemplateApplication }) {
  const t = useTranslations("wizard.templateApplied");
  // The rules' notes are said in the reader's language; the model's own words (the first note) stay as it wrote them.
  const L = useLabeller();
  return (
    <section
      className="space-y-1 rounded-md border p-3 text-sm"
      aria-label={t("label")}
      data-testid="template-applied"
    >
      <p>
        <strong>{t("started", { name: applied.templateName })}</strong>{" "}
        {applied.tailored === "ai"
          ? t("byAi")
          : applied.tailored === "template"
            ? t("noProvider")
            : t("asIs")}
      </p>
      {applied.tailored === "ai" && applied.notes.length > 0 && (
        <ul
          className="text-muted-foreground list-disc space-y-0.5 ps-5"
          data-testid="tailoring-notes"
        >
          {screenNotes(applied.notes, L).map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      )}
      <p className="text-muted-foreground text-xs">{t("noDates")}</p>
    </section>
  );
}
