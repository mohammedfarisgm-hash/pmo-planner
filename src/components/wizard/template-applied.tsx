import type { TemplateApplication } from "@/server/template-apply";

/**
 * Step 3, for a project that started from a template: which one, and what the AI changed. The notes are the model's own
 * words plus the rules' account of what was applied and what was refused (a standard item that cannot be renamed, a key that
 * does not exist). Nothing here is editable: the plan below is.
 */
export function TemplateApplied({ applied }: { applied: TemplateApplication }) {
  return (
    <section
      className="space-y-1 rounded-md border p-3 text-sm"
      aria-label="How this plan was made"
      data-testid="template-applied"
    >
      <p>
        <strong>Started from the template &ldquo;{applied.templateName}&rdquo;.</strong>{" "}
        {applied.tailored === "ai"
          ? "The AI adapted it to your description:"
          : applied.tailored === "template"
            ? "You asked the AI to adapt it, but no provider answered, so the template is used as it is."
            : "Used as it is."}
      </p>
      {applied.tailored === "ai" && applied.notes.length > 0 && (
        <ul
          className="text-muted-foreground list-disc space-y-0.5 pl-5"
          data-testid="tailoring-notes"
        >
          {applied.notes.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      )}
      <p className="text-muted-foreground text-xs">
        Dates are not part of a template: they are calculated for your start date and event dates in
        the timeline step.
      </p>
    </section>
  );
}
