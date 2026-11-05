"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { GanttChart, GANTT_COLORS, type GanttZoom } from "@/components/gantt/gantt-chart";
import { goToStepAction } from "@/app/(app)/projects/wizard-actions";
import {
  applyOptionAction,
  saveScheduleAction,
  setGateApproverAction,
} from "@/app/(app)/projects/schedule-actions";
import type { FeasibilityOption, LatestSafeStart, ScheduleView } from "@/lib/scheduler";
import {
  PREPARATION_COUNT_EXPLAINED,
  startPassedText,
  contingencyShortText,
  eventAtRiskText,
  feasibilityState,
  preparationCountText,
} from "@/lib/progress/feasibility-text";
import { describeWeekend } from "./timeline-step";
import { WizardShell } from "./wizard-shell";

const fmt = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
const days = (n: number) => `${n} working day${n === 1 ? "" : "s"}`;

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: "bad" | "good" | "warn";
}) {
  return (
    <div className="rounded-md border p-3">
      <div className="text-muted-foreground text-xs">{label}</div>
      <div
        className={`text-base font-semibold ${tone === "bad" ? "text-red-600" : tone === "warn" ? "text-amber-700 dark:text-amber-400" : tone === "good" ? "text-green-700 dark:text-green-500" : ""}`}
      >
        {value}
      </div>
    </div>
  );
}

function previewText(o: FeasibilityOption, hasEvent: boolean): string {
  const p = o.preview;
  if (o.id === "extend" && hasEvent)
    return "The event moves later; the plan is then ready in time.";
  if (o.id === "start_earlier")
    return `Work starts on ${fmt(o.changes[0].kind === "startDate" ? o.changes[0].to : p.finishDay)}; the plan then fits.`;
  if (o.id === "extend") return `The finish date moves to ${fmt(p.finishDay)}; the plan then fits.`;
  if (p.fits)
    return `Fits: the plan would finish on ${fmt(p.projectedFinish)}${p.slackDays > 0 ? `, with ${days(p.slackDays)} to spare` : ""}.`;
  return `Saves ${days(p.savedDays)} but is still ${days(p.shortfallDays)} too long (finishes ${fmt(p.projectedFinish)}).`;
}

/** One latest-safe-start date, in words. */
export function safeStartText(s: LatestSafeStart, fmtDay: (d: string) => string): string {
  if (s.status === "late") return "Already too late";
  if (s.status === "ok" && s.day)
    return s.beforeEarliest ? `${fmtDay(s.day)} (before your earliest start)` : fmtDay(s.day);
  return "n/a";
}

/** The last working day work can start and still be ready in time: with no contingency, and with all of it. */
function SafeStart({ view }: { view: ScheduleView }) {
  const { withoutContingency: bare, withContingency: full } = view.latestSafeStart;
  if (bare.status === "na") return null;
  return (
    <>
      <Stat
        label="Latest safe start, without contingency"
        value={safeStartText(bare, fmt)}
        tone={bare.status === "late" ? "bad" : undefined}
      />
      <Stat
        label="Latest safe start, with full contingency"
        value={
          bare.status === "late"
            ? safeStartText(bare, fmt)
            : full.status === "late"
              ? "Not within a year of your earliest start"
              : safeStartText(full, fmt)
        }
        tone={
          full.beforeEarliest
            ? "warn"
            : bare.status === "late" || full.status === "late"
              ? "bad"
              : undefined
        }
      />
    </>
  );
}

