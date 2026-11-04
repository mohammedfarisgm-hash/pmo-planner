import type { TemplateSummary } from "@/lib/templates/view";

/** "40 activities, 4 gates, 2 event days, 14 roles, 14 risks" */
export function CountsLine({ t }: { t: TemplateSummary }) {
  const c = t.counts;
  return (
    <span className="text-muted-foreground text-xs" data-testid="template-counts">
      {c.activities} activities, {c.gates} gates
      {c.eventDays > 0 && `, ${c.eventDays} event ${c.eventDays === 1 ? "day" : "days"}`}
      {c.stakeholders > 0 && `, ${c.stakeholders} roles`}
      {c.risks > 0 && `, ${c.risks} risks`}
    </span>
  );
}
