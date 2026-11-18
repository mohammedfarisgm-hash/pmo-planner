import { useTranslations } from "next-intl";
import type { TemplateSummary } from "@/lib/templates/view";

/** "40 activities, 4 gates, 2 event days, 14 roles, 14 risks" */
export function CountsLine({ t }: { t: TemplateSummary }) {
  const c = t.counts;
  const words = useTranslations("templates");
  return (
    <span className="text-muted-foreground text-xs" data-testid="template-counts">
      {words("countsMain", { activities: c.activities, gates: c.gates })}
      {c.eventDays > 0 && words("countsEventDays", { n: c.eventDays })}
      {c.stakeholders > 0 && words("countsRoles", { n: c.stakeholders })}
      {c.risks > 0 && words("countsRisks", { n: c.risks })}
    </span>
  );
}
