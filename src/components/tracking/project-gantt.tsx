"use client";

import { useCallback, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { applyChangeAction, proposeChangeAction } from "@/app/(app)/projects/tracking-actions";
import {
  GANTT_COLORS,
  GanttChart,
  type GanttDrag,
  type GanttZoom,
} from "@/components/gantt/gantt-chart";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { buildGanttRows } from "@/lib/progress/gantt-rows";
import type { TrackingView, RescheduleView } from "@/lib/progress/view-types";
import type { RescheduleChange } from "@/lib/scheduler";
import { ChangeList, ConflictList } from "./change-list";
import { ReplanPanel } from "./replan-panel";
import { StatusBadge, fmtDay } from "./format";

const ZOOMS: { id: GanttZoom; label: string }[] = [
  { id: "day", label: "Days" },
  { id: "week", label: "Weeks" },
  { id: "month", label: "Months" },
];

function describe(change: RescheduleChange, name: string, v: RescheduleView): string {
  if (change.kind === "constraint")
    return change.startNoEarlierThan
      ? `Do not start "${name}" before ${fmtDay(v.snapped.start)}`
      : `Remove the start constraint from "${name}"`;
  const snap = (asked: string, got?: string) =>
    got && got !== asked
      ? ` (dropped on ${fmtDay(asked)}, the nearest working day is ${fmtDay(got)})`
      : "";
  if (change.kind === "move")
    return `Move "${name}" to start on ${fmtDay(v.snapped.start)}${snap(change.start, v.snapped.start)}`;
  return `Change the length of "${name}" to ${v.patch.duration} working day${v.patch.duration === 1 ? "" : "s"}, ${fmtDay(v.snapped.start)} to ${fmtDay(v.snapped.end)}${snap(change.end, v.snapped.end)}`;
}

/**
 * The workspace Gantt: baseline and actual bars, a today marker, and drag to reschedule. Every drag (and
 * every constraint edit) is first PROPOSED to the server; the diff and any conflicts are shown, and
 * nothing is saved until the user confirms. A drag the links do not allow is shown as a conflict.
 */
export function ProjectGantt({ projectId, view }: { projectId: string; view: TrackingView }) {
  const router = useRouter();
  const [zoom, setZoom] = useState<GanttZoom>("week");
  const [showBaseline, setShowBaseline] = useState(!!view.baseline);
  const [showActual, setShowActual] = useState(true);
  const [proposal, setProposal] = useState<{
    change: RescheduleChange;
    view: RescheduleView;
  } | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  // What the user has typed for one activity; otherwise the saved constraint is shown.
  const [draft, setDraft] = useState<{ id: string; value: string } | null>(null);
  // Stable on purpose: a new function each render would remount the Gantt's list and drop the keyboard focus (CLAUDE.md section 29).
  const onSelect = useCallback((id: string) => {
    setSelected(id.startsWith("ws:") ? null : id);
    setDraft(null);
  }, []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const rows = useMemo(
    () => buildGanttRows(view.rows, view.workstreams, { canEdit: view.canEdit }),
    [view.rows, view.workstreams, view.canEdit]
  );
  const byId = useMemo(() => new Map(view.rows.map((r) => [r.id, r])), [view.rows]);
  const sel = selected ? byId.get(selected) : undefined;
  const constraint = sel
    ? draft?.id === sel.id
      ? draft.value
      : (sel.startNoEarlierThan ?? "")
    : "";

  const propose = async (change: RescheduleChange) => {
    setError(null);
    setBusy(true);
    const r = await proposeChangeAction(projectId, change);
    setBusy(false);
    if (!r.ok || !r.data) {
      setProposal(null);
      setError(r.error ?? "Could not work out that change.");
      return;
    }
    setProposal({ change, view: r.data });
  };
  const onDrag = (d: GanttDrag) =>
    void propose(
      d.kind === "move"
        ? { kind: "move", activityId: d.id, start: d.start }
        : { kind: "resize", activityId: d.id, start: d.start, end: d.end }
    );
  const confirm = async () => {
    if (!proposal) return;
    setBusy(true);
    setError(null);
    const r = await applyChangeAction(projectId, proposal.change, proposal.view.hash);
    setBusy(false);
    if (!r.ok) {
      setError(r.error ?? "Could not apply the change.");
      return;
    }
    setProposal(null);
    router.refresh();
  };

  const nameOf = (id: string) => byId.get(id)?.name ?? "this activity";

  return (
    <div className="space-y-4">
      <ReplanPanel projectId={projectId} replan={view.replan} canEdit={view.canEdit} />

      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}

      {proposal && (
        <section
          aria-labelledby="review-h"
          className="space-y-3 rounded-md border border-sky-400 p-4"
          data-testid="reschedule-review"
          data-applicable={proposal.view.applicable ? "true" : "false"}
        >
          <h2 id="review-h" className="text-lg font-semibold">
            Review this change
          </h2>
          <p data-testid="reschedule-summary">
            {describe(proposal.change, nameOf(proposal.change.activityId), proposal.view)}.
          </p>
          <p className="text-muted-foreground text-sm">
            Project finish: {fmtDay(proposal.view.before.finish)} now,{" "}
            {fmtDay(proposal.view.after.finish)} after this change
            {proposal.view.after.fits
              ? "."
              : proposal.view.after.fixedEvent
                ? `, which leaves the preparation ${proposal.view.after.shortfallDays} working day${proposal.view.after.shortfallDays === 1 ? "" : "s"} short before the event with its contingency.`
                : `, which is ${proposal.view.after.shortfallDays} working day${proposal.view.after.shortfallDays === 1 ? "" : "s"} past the requested finish.`}
          </p>
          <ConflictList conflicts={proposal.view.conflicts} />
          {proposal.view.applicable ? (
            <ChangeList changes={proposal.view.changes} />
          ) : (
            <p className="text-sm" data-testid="reschedule-nothing">
              Nothing would change, so there is nothing to confirm.
            </p>
          )}
          <div className="flex gap-2">
            <Button
              type="button"
              onClick={() => void confirm()}
              disabled={busy || !proposal.view.applicable}
            >
              Confirm change
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => setProposal(null)}
              disabled={busy}
            >
              Cancel
            </Button>
          </div>
        </section>
      )}

      <div className="flex flex-wrap items-center gap-4">
        <div className="flex gap-1" role="group" aria-label="Zoom">
          {ZOOMS.map((z) => (
            <Button
              key={z.id}
              type="button"
              size="sm"
              variant={zoom === z.id ? "default" : "outline"}
              aria-pressed={zoom === z.id}
              onClick={() => setZoom(z.id)}
            >
              {z.label}
            </Button>
          ))}
        </div>
        <label className="flex items-center gap-1 text-sm">
          <input
            type="checkbox"
            checked={showBaseline}
            disabled={!view.baseline}
            onChange={(e) => setShowBaseline(e.target.checked)}
          />
          Show baseline{view.baseline ? ` (version ${view.baseline.version})` : ""}
        </label>
        <label className="flex items-center gap-1 text-sm">
          <input
            type="checkbox"
            checked={showActual}
            onChange={(e) => setShowActual(e.target.checked)}
          />
          Show actual
        </label>
      </div>
      <ul className="flex flex-wrap gap-4 text-xs" aria-label="Legend">
        {(
          [
            ["Critical path", GANTT_COLORS.critical],
            ...(rows.some((r) => r.atRisk)
              ? ([["At risk (negative float)", GANTT_COLORS.atRisk]] as const)
              : []),
            ["Other work", GANTT_COLORS.normal],
            ["Group", GANTT_COLORS.summary],
            ["Approval gate", GANTT_COLORS.gate],
            ["Milestone", GANTT_COLORS.milestone],
            ["Baseline", GANTT_COLORS.baseline],
            ["Actual", GANTT_COLORS.actual],
            ["Today", GANTT_COLORS.today],
          ] as const
        ).map(([label, color]) => (
          <li key={label} className="flex items-center gap-1">
            <span
              className="inline-block size-3 rounded-sm"
              style={{ background: color }}
              aria-hidden
            />
            {label}
          </li>
        ))}
      </ul>
      {view.canEdit && (
        <p className="text-muted-foreground text-xs">
          Drag a bar to move it, or drag its edge to change its length. You will see what changes
          before anything is saved. Dropped dates snap to the nearest working day.
        </p>
      )}

      <GanttChart
        rows={rows}
        zoom={zoom}
        today={view.today}
        eventDays={view.eventDays}
        showBaseline={showBaseline}
        showActual={showActual}
        baselineLabel={view.baseline ? `v${view.baseline.version}` : undefined}
        onDrag={view.canEdit ? onDrag : undefined}
        onSelect={onSelect}
      />

      {sel && (
        <section
          aria-labelledby="activity-h"
          className="space-y-2 rounded-md border p-4"
          data-testid="activity-panel"
        >
          <h2 id="activity-h" className="text-lg font-semibold">
            {sel.code} {sel.name}
          </h2>
          <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-muted-foreground inline">Status: </dt>
              <dd className="inline">
                <StatusBadge status={sel.status} /> {sel.isLeaf ? `${sel.percentComplete}%` : ""}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground inline">Plan: </dt>
              <dd className="inline">
                {fmtDay(sel.plannedStart)} to {fmtDay(sel.plannedFinish)}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground inline">Baseline: </dt>
              <dd className="inline">
                {sel.baselineStart
                  ? `${fmtDay(sel.baselineStart)} to ${fmtDay(sel.baselineFinish)}`
                  : "none yet"}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground inline">Assigned to: </dt>
              <dd className="inline">{sel.assigneeName ?? "nobody"}</dd>
            </div>
          </dl>
          {sel.isLeaf && view.canEdit && sel.status !== "DONE" && (
            <div className="flex flex-wrap items-end gap-2 pt-2">
              <label className="space-y-1 text-sm">
                <span className="block font-medium">Start no earlier than</span>
                <Input
                  type="date"
                  value={constraint}
                  onChange={(e) => setDraft({ id: sel.id, value: e.target.value })}
                  className="w-44"
                  aria-describedby="constraint-help"
                />
              </label>
              <Button
                type="button"
                size="sm"
                disabled={busy || !constraint || constraint === sel.startNoEarlierThan}
                onClick={() =>
                  void propose({
                    kind: "constraint",
                    activityId: sel.id,
                    startNoEarlierThan: constraint,
                  })
                }
              >
                Set constraint
              </Button>
              {sel.startNoEarlierThan && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() =>
                    void propose({
                      kind: "constraint",
                      activityId: sel.id,
                      startNoEarlierThan: null,
                    })
                  }
                >
                  Remove constraint
                </Button>
              )}
              <p id="constraint-help" className="text-muted-foreground w-full text-xs">
                {sel.startNoEarlierThan
                  ? `This activity may not start before ${fmtDay(sel.startNoEarlierThan)} (a link can still hold it later).`
                  : "No start constraint. Dragging the bar sets one; you can also type a date here instead of dragging."}
              </p>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
