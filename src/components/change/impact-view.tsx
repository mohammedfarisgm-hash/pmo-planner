import { ArrowRight, AlertTriangle, Wand2 } from "lucide-react";
import type { ChangeImpact } from "@/lib/change/impact";
import { fmtDay } from "@/components/tracking/format";
import { targetText } from "@/lib/progress/feasibility-text";

const KIND_TEXT: Record<string, string> = {
  added: "New",
  removed: "Removed",
  moved: "Moved",
  resized: "Length changed",
  became_critical: "Now critical",
  no_longer_critical: "No longer critical",
};

function shift(days: number) {
  if (days === 0) return "no change to the finish date";
  const n = Math.abs(days);
  return `${n} working day${n === 1 ? "" : "s"} ${days > 0 ? "later" : "earlier"}`;
}

/**
 * What a change request would do: the finish date, the critical path, the re-plan diff, what approval will
 * fill in by itself and what would block it. Presentational only: it works on the stored impact.
 */
export function ImpactView({ impact }: { impact: ChangeImpact }) {
  const f = impact.finish;
  return (
    <div className="space-y-3 text-sm" data-testid="impact">
      <ul className="list-disc space-y-0.5 pl-5" aria-label="The changes">
        {impact.summary.map((s, i) => (
          <li key={i}>{s}</li>
        ))}
      </ul>
      {impact.droppedLinks.length > 0 && (
        <p className="text-muted-foreground">
          Links that disappear: {impact.droppedLinks.slice(0, 5).join("; ")}
          {impact.droppedLinks.length > 5 ? ` and ${impact.droppedLinks.length - 5} more` : ""}.
        </p>
      )}

      <div className="grid gap-2 sm:grid-cols-2">
        <div className="rounded border p-2" data-testid="impact-finish">
          <div className="font-medium">Finish date</div>
          <div className="flex flex-wrap items-center gap-1">
            {fmtDay(f.before)} <ArrowRight className="size-3.5" aria-hidden /> {fmtDay(f.after)}
          </div>
          <div className="text-muted-foreground">
            {shift(f.shiftWorkingDays)}. Baseline {fmtDay(f.baseline)}
            {impact.event || f.requested
              ? `, ${targetText({ event: impact.event, requestedFinish: f.requested }, fmtDay)}`
              : ""}
            .
          </div>
          {!f.fitsAfter && (
            <div className="font-medium text-red-700 dark:text-red-300">
              {impact.event
                ? "Does not fit before the event with its contingency: short by"
                : "Misses the requested finish by"}{" "}
              {f.shortfallDaysAfter} working day
              {f.shortfallDaysAfter === 1 ? "" : "s"}.
            </div>
          )}
        </div>
        <div className="rounded border p-2" data-testid="impact-critical">
          <div className="font-medium">Critical path</div>
          <div>
            {impact.criticalPath.before} <ArrowRight className="inline size-3.5" aria-hidden />{" "}
            {impact.criticalPath.after} critical activities
          </div>
          {impact.criticalPath.joined.length > 0 && (
            <div className="text-muted-foreground">
              Joins: {impact.criticalPath.joined.slice(0, 4).join("; ")}
              {impact.criticalPath.joined.length > 4 ? "..." : ""}
            </div>
          )}
          {impact.criticalPath.left.length > 0 && (
            <div className="text-muted-foreground">
              Leaves: {impact.criticalPath.left.slice(0, 4).join("; ")}
              {impact.criticalPath.left.length > 4 ? "..." : ""}
            </div>
          )}
          <div className="text-muted-foreground">
            {impact.activities.before} <ArrowRight className="inline size-3.5" aria-hidden />{" "}
            {impact.activities.after} activities ({impact.activities.added} added,{" "}
            {impact.activities.removed} removed).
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
          <div className="font-medium">Stakeholders and RACI</div>
          <div>
            Stakeholders: {impact.governance.stakeholdersAdded} added,{" "}
            {impact.governance.stakeholdersEdited} edited, {impact.governance.stakeholdersRemoved}{" "}
            removed. RACI: {impact.governance.raciChanges} assignment
            {impact.governance.raciChanges === 1 ? "" : "s"} changed.
          </div>
          {impact.governance.commRowsUnlinked > 0 && (
            <div className="text-muted-foreground">
              {impact.governance.commRowsUnlinked} communication-plan row
              {impact.governance.commRowsUnlinked === 1 ? "" : "s"} will no longer be linked to a
              stakeholder.
            </div>
          )}
          {impact.governance.sponsorChanged && (
            <div
              className="font-medium text-amber-900 dark:text-amber-100"
              data-testid="impact-sponsor-changed"
            >
              This changes who counts as the project sponsor, and so who can approve change
              requests.
            </div>
          )}
        </div>
      )}

      {impact.repairs.length > 0 && (
        <div className="rounded border p-2" data-testid="impact-repairs">
          <div className="flex items-center gap-1 font-medium">
            <Wand2 className="size-4" aria-hidden /> Approval will fill in
          </div>
          <ul className="list-disc space-y-0.5 pl-5">
            {impact.repairs.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        </div>
      )}

      {impact.blockers.length > 0 && (
        <ul
          className="space-y-1"
          aria-label="Things to fix before approval"
          data-testid="impact-blockers"
        >
          {impact.blockers.map((b, i) => (
            <li
              key={i}
              data-kind={b.kind}
              className="flex items-start gap-2 rounded border border-red-300 bg-red-50 p-2 text-red-900 dark:bg-red-950 dark:text-red-100"
            >
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>{b.message}</span>
            </li>
          ))}
        </ul>
      )}
      {impact.missedFinish && (
        <p
          className="rounded border border-amber-300 bg-amber-50 p-2 text-amber-900 dark:bg-amber-950 dark:text-amber-100"
          data-testid="impact-missed"
        >
          {impact.missedFinish} Approving needs a written acknowledgement.
        </p>
      )}

      {impact.changes.length > 0 && (
        <details>
          <summary className="cursor-pointer font-medium">
            Re-plan diff ({impact.changes.length} activit
            {impact.changes.length === 1 ? "y" : "ies"} change)
          </summary>
          <table className="mt-2 w-full text-left text-xs">
            <thead>
              <tr className="text-muted-foreground border-b">
                <th className="py-1 pr-2">Activity</th>
                <th className="pr-2">What</th>
                <th className="pr-2">Before</th>
                <th>After</th>
              </tr>
            </thead>
            <tbody>
              {impact.changes.map((c) => (
                <tr key={c.id} className="border-b last:border-0">
                  <td className="py-1 pr-2">
                    {c.wbsCode} {c.name}
                  </td>
                  <td className="pr-2">{c.kinds.map((k) => KIND_TEXT[k] ?? k).join(", ")}</td>
                  <td className="pr-2">
                    {c.before ? `${fmtDay(c.before.start)} to ${fmtDay(c.before.finish)}` : "-"}
                  </td>
                  <td>{c.after ? `${fmtDay(c.after.start)} to ${fmtDay(c.after.finish)}` : "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
      {impact.conflicts.length > 0 && (
        <ul
          className="text-muted-foreground list-disc space-y-0.5 pl-5"
          aria-label="Schedule warnings"
        >
          {impact.conflicts.map((c, i) => (
            <li key={i}>{c.message}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
