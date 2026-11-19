"use client";

import { useCallback, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useLabeller } from "@/i18n/labeller";
import { countOf } from "@/lib/exports/lang";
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

const ZOOMS: GanttZoom[] = ["day", "week", "month"];

/** A translator of this screen's messages and the two formatters its sentences need. */
interface Words {
  t: (key: string, values?: Record<string, string | number>) => string;
  /** A calendar day, for a reader. */
  day: (d: string | null | undefined) => string;
  /** "3 working days", in the person's language. */
  days: (n: number) => string;
}

function describe(
  change: RescheduleChange,
  name: string,
  v: RescheduleView,
  { t, day, days }: Words
): string {
  if (change.kind === "constraint")
    return change.startNoEarlierThan
      ? t("constraintSet", { name, date: day(v.snapped.start) })
      : t("constraintRemove", { name });
  const snap = (asked: string, got?: string) =>
    got && got !== asked ? " " + t("snapped", { asked: day(asked), got: day(got) }) : "";
  if (change.kind === "move")
    return t("move", {
      name,
      date: day(v.snapped.start),
      snap: snap(change.start, v.snapped.start),
    });
  return t("resize", {
    name,
    days: days(v.patch.duration ?? 0),
    start: day(v.snapped.start),
    finish: day(v.snapped.end),
    snap: snap(change.end, v.snapped.end),
  });
}

/**
 * The workspace Gantt: baseline and actual bars, a today marker, and drag to reschedule. Every drag (and
 * every constraint edit) is first PROPOSED to the server; the diff and any conflicts are shown, and
 * nothing is saved until the user confirms. A drag the links do not allow is shown as a conflict.
 */
export function ProjectGantt({ projectId, view }: { projectId: string; view: TrackingView }) {
  const router = useRouter();
  const t = useTranslations("tracking.gantt");
  const tt = useTranslations("tracking");
  const ts = useTranslations("wizard.schedule");
  const tc = useTranslations("wizard.common");
  const L = useLabeller();
  const tag = useLocale();
  const words: Words = {
    t,
    day: (d) => fmtDay(d, tag),
    days: (n) => countOf(L, n, "working day"),
  };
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
    () => buildGanttRows(view.rows, view.workstreams, { canEdit: view.canEdit }, L),
    [view.rows, view.workstreams, view.canEdit, L]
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
      setError(r.error ?? t("couldNotWorkOut"));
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
      setError(r.error ?? t("couldNotApply"));
      return;
    }
    setProposal(null);
    router.refresh();
  };

  const nameOf = (id: string) => byId.get(id)?.name ?? t("thisActivity");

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
            {t("reviewTitle")}
          </h2>
          <p data-testid="reschedule-summary">
            {describe(proposal.change, nameOf(proposal.change.activityId), proposal.view, words)}.
          </p>
          <p className="text-muted-foreground text-sm">
            {t(
              proposal.view.after.fits
                ? "finishFits"
                : proposal.view.after.fixedEvent
                  ? "finishShortEvent"
                  : "finishPast",
              {
                before: fmtDay(proposal.view.before.finish, tag),
                after: fmtDay(proposal.view.after.finish, tag),
                days: words.days(proposal.view.after.shortfallDays),
              }
            )}
          </p>
          <ConflictList conflicts={proposal.view.conflicts} />
          {proposal.view.applicable ? (
            <ChangeList changes={proposal.view.changes} />
          ) : (
            <p className="text-sm" data-testid="reschedule-nothing">
              {t("nothingToConfirm")}
            </p>
          )}
          <div className="flex gap-2">
            <Button
              type="button"
              onClick={() => void confirm()}
              disabled={busy || !proposal.view.applicable}
            >
              {t("confirm")}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => setProposal(null)}
              disabled={busy}
            >
              {tc("cancel")}
            </Button>
          </div>
        </section>
      )}

      <div className="flex flex-wrap items-center gap-4">
        <div className="flex gap-1" role="group" aria-label={ts("zoom")}>
          {ZOOMS.map((z) => (
            <Button
              key={z}
              type="button"
              size="sm"
              variant={zoom === z ? "default" : "outline"}
              aria-pressed={zoom === z}
              onClick={() => setZoom(z)}
            >
              {t(`zoomLevels.${z}`)}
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
          {view.baseline
            ? t("showBaselineVersion", { n: view.baseline.version })
            : t("showBaseline")}
        </label>
        <label className="flex items-center gap-1 text-sm">
          <input
            type="checkbox"
            checked={showActual}
            onChange={(e) => setShowActual(e.target.checked)}
          />
          {t("showActual")}
        </label>
      </div>
      <ul className="flex flex-wrap gap-4 text-xs" aria-label={ts("legend")}>
        {(
          [
            [ts("legendCritical"), GANTT_COLORS.critical],
            ...(rows.some((r) => r.atRisk)
              ? ([[ts("legendAtRisk"), GANTT_COLORS.atRisk]] as const)
              : []),
            [ts("legendOther"), GANTT_COLORS.normal],
            [ts("legendGroup"), GANTT_COLORS.summary],
            [ts("legendGate"), GANTT_COLORS.gate],
            [ts("legendMilestone"), GANTT_COLORS.milestone],
            [t("legendBaseline"), GANTT_COLORS.baseline],
            [t("legendActual"), GANTT_COLORS.actual],
            [t("legendToday"), GANTT_COLORS.today],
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
      {view.canEdit && <p className="text-muted-foreground text-xs">{t("dragHelp")}</p>}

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
              <dt className="text-muted-foreground inline">{t("status")} </dt>
              <dd className="inline">
                <StatusBadge status={sel.status} /> {sel.isLeaf ? `${sel.percentComplete}%` : ""}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground inline">{t("plan")} </dt>
              <dd className="inline">
                {tt("range", {
                  start: fmtDay(sel.plannedStart, tag),
                  finish: fmtDay(sel.plannedFinish, tag),
                })}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground inline">{t("baseline")} </dt>
              <dd className="inline">
                {sel.baselineStart
                  ? tt("range", {
                      start: fmtDay(sel.baselineStart, tag),
                      finish: fmtDay(sel.baselineFinish, tag),
                    })
                  : t("noneYet")}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground inline">{t("assignedTo")} </dt>
              <dd className="inline">{sel.assigneeName ?? t("nobody")}</dd>
            </div>
          </dl>
          {sel.isLeaf && view.canEdit && sel.status !== "DONE" && (
            <div className="flex flex-wrap items-end gap-2 pt-2">
              <label className="space-y-1 text-sm">
                <span className="block font-medium">{t("snet")}</span>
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
                {t("setConstraint")}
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
                  {t("removeConstraint")}
                </Button>
              )}
              <p id="constraint-help" className="text-muted-foreground w-full text-xs">
                {sel.startNoEarlierThan
                  ? t("constraintHelpSet", { date: fmtDay(sel.startNoEarlierThan, tag) })
                  : t("constraintHelpNone")}
              </p>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
