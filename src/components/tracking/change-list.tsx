import { AlertTriangle, Info } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useLabeller } from "@/i18n/labeller";
import { countOf, type L } from "@/lib/exports/lang";
import { screenText } from "@/lib/screen-text";
import type { ScheduleChange, ScheduleConflict } from "@/lib/scheduler";
import { fmtDay } from "./format";

/** "+3 working days", "-1 working day", or nothing when the finish does not move. */
const shift = (n: number | null, L: L) =>
  n === null || n === 0 ? "" : `${n > 0 ? "+" : "-"}${countOf(L, Math.abs(n), "working day")}`;

/** Conflicts: what the change breaks or puts at risk. Errors say "Problem", warnings "Heads-up". */
export function ConflictList({ conflicts }: { conflicts: readonly ScheduleConflict[] }) {
  const t = useTranslations("tracking.changeList");
  const L = useLabeller();
  if (conflicts.length === 0) return null;
  return (
    <ul className="space-y-1" aria-label={t("conflicts")}>
      {conflicts.map((c, i) => (
        <li
          key={`${c.kind}-${i}`}
          data-testid="conflict-item"
          data-kind={c.kind}
          className={`flex items-start gap-2 rounded border p-2 text-sm ${
            c.severity === "error"
              ? "border-red-300 bg-red-50 text-red-900 dark:bg-red-950 dark:text-red-100"
              : "border-amber-300 bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-100"
          }`}
        >
          {c.severity === "error" ? (
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          ) : (
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
          )}
          <span>
            <strong>{c.severity === "error" ? t("problem") : t("headsUp")} </strong>
            {screenText(c.message, L)}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The before/after of every activity that changed. */
export function ChangeList({
  changes,
  limit = 40,
}: {
  changes: readonly ScheduleChange[];
  limit?: number;
}) {
  const t = useTranslations("tracking.changeList");
  const tt = useTranslations("tracking");
  const tc = useTranslations("wizard.common");
  const L = useLabeller();
  const tag = useLocale();
  if (changes.length === 0) return <p className="text-muted-foreground text-sm">{t("noChange")}</p>;
  const shown = changes.slice(0, limit);
  return (
    <div className="overflow-x-auto rounded-md border">
      <table className="w-full text-sm" data-testid="change-table">
        <caption className="sr-only">{t("caption")}</caption>
        <thead className="bg-muted text-start">
          <tr>
            <th scope="col" className="p-2">
              {t("activity")}
            </th>
            <th scope="col" className="p-2">
              {t("now")}
            </th>
            <th scope="col" className="p-2">
              {t("after")}
            </th>
            <th scope="col" className="p-2">
              {t("change")}
            </th>
          </tr>
        </thead>
        <tbody>
          {shown.map((c) => (
            <tr key={c.id} className="border-t" data-testid="change-row">
              <th scope="row" className="p-2 text-start font-normal">
                <span className="text-muted-foreground me-1 tabular-nums">{c.wbsCode}</span>
                {c.name}
              </th>
              <td className="p-2 whitespace-nowrap">
                {c.before
                  ? tt("range", {
                      start: fmtDay(c.before.start, tag),
                      finish: fmtDay(c.before.finish, tag),
                    })
                  : "-"}
              </td>
              <td className="p-2 whitespace-nowrap">
                {c.after
                  ? tt("range", {
                      start: fmtDay(c.after.start, tag),
                      finish: fmtDay(c.after.finish, tag),
                    })
                  : "-"}
              </td>
              <td className="p-2">
                {c.kinds.map((k) => t(`kinds.${k}`)).join(tc("listSeparator"))}
                {shift(c.finishShiftDays, L) && (
                  <span className="text-muted-foreground"> ({shift(c.finishShiftDays, L)})</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {changes.length > limit && (
        <p className="text-muted-foreground border-t p-2 text-xs">
          {tt("more", { n: changes.length - limit })}
        </p>
      )}
    </div>
  );
}
