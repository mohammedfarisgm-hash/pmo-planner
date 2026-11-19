import type { GanttRow } from "@/components/gantt/gantt-chart";
import type { TrackedRow, WorkstreamProgress } from "./view-types";
import { ENGLISH, comma, type L } from "@/lib/exports/lang";

/**
 * Turns the tracking view into the Gantt's rows: workstreams, then their activities with parents before
 * children. Pure. The bar shows the accepted plan; baseline and actual dates ride along for the thin rows.
 */
export function buildGanttRows(
  rows: readonly TrackedRow[],
  workstreams: readonly WorkstreamProgress[],
  opts: { canEdit: boolean },
  /** The language of the tooltip's words (English when left out). */
  L: L = ENGLISH
): GanttRow[] {
  const out: GanttRow[] = [];
  const kids = new Map<string | null, TrackedRow[]>();
  for (const r of rows) {
    const key = r.parentId;
    kids.set(key, [...(kids.get(key) ?? []), r]);
  }
  const known = new Set(workstreams.map((w) => w.id));

  const emit = (r: TrackedRow, parentRow: string | null) => {
    const start = r.plannedStart ?? r.forecastStart;
    const end = r.plannedFinish ?? r.forecastFinish;
    if (!start || !end) return; // not scheduled yet: nothing to draw
    const point = r.kind === "milestone" || r.kind === "gate";
    const detail = [
      L(statusText(r.status)) +
        (r.isLeaf && !point ? comma(L) + L("{n}% complete", { n: r.percentComplete }) : ""),
      r.assigneeName ? L("Assigned to {name}", { name: r.assigneeName }) : null,
      r.startNoEarlierThan
        ? L("Starts no earlier than {date}", { date: r.startNoEarlierThan })
        : null,
      r.baselineFinish && r.plannedFinish && r.plannedFinish !== r.baselineFinish
        ? L("Baseline finish {date}", { date: r.baselineFinish })
        : null,
    ]
      .filter(Boolean)
      .join(". ");
    out.push({
      id: r.id,
      name: r.name,
      code: r.code,
      kind: r.kind,
      start,
      end,
      isCritical: r.isCritical,
      atRisk: r.atRisk,
      parentId: parentRow,
      dependsOn: r.dependsOn,
      detail,
      baselineStart: r.baselineStart,
      baselineEnd: r.baselineFinish,
      actualStart: r.actualStart,
      actualEnd: r.actualFinish,
      percent: r.isLeaf && !point ? r.percentComplete : undefined,
      // A finished activity's dates are history; groups follow their children.
      canDrag: opts.canEdit && r.isLeaf && r.status !== "DONE",
    });
    for (const c of kids.get(r.id) ?? []) emit(c, r.id);
  };

  for (const w of workstreams) {
    const tops = (kids.get(null) ?? []).filter((r) => r.workstreamId === w.id);
    if (tops.length === 0 || !w.start || !w.finish) continue;
    const wsRow = `ws:${w.id}`;
    out.push({
      id: wsRow,
      name: w.name,
      code: "",
      kind: "workstream",
      start: w.start,
      end: w.finish,
      isCritical: false,
      parentId: null,
      dependsOn: [],
      percent: w.percentComplete,
    });
    for (const t of tops) emit(t, wsRow);
  }
  // Activities in a workstream that no longer exists are still shown, at the top level.
  for (const r of kids.get(null) ?? []) if (!known.has(r.workstreamId)) emit(r, null);
  return out;
}

function statusText(s: TrackedRow["status"]) {
  return s === "NOT_STARTED"
    ? "Not started"
    : s === "IN_PROGRESS"
      ? "In progress"
      : s === "BLOCKED"
        ? "Blocked"
        : "Done";
}
