import { AlertTriangle, Info } from "lucide-react";
import type { ScheduleChange, ScheduleConflict } from "@/lib/scheduler";
import { fmtDay } from "./format";

const KIND_TEXT: Record<ScheduleChange["kinds"][number], string> = {
  added: "New",
  removed: "Removed",
  moved: "Moved",
  resized: "Length changed",
  became_critical: "Now critical",
  no_longer_critical: "No longer critical",
};

const shift = (n: number | null) =>
  n === null || n === 0 ? "" : `${n > 0 ? "+" : ""}${n} working day${Math.abs(n) === 1 ? "" : "s"}`;

/** Conflicts: what the change breaks or puts at risk. Errors say "Problem", warnings "Heads-up". */
export function ConflictList({ conflicts }: { conflicts: readonly ScheduleConflict[] }) {
  if (conflicts.length === 0) return null;
  return (
    <ul className="space-y-1" aria-label="Conflicts">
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
            <strong>{c.severity === "error" ? "Problem: " : "Heads-up: "}</strong>
            {c.message}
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
  if (changes.length === 0)
    return <p className="text-muted-foreground text-sm">No dates change.</p>;
  const shown = changes.slice(0, limit);
  return (
    <div className="overflow-x-auto rounded-md border">
      <table className="w-full text-sm" data-testid="change-table">
        <caption className="sr-only">Activities whose dates change</caption>
        <thead className="bg-muted text-left">
          <tr>
            <th scope="col" className="p-2">
              Activity
            </th>
            <th scope="col" className="p-2">
              Now
            </th>
            <th scope="col" className="p-2">
              After
            </th>
            <th scope="col" className="p-2">
              Change
            </th>
          </tr>
        </thead>
        <tbody>
          {shown.map((c) => (
            <tr key={c.id} className="border-t" data-testid="change-row">
              <th scope="row" className="p-2 text-left font-normal">
                <span className="text-muted-foreground mr-1 tabular-nums">{c.wbsCode}</span>
                {c.name}
              </th>
              <td className="p-2 whitespace-nowrap">
                {c.before ? `${fmtDay(c.before.start)} to ${fmtDay(c.before.finish)}` : "-"}
              </td>
              <td className="p-2 whitespace-nowrap">
                {c.after ? `${fmtDay(c.after.start)} to ${fmtDay(c.after.finish)}` : "-"}
              </td>
              <td className="p-2">
                {c.kinds.map((k) => KIND_TEXT[k]).join(", ")}
                {shift(c.finishShiftDays) && (
                  <span className="text-muted-foreground"> ({shift(c.finishShiftDays)})</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {changes.length > limit && (
        <p className="text-muted-foreground border-t p-2 text-xs">
          and {changes.length - limit} more.
        </p>
      )}
    </div>
  );
}