export function ScheduleStep({
  projectId,
  initial,
  reached,
}: {
  projectId: string;
  initial: ScheduleView;
  reached: number;
}) {
  const router = useRouter();
  const [view, setView] = useState(initial);
  const [zoom, setZoom] = useState<GanttZoom>("week");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const [pending, startTransition] = useTransition();
  const f = view.feasibility;
  const canEdit = view.canEdit;

  const keysFor = (o: FeasibilityOption) => picked[o.id] ?? o.changes.map((c) => c.key);
  const toggleKey = (o: FeasibilityOption, key: string) => {
    const cur = keysFor(o);
    setPicked({
      ...picked,
      [o.id]: cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key],
    });
  };

  const apply = (o: FeasibilityOption) =>
    startTransition(async () => {
      setError(null);
      setNotice(null);
      setConfirming(null);
      const keys = keysFor(o);
      const r = await applyOptionAction(
        projectId,
        o.id,
        keys.length === o.changes.length ? undefined : keys
      );
      if (!r.ok || !r.data) return setError(r.error ?? "Could not apply the option");
      setView(r.data.view);
      setPicked({});
      setNotice(`Applied: ${o.title}. The schedule has been recalculated and saved.`);
    });

  const setApprover = (gateId: string, stakeholderId: string) =>
    startTransition(async () => {
      setError(null);
      const r = await setGateApproverAction(projectId, gateId, stakeholderId || null);
      if (!r.ok || !r.data) return setError(r.error ?? "Could not set the approver");
      setView(r.data.view);
    });

  const saveAndContinue = () =>
    startTransition(async () => {
      setError(null);
      const saved = await saveScheduleAction(projectId);
      if (!saved.ok || !saved.data) return setError(saved.error ?? "Could not save the schedule");
      setView(saved.data.view);
      const s = await goToStepAction(projectId, 7);
      if (!s.ok) return setError(s.error ?? "Could not continue");
      router.push(`/projects/${projectId}/wizard/7`);
    });

  const names = useMemo(() => new Map(view.rows.map((r) => [r.id, r])), [view.rows]);

  if (!view.ready)
    return (
      <WizardShell projectId={projectId} step={6} reached={reached}>
        <div className="max-w-xl space-y-4">
          <h2 className="text-xl font-semibold">The schedule is not ready yet</h2>
          <p role="status" data-testid="schedule-not-ready">
            {view.notReadyReason}
          </p>
          <div className="flex gap-3">
            <Button nativeButton={false} render={<Link href={`/projects/${projectId}/wizard/5`} />}>
              Go to the timeline
            </Button>
            <Button
              variant="outline"
              nativeButton={false}
              render={<Link href={`/projects/${projectId}/wizard/3`} />}
            >
              Go to the work breakdown
            </Button>
          </div>
        </div>
      </WizardShell>
    );

  const fits = f!.fits;
  // Two different problems: the preparation is late (red), or it is in time but the contingency does not fully fit (amber).
  const state = feasibilityState(f!);
  const amber = state === "contingency";
  return (
    <WizardShell
      projectId={projectId}
      step={6}
      reached={reached}
      saveSlot={pending ? "Working..." : ""}
    >
      <div className="space-y-8">
        <p className="text-muted-foreground max-w-3xl text-sm">
          Every date below is calculated by the scheduler from your durations, links, calendar and
          buffer. Nothing is placed on a {describeWeekend(view.weekendDays)} day, a public holiday
          or a blackout date. The AI never chooses dates.
        </p>

        <section
          aria-label="Schedule summary"
          className="grid grid-cols-2 gap-3 md:grid-cols-4"
          data-testid="schedule-summary"
        >
          <Stat label="Work starts" value={fmt(f!.startDay)} />
          {view.event ? (
            <>
              <Stat
                label="Go-Live Approval"
                value={view.event.goLiveDate ? fmt(view.event.goLiveDate) : "n/a"}
                tone={state === "late" ? "bad" : "good"}
              />
              <Stat label="Event starts" value={fmt(view.event.start)} />
              {state === "late" ? (
                <Stat
                  label="Preparation finishes after Event Day 1 by"
                  value={days(f!.preparationLateDays)}
                  tone="bad"
                />
              ) : (
                <Stat
                  label="Ready with"
                  value={`${days(f!.spareDays)} to spare${
                    state === "ok" && f!.preparation
                      ? ` (${f!.preparation.availableDays - f!.preparation.neededWithContingencyDays} after contingency)`
                      : ""
                  }`}
                  tone={amber ? "warn" : "good"}
                />
              )}
              <Stat label="Event ends" value={fmt(view.event.finish)} />
              <Stat
                label={`Contingency needs (${view.bufferPct}% of the preparation path)`}
                value={
                  amber
                    ? `${days(f!.contingencyDays)}, short by ${f!.contingencyShortDays}`
                    : days(f!.contingencyDays)
                }
                tone={amber ? "warn" : undefined}
              />
              {f!.preparation && (
                <>
                  <Stat
                    label="Preparation needs"
                    value={`${days(f!.preparation.neededDays)} (${f!.preparation.neededWithContingencyDays} with contingency)`}
                  />
                  <Stat
                    label="Available before Event Day 1"
                    value={days(f!.preparation.availableDays)}
                  />
                </>
              )}
              <SafeStart view={view} />
              <Stat
                label="Calculated finish"
                value={fmt(f!.projectedFinish)}
                tone={state === "late" ? "bad" : amber ? "warn" : "good"}
              />
              <Stat label="Critical path" value={days(f!.criticalPathDays)} />
            </>
          ) : view.mode === "none" ? (
            <>
              <Stat label="Calculated finish" value={fmt(f!.projectedFinish)} tone="good" />
              <Stat label="Critical path" value={days(f!.criticalPathDays)} />
              <Stat label={`Buffer (${view.bufferPct}%)`} value={days(f!.bufferDays)} />
              <Stat label="Plan needs" value={days(f!.requiredDays)} />
            </>
          ) : (
            <>
              <Stat
                label={fits ? "Projected finish" : "Would finish"}
                value={fmt(f!.projectedFinish)}
                tone={fits ? "good" : "bad"}
              />
              <Stat label="Requested finish" value={fmt(f!.requestedFinish)} />
              <SafeStart view={view} />
              <Stat label="Your window" value={days(f!.windowDays)} />
              <Stat label="Critical path" value={days(f!.criticalPathDays)} />
              <Stat label={`Buffer (${view.bufferPct}%)`} value={days(f!.bufferDays)} />
              <Stat label="Plan needs" value={days(f!.requiredDays)} />
              <Stat
                label={fits ? "Slack" : "Over by"}
                value={days(fits ? f!.slackDays : f!.shortfallDays)}
                tone={fits ? "good" : "bad"}
              />
            </>
          )}
        </section>

        {view.startPassed && (
          <p className="text-sm text-amber-700 dark:text-amber-400" data-testid="start-passed">
            {startPassedText(view.startPassed.earliestStart, view.startPassed.countedFrom, fmt)}
          </p>
        )}
        {view.event && f!.preparation && (
          <p className="text-muted-foreground text-sm" data-testid="preparation-count">
            <strong className="text-foreground">{preparationCountText(f!.preparation)}</strong>{" "}
            {PREPARATION_COUNT_EXPLAINED}
          </p>
        )}

        {!fits && (
          <section
            role="alert"
            aria-labelledby="feas-h"
            data-testid={amber ? "contingency-warning" : "feasibility-warning"}
            className={
              amber
                ? "space-y-4 rounded-md border border-amber-300 bg-amber-50 p-4 text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100"
                : "space-y-4 rounded-md border border-red-300 bg-red-50 p-4 text-red-950 dark:border-red-800 dark:bg-red-950/30 dark:text-red-100"
            }
          >
            {view.event && state === "late" && (
              <p
                data-testid="event-at-risk"
                className="rounded-md bg-red-800 p-3 text-base font-semibold text-white"
              >
                {eventAtRiskText(f!.preparationLateDays)}
                {view.event.days.length > 0
                  ? ` Event Day 1 is ${fmt(view.event.days[0])}.`
                  : ""}{" "}
                Event Day 1 and the work it waits for are shown in red on the chart.
              </p>
            )}
            {view.event && amber && (
              <p
                data-testid="contingency-short"
                className="rounded-md bg-amber-700 p-3 text-base font-semibold text-white"
              >
                {contingencyShortText({
                  spareDays: f!.spareDays,
                  neededDays: f!.contingencyDays,
                  shortDays: f!.contingencyShortDays,
                })}
              </p>
            )}
            <div>
              <h2 id="feas-h" className="text-lg font-semibold">
                {view.event
                  ? amber
                    ? "Ready in time, but the contingency does not fully fit"
                    : "This plan is not ready in time for the event"
                  : "This plan does not fit your dates"}
              </h2>
              {view.event ? (
                <p>
                  {amber
                    ? `The preparation finishes before Event Day 1. With the whole contingency the project would finish on ${fmt(f!.projectedFinish)}.`
                    : `Go-Live Approval is planned for ${view.event.goLiveDate ? fmt(view.event.goLiveDate) : "a later date"}, after the event starts on ${fmt(view.event.start)}. At this pace the project finishes on ${fmt(f!.projectedFinish)}.`}
                </p>
              ) : (
                <p>
                  This scope needs ~{f!.requiredDays} working days; your window has {f!.windowDays}.
                  At this pace it finishes on {fmt(f!.projectedFinish)}, {days(f!.shortfallDays)}{" "}
                  after {fmt(f!.requestedFinish)}.
                </p>
              )}
            </div>
            <p className="text-sm">
              Pick a way to resolve it. Each option shows its effect before you apply it.
            </p>
            <ul className="space-y-3" aria-label="Ways to resolve it">
              {view.options.map((o) => {
                const keys = keysFor(o);
                const multi = o.changes.length > 1;
                return (
                  <li
                    key={o.id}
                    data-testid={`option-${o.id}`}
                    className="space-y-2 rounded-md border bg-white p-3 text-slate-900 dark:bg-slate-900 dark:text-slate-100"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-semibold">{o.title}</h3>
                      <Badge variant={o.resolves ? "secondary" : "outline"}>
                        {o.resolves ? "Resolves it" : "Partly resolves it"}
                      </Badge>
                    </div>
                    <p className="text-sm">{o.description}</p>
                    <p className="text-sm font-medium" data-testid={`option-${o.id}-preview`}>
                      {previewText(o, !!view.event)}
                    </p>
                    {o.id !== "extend" && (
                      <ul className="space-y-1 text-sm">
                        {o.changes.map((c) => (
                          <li key={c.key} className="flex items-start gap-2">
                            {multi && canEdit ? (
                              <input
                                type="checkbox"
                                className="mt-1"
                                checked={keys.includes(c.key)}
                                onChange={() => toggleKey(o, c.key)}
                                aria-label={c.label}
                              />
                            ) : (
                              <span aria-hidden>-</span>
                            )}
                            <span>{c.label}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    <p className="text-sm text-amber-800 dark:text-amber-300">Risk: {o.riskNote}</p>
                    {canEdit && (
                      <div className="flex items-center gap-2">
                        {o.id === "defer" && confirming !== o.id ? (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={pending || keys.length === 0}
                            onClick={() => setConfirming(o.id)}
                          >
                            Apply this option
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant={o.id === "defer" ? "destructive" : "default"}
                            disabled={pending || keys.length === 0}
                            onClick={() => apply(o)}
                          >
                            {o.id === "defer"
                              ? `Confirm: delete ${keys.length} activit${keys.length === 1 ? "y" : "ies"} from the plan`
                              : multi && keys.length !== o.changes.length
                                ? `Apply ${keys.length} selected change${keys.length === 1 ? "" : "s"}`
                                : "Apply this option"}
                          </Button>
                        )}
                        {confirming === o.id && (
                          <Button size="sm" variant="ghost" onClick={() => setConfirming(null)}>
                            Cancel
                          </Button>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {notice && (
          <p role="status" className="rounded-md border border-green-600 p-3 text-sm">
            {notice}
          </p>
        )}
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}

        {view.conflicts.length > 0 && (
          <section aria-labelledby="conf-h" className="space-y-2">
            <h2 id="conf-h" className="text-lg font-semibold">
              Conflicts
            </h2>
            <ul className="space-y-1 text-sm" data-testid="conflicts">
              {view.conflicts.map((c, i) => (
                <li
                  key={`${c.kind}-${i}`}
                  className={
                    c.severity === "error"
                      ? "text-red-700 dark:text-red-400"
                      : "text-amber-700 dark:text-amber-400"
                  }
                >
                  {c.severity === "error" ? "Problem: " : "Note: "}
                  {c.message}
                </li>
              ))}
            </ul>
          </section>
        )}

        {view.hasSavedSchedule && view.changes.length > 0 && (
          <section aria-labelledby="chg-h" className="space-y-2">
            <h2 id="chg-h" className="text-lg font-semibold">
              Changes since the last saved schedule ({view.changes.length})
            </h2>
            <ul className="divide-y rounded-md border text-sm" data-testid="schedule-changes">
              {view.changes.slice(0, 25).map((c) => (
                <li key={c.id} className="flex flex-wrap justify-between gap-2 p-2">
                  <span>
                    {c.wbsCode} {names.get(c.id)?.name ?? c.name}
                  </span>
                  <span className="text-muted-foreground">
                    {c.kinds.join(", ").replaceAll("_", " ")}
                    {c.after && c.before && `: ${c.before.finish} to ${c.after.finish}`}
                    {c.finishShiftDays
                      ? ` (${c.finishShiftDays > 0 ? "+" : ""}${c.finishShiftDays} working days)`
                      : ""}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section aria-labelledby="gantt-h" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="gantt-h" className="text-lg font-semibold">
              Schedule
            </h2>
            <div role="group" aria-label="Zoom" className="flex gap-1">
              {(["day", "week", "month"] as const).map((z) => (
                <Button
                  key={z}
                  type="button"
                  size="sm"
                  variant={zoom === z ? "default" : "outline"}
                  aria-pressed={zoom === z}
                  onClick={() => setZoom(z)}
                >
                  {z[0].toUpperCase() + z.slice(1)}
                </Button>
              ))}
            </div>
          </div>
          <ul className="flex flex-wrap gap-4 text-xs" aria-label="Legend">
            {(
              [
                ["Critical path", GANTT_COLORS.critical],
                ...(view.rows.some((r) => r.atRisk)
                  ? ([["At risk (negative float)", GANTT_COLORS.atRisk]] as const)
                  : []),
                ["Other work", GANTT_COLORS.normal],
                ["Group", GANTT_COLORS.summary],
                ["Approval gate", GANTT_COLORS.gate],
                ["Milestone", GANTT_COLORS.milestone],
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
          <GanttChart rows={view.rows} zoom={zoom} eventDays={view.eventDays} />
          <p className="text-muted-foreground text-xs">
            {view.criticalCount} critical activit{view.criticalCount === 1 ? "y" : "ies"} out of{" "}
            {view.activityCount}. Working week: {describeWeekend(view.weekendDays)} off (
            {view.calendarName}); {view.holidayDates.length} holiday or blackout date
            {view.holidayDates.length === 1 ? "" : "s"} are skipped. Bars run from the first to the
            last working day of the work; gates and milestones sit on the last working day before
            them.
          </p>
        </section>

        <section aria-labelledby="gates-h" className="space-y-2">
          <h2 id="gates-h" className="text-lg font-semibold">
            Approval gates and approvers
          </h2>
          {view.stakeholders.length === 0 && (
            <p className="text-muted-foreground text-sm">
              Add stakeholders in the previous step to choose who approves each gate.
            </p>
          )}
          <table className="w-full text-sm" data-testid="gates-table">
            <thead>
              <tr className="text-left">
                <th className="py-2">Gate</th>
                <th>Date</th>
                <th>Buffer before</th>
                <th>Approver</th>
              </tr>
            </thead>
            <tbody>
              {view.gates.map((g) => (
                <tr key={g.id} className="border-t" data-testid="gate-row">
                  <td className="py-2">
                    {g.code} {g.name}
                  </td>
                  <td>{fmt(g.date)}</td>
                  <td>{g.bufferBefore > 0 ? days(g.bufferBefore) : "none"}</td>
                  <td>
                    <select
                      className="rounded border px-2 py-1"
                      aria-label={`Approver for ${g.name}`}
                      value={g.approverStakeholderId ?? ""}
                      disabled={!canEdit || pending || view.stakeholders.length === 0}
                      onChange={(e) => setApprover(g.id, e.target.value)}
                    >
                      <option value="">
                        {g.approverIsDefault ? "No approver" : "No approver chosen"}
                      </option>
                      {view.stakeholders.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                    {g.approverIsDefault && (
                      <span className="text-muted-foreground ml-2 text-xs">suggested</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <div className="flex items-center justify-between">
          <Button
            variant="outline"
            nativeButton={false}
            render={<Link href={`/projects/${projectId}/wizard/5`} />}
          >
            Back
          </Button>
          <div className="flex items-center gap-3">
            {!fits && (
              <span className="text-sm text-red-700 dark:text-red-400">
                The plan does not fit yet
              </span>
            )}
            <Button
              disabled={pending || !canEdit}
              onClick={saveAndContinue}
              data-testid="save-schedule"
            >
              {pending
                ? "Saving..."
                : fits
                  ? "Save schedule and continue"
                  : "Save anyway and continue"}
            </Button>
          </div>
        </div>
      </div>
    </WizardShell>
  );
}
