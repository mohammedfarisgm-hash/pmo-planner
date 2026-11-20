import { useLocale, useTranslations } from "next-intl";
import { useLabeller } from "@/i18n/labeller";
import {
  preparationCountText,
  preparationCountedFrom,
  preparationExplained,
  type PreparationCount,
} from "@/lib/progress/feasibility-text";
import { fmtDay } from "./format";

/**
 * The dashboard's line about a fixed event's preparation: the count, what is counted, and the day it is counted from.
 * That day is today only once the earliest start has passed (`preparationCountedFrom`); before it the figures are counted
 * from the start, and the line says so.
 */
export function PreparationCountLine({
  preparation,
  startDay,
  today,
}: {
  preparation: PreparationCount;
  /** The earliest start as scheduled (null: not known, the count is said to start today). */
  startDay: string | null;
  today: string;
}) {
  const t = useTranslations("workspace.dashboard");
  const L = useLabeller();
  const tag = useLocale();
  const from = preparationCountedFrom(startDay, today);
  return (
    <p className="text-muted-foreground text-sm" data-testid="preparation-count">
      <strong className="text-foreground">{preparationCountText(preparation, L)}</strong>{" "}
      {preparationExplained(L)}{" "}
      {t(from.fromToday ? "countedFromToday" : "countedFromStart", { date: fmtDay(from.day, tag) })}
    </p>
  );
}
