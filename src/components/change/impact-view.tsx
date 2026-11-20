import { ArrowRight, AlertTriangle, Wand2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useLabeller } from "@/i18n/labeller";
import { countOf, type L } from "@/lib/exports/lang";
import { changeLine } from "@/lib/exports/change-lines";
import { blockerText } from "@/lib/baseline/readiness-text";
import { screenNotes, screenText } from "@/lib/screen-text";
import type { ChangeImpact } from "@/lib/change/impact";
import { fmtDay } from "@/components/tracking/format";
import { targetText } from "@/lib/progress/feasibility-text";

/** "3 working days later", "1 working day earlier", or the words for no change. */
function shift(days: number, L: L, unchanged: string) {
  if (days === 0) return unchanged;
  return L(days > 0 ? "{count} later" : "{count} earlier", {
    count: countOf(L, Math.abs(days), "working day"),
  });
}

const arrow = () => <ArrowRight className="inline size-3.5" aria-hidden />;

/**
 * What a change request would do: the finish date, the critical path, the re-plan diff, what approval will
 * fill in by itself and what would block it. Presentational only: it works on the stored impact.
 */
export function ImpactView({
  impact,
  decision = "PENDING",
}: {
  impact: ChangeImpact;
  /**
   * What became of the request this impact belongs to (a preview, or a request still waiting: "PENDING"). The list of
   * what approval fills in is in the future only until the decision: an approved request's card said "Approval will
   * fill in" for ever.
   */
  decision?: "PENDING" | "APPROVED" | "REJECTED" | "WITHDRAWN";
}) {
  const f = impact.finish;
  const t = useTranslations("changes.impact");
  const tk = useTranslations("tracking.changeList");
  const tt = useTranslations("tracking");
  const tr = useTranslations("tracking.replan");
  const tc = useTranslations("wizard.common");
  const L = useLabeller();
  const tag = useLocale();
  const day = (d: string | null | undefined) => fmtDay(d, tag);
  const days = (n: number) => countOf(L, n, "working day");
  return (
    <div className="space-y-3 text-sm" data-testid="impact">
      <ul className="list-disc space-y-0.5 ps-5" aria-label={t("changesLabel")}>
        {impact.summary.map((s, i) => (
          <li key={i}>{changeLine(s, L)}</li>
        ))}
      </ul>
      {impact.droppedLinks.length > 0 && (
        <p className="text-muted-foreground">
          {impact.droppedLinks.length > 5
            ? t("droppedMore", {
                list: impact.droppedLinks.slice(0, 5).join("; "),
                n: impact.droppedLinks.length - 5,
              })
            : t("dropped", { list: impact.droppedLinks.join("; ") })}
        </p>
      )}

      <div className="grid gap-2 sm:grid-cols-2">
        <div className="rounded border p-2" data-testid="impact-finish">
          <div className="font-medium">{t("finishDate")}</div>
          <div className="flex flex-wrap items-center gap-1">
            {day(f.before)} <ArrowRight className="size-3.5" aria-hidden /> {day(f.after)}
          </div>
          <div className="text-muted-foreground">
            {impact.event || f.requested
              ? t("finishLineTarget", {
                  shift: shift(f.shiftWorkingDays, L, t("noFinishChange")),
                  baseline: day(f.baseline),
                  target: targetText({ event: impact.event, requestedFinish: f.requested }, day, L),
                })
              : t("finishLine", {
                  shift: shift(f.shiftWorkingDays, L, t("noFinishChange")),
                  baseline: day(f.baseline),
                })}
          </div>
          {!f.fitsAfter && (
            <div className="font-medium text-red-700 dark:text-red-300">
              {t(impact.event ? "missesEvent" : "missesFinish", {
                days: days(f.shortfallDaysAfter),
              })}
            </div>
          )}
        </div>
        <div className="rounded border p-2" data-testid="impact-critical">
          <div className="font-medium">{t("criticalPath")}</div>
          <div>
            {t.rich("criticalCount", {
              before: impact.criticalPath.before,
              after: impact.criticalPath.after,
              arrow,
            })}
          </div>
          {impact.criticalPath.joined.length > 0 && (
            <div className="text-muted-foreground">
              {t("joins", { list: impact.criticalPath.joined.slice(0, 4).join("; ") })}
              {impact.criticalPath.joined.length > 4 ? "..." : ""}
            </div>
          )}
          {impact.criticalPath.left.length > 0 && (
            <div className="text-muted-foreground">
              {t("leaves", { list: impact.criticalPath.left.slice(0, 4).join("; ") })}
              {impact.criticalPath.left.length > 4 ? "..." : ""}
            </div>
          )}
          <div className="text-muted-foreground">
            {t.rich("activitiesCount", {
              before: impact.activities.before,
              after: impact.activities.after,
              added: impact.activities.added,
              removed: impact.activities.removed,
              arrow,
            })}
          </div>
        </div>
      </div>

      {(impact.governance.stakeholdersAdded +
        impact.governance.stakeholdersEdited +
        impact.governance.stakeholdersRemoved +
        impact.governance.raciChanges >
        0 ||
        impact.governance.sponsorChanged) && (
        <div className="rounded border p-2" data-testid="impact-governance">
          <div className="font-medium">{t("governanceTitle")}</div>
          <div>
            {t("governanceLine", {
              added: impact.governance.stakeholdersAdded,
              edited: impact.governance.stakeholdersEdited,
              removed: impact.governance.stakeholdersRemoved,
              n: impact.governance.raciChanges,
            })}
          </div>
          {impact.governance.commRowsUnlinked > 0 && (
            <div className="text-muted-foreground">
              {t("commUnlinked", { n: impact.governance.commRowsUnlinked })}
            </div>
          )}
          {impact.governance.sponsorChanged && (
            <div
              className="font-medium text-amber-900 dark:text-amber-100"
              data-testid="impact-sponsor-changed"
            >
              {t("sponsorChanged")}
            </div>
          )}
        </div>
      )}

      {impact.repairs.length > 0 && (
        <div className="rounded border p-2" data-testid="impact-repairs">
          <div className="flex items-center gap-1 font-medium">
            <Wand2 className="size-4" aria-hidden />{" "}
            {t(
              decision === "PENDING"
                ? "repairsTitle"
                : decision === "APPROVED"
                  ? "repairsTitleApproved"
                  : "repairsTitleNotApproved"
            )}
          </div>
          <ul className="list-disc space-y-0.5 ps-5">
            {screenNotes(impact.repairs, L).map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        </div>
      )}

      {impact.blockers.length > 0 && (
        <ul className="space-y-1" aria-label={t("blockersLabel")} data-testid="impact-blockers">
          {impact.blockers.map((b, i) => (
            <li
              key={i}
              data-kind={b.kind}
              className="flex items-start gap-2 rounded border border-red-300 bg-red-50 p-2 text-red-900 dark:bg-red-950 dark:text-red-100"
            >
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>{blockerText(b, L)}</span>
            </li>
          ))}
        </ul>
      )}
      {impact.missedFinish && (
        <p
          className="rounded border border-amber-300 bg-amber-50 p-2 text-amber-900 dark:bg-amber-950 dark:text-amber-100"
          data-testid="impact-missed"
        >
          {t("missed", {
            message: blockerText({ kind: "MISSED_FINISH", message: impact.missedFinish }, L),
          })}
        </p>
      )}

      {impact.changes.length > 0 && (
        <details>
          <summary className="cursor-pointer font-medium">
            {t("diffSummary", { n: impact.changes.length })}
          </summary>
          <table className="mt-2 w-full text-start text-xs">
            <thead>
              <tr className="text-muted-foreground border-b">
                <th className="py-1 pe-2">{t("activity")}</th>
                <th className="pe-2">{t("what")}</th>
                <th className="pe-2">{t("before")}</th>
                <th>{t("after")}</th>
              </tr>
            </thead>
            <tbody>
              {impact.changes.map((c) => (
                <tr key={c.id} className="border-b last:border-0">
                  <td className="py-1 pe-2">
                    {c.wbsCode} {c.name}
                  </td>
                  <td className="pe-2">
                    {c.kinds.map((k) => tk(`kinds.${k}`)).join(tc("listSeparator"))}
                  </td>
                  <td className="pe-2">
                    {c.before
                      ? tt("range", { start: day(c.before.start), finish: day(c.before.finish) })
                      : "-"}
                  </td>
                  <td>
                    {c.after
                      ? tt("range", { start: day(c.after.start), finish: day(c.after.finish) })
                      : "-"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
      {impact.conflicts.length > 0 && (
        <ul
          className="text-muted-foreground list-disc space-y-0.5 ps-5"
          aria-label={tr("warnings")}
        >
          {impact.conflicts.map((c, i) => (
            <li key={i}>{screenText(c.message, L)}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
