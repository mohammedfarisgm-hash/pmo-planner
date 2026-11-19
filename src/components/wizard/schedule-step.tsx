"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useLabeller } from "@/i18n/labeller";
import { countOf } from "@/lib/exports/lang";
import { screenText, screenTextParts } from "@/lib/screen-text";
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
  preparationExplained,
  startPassedText,
  contingencyShortText,
  eventAtRiskText,
  feasibilityState,
  preparationCountText,
} from "@/lib/progress/feasibility-text";
import { useDescribeWeekend } from "./timeline-step";
import { WizardShell } from "./wizard-shell";

const fmtDate = (day: string, tag: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString(tag, {
    weekday: "short",
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

/** A translator of this screen's messages, and the two formatters every sentence here needs. */
type Translate = (key: string, values?: Record<string, string | number>) => string;
interface Words {
  t: Translate;
  /** A calendar day, for a reader. */
  fmt: (day: string) => string;
  /** "3 working days", in the person's language. */
  days: (n: number) => string;
}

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

function previewText(o: FeasibilityOption, hasEvent: boolean, { t, fmt, days }: Words): string {
  const p = o.preview;
  if (o.id === "extend" && hasEvent) return t("previewEventMoves");
  if (o.id === "start_earlier")
    return t("previewStart", {
      date: fmt(o.changes[0].kind === "startDate" ? o.changes[0].to : p.finishDay),
    });
  if (o.id === "extend") return t("previewExtend", { date: fmt(p.finishDay) });
  if (p.fits)
    return t("previewFits", {
      date: fmt(p.projectedFinish),
      spare: p.slackDays > 0 ? t("previewSpare", { days: days(p.slackDays) }) : "",
    });
  return t("previewShort", {
    saved: days(p.savedDays),
    short: days(p.shortfallDays),
    date: fmt(p.projectedFinish),
  });
}

/** One latest-safe-start date, in words. */
function safeStartText(s: LatestSafeStart, { t, fmt }: Words, na: string): string {
  if (s.status === "late") return t("alreadyTooLate");
  if (s.status === "ok" && s.day)
    return s.beforeEarliest ? t("beforeEarliest", { day: fmt(s.day) }) : fmt(s.day);
  return na;
}

/** The last working day work can start and still be ready in time: with no contingency, and with all of it. */
function SafeStart({ view, words, na }: { view: ScheduleView; words: Words; na: string }) {
  const { t } = words;
  const { withoutContingency: bare, withContingency: full } = view.latestSafeStart;
  if (bare.status === "na") return null;
  return (
    <>
      <Stat
        label={t("safeWithout")}
        value={safeStartText(bare, words, na)}
        tone={bare.status === "late" ? "bad" : undefined}
      />
      <Stat
        label={t("safeWith")}
        value={
          bare.status === "late"
            ? safeStartText(bare, words, na)
            : full.status === "late"
              ? t("notWithinYear")
              : safeStartText(full, words, na)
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
  const t = useTranslations("wizard.schedule");
  const tc = useTranslations("wizard.common");
  const L = useLabeller();
  const tag = useLocale();
  const describeWeekend = useDescribeWeekend();
  const fmt = (day: string) => fmtDate(day, tag);
  const days = (n: number) => countOf(L, n, "working day");
  const words: Words = { t, fmt, days };
  const na = tc("na");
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
      if (!r.ok || !r.data) return setError(r.error ?? t("couldNotApply"));
      setView(r.data.view);
      setPicked({});
      setNotice(t("applied", { title: screenText(o.title, L) }));
    });

  const setApprover = (gateId: string, stakeholderId: string) =>
    startTransition(async () => {
      setError(null);
      const r = await setGateApproverAction(projectId, gateId, stakeholderId || null);
      if (!r.ok || !r.data) return setError(r.error ?? t("couldNotSetApprover"));
      setView(r.data.view);
    });

  const saveAndContinue = () =>
    startTransition(async () => {
      setError(null);
      const saved = await saveScheduleAction(projectId);
      if (!saved.ok || !saved.data) return setError(saved.error ?? t("couldNotSaveSchedule"));
      setView(saved.data.view);
      const s = await goToStepAction(projectId, 7);
      if (!s.ok) return setError(s.error ?? tc("couldNotContinue"));
      router.push(`/projects/${projectId}/wizard/7`);
    });

  const names = useMemo(() => new Map(view.rows.map((r) => [r.id, r])), [view.rows]);
  // The chart's tooltip line is written by the server in English: say it in the reader's language.
  const chartRows = useMemo(
    () => view.rows.map((r) => (r.detail ? { ...r, detail: screenTextParts(r.detail, L) } : r)),
    [view.rows, L]
  );

  if (!view.ready)
    return (
      <WizardShell projectId={projectId} step={6} reached={reached}>
        <div className="max-w-xl space-y-4">
          <h2 className="text-xl font-semibold">{t("notReady")}</h2>
          <p role="status" data-testid="schedule-not-ready">
            {screenText(view.notReadyReason ?? "", L)}
          </p>
          <div className="flex gap-3">
            <Button nativeButton={false} render={<Link href={`/projects/${projectId}/wizard/5`} />}>
              {t("goTimeline")}
            </Button>
            <Button
              variant="outline"
              nativeButton={false}
              render={<Link href={`/projects/${projectId}/wizard/3`} />}
            >
              {t("goWbs")}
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
      saveSlot={pending ? tc("working") : ""}
    >
      <div className="space-y-8">
        <p className="text-muted-foreground max-w-3xl text-sm">
          {t("intro", { weekend: describeWeekend(view.weekendDays) })}
        </p>

        <section
          aria-label={t("summary")}
          className="grid grid-cols-2 gap-3 md:grid-cols-4"
          data-testid="schedule-summary"
        >
          <Stat label={t("workStarts")} value={fmt(f!.startDay)} />
          {view.event ? (
            <>
              <Stat
                label={t("goLiveApproval")}
                value={view.event.goLiveDate ? fmt(view.event.goLiveDate) : na}
                tone={state === "late" ? "bad" : "good"}
              />
              <Stat label={t("eventStarts")} value={fmt(view.event.start)} />
              {state === "late" ? (
                <Stat label={t("prepLateBy")} value={days(f!.preparationLateDays)} tone="bad" />
              ) : (
                <Stat
                  label={t("readyWith")}
                  value={
                    t("toSpare", { days: days(f!.spareDays) }) +
                    (state === "ok" && f!.preparation
                      ? " " +
                        t("afterContingency", {
                          n:
                            f!.preparation.availableDays - f!.preparation.neededWithContingencyDays,
                        })
                      : "")
                  }
                  tone={amber ? "warn" : "good"}
                />
              )}
              <Stat label={t("eventEnds")} value={fmt(view.event.finish)} />
              <Stat
                label={t("contingencyNeeds", { pct: view.bufferPct })}
                value={
                  amber
                    ? t("shortBy", { days: days(f!.contingencyDays), n: f!.contingencyShortDays })
                    : days(f!.contingencyDays)
                }
                tone={amber ? "warn" : undefined}
              />
              {f!.preparation && (
                <>
                  <Stat
                    label={t("prepNeeds")}
                    value={t("withContingency", {
                      days: days(f!.preparation.neededDays),
                      n: f!.preparation.neededWithContingencyDays,
                    })}
                  />
                  <Stat label={t("availableBefore")} value={days(f!.preparation.availableDays)} />
                </>
              )}
              <SafeStart view={view} words={words} na={na} />
              <Stat
                label={t("calculatedFinish")}
                value={fmt(f!.projectedFinish)}
                tone={state === "late" ? "bad" : amber ? "warn" : "good"}
              />
              <Stat label={t("criticalPath")} value={days(f!.criticalPathDays)} />
            </>
          ) : view.mode === "none" ? (
            <>
              <Stat label={t("calculatedFinish")} value={fmt(f!.projectedFinish)} tone="good" />
              <Stat label={t("criticalPath")} value={days(f!.criticalPathDays)} />
              <Stat label={t("bufferPct", { pct: view.bufferPct })} value={days(f!.bufferDays)} />
              <Stat label={t("planNeeds")} value={days(f!.requiredDays)} />
            </>
          ) : (
            <>
              <Stat
                label={fits ? t("projectedFinish") : t("wouldFinish")}
                value={fmt(f!.projectedFinish)}
                tone={fits ? "good" : "bad"}
              />
              <Stat label={t("requestedFinish")} value={fmt(f!.requestedFinish)} />
              <SafeStart view={view} words={words} na={na} />
              <Stat label={t("yourWindow")} value={days(f!.windowDays)} />
              <Stat label={t("criticalPath")} value={days(f!.criticalPathDays)} />
              <Stat label={t("bufferPct", { pct: view.bufferPct })} value={days(f!.bufferDays)} />
              <Stat label={t("planNeeds")} value={days(f!.requiredDays)} />
              <Stat
                label={fits ? t("slack") : t("overBy")}
                value={days(fits ? f!.slackDays : f!.shortfallDays)}
                tone={fits ? "good" : "bad"}
              />
            </>
          )}
        </section>

        {view.startPassed && (
          <p className="text-sm text-amber-700 dark:text-amber-400" data-testid="start-passed">
            {startPassedText(view.startPassed.earliestStart, view.startPassed.countedFrom, fmt, L)}
          </p>
        )}
        {view.event && f!.preparation && (
          <p className="text-muted-foreground text-sm" data-testid="preparation-count">
            <strong className="text-foreground">{preparationCountText(f!.preparation, L)}</strong>{" "}
            {preparationExplained(L)}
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
                {eventAtRiskText(f!.preparationLateDays, L)}
                {view.event.days.length > 0
                  ? " " + t("eventDayOne", { date: fmt(view.event.days[0]) })
                  : ""}{" "}
                {t("shownInRed")}
              </p>
            )}
            {view.event && amber && (
              <p
                data-testid="contingency-short"
                className="rounded-md bg-amber-700 p-3 text-base font-semibold text-white"
              >
                {contingencyShortText(
                  {
                    spareDays: f!.spareDays,
                    neededDays: f!.contingencyDays,
                    shortDays: f!.contingencyShortDays,
                  },
                  L
                )}
              </p>
            )}
            <div>
              <h2 id="feas-h" className="text-lg font-semibold">
                {view.event ? (amber ? t("amberTitle") : t("lateTitle")) : t("noFitTitle")}
              </h2>
              {view.event ? (
                <p>
                  {amber
                    ? t("amberBody", { date: fmt(f!.projectedFinish) })
                    : t("lateBody", {
                        goLive: view.event.goLiveDate
                          ? fmt(view.event.goLiveDate)
                          : t("aLaterDate"),
                        start: fmt(view.event.start),
                        finish: fmt(f!.projectedFinish),
                      })}
                </p>
              ) : (
                <p>
                  {t("noFitBody", {
                    required: f!.requiredDays,
                    window: f!.windowDays,
                    finish: fmt(f!.projectedFinish),
                    late: days(f!.shortfallDays),
                    requested: fmt(f!.requestedFinish),
                  })}
                </p>
              )}
            </div>
            <p className="text-sm">{t("pick")}</p>
            <ul className="space-y-3" aria-label={t("ways")}>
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
                      <h3 className="font-semibold">{screenText(o.title, L)}</h3>
                      <Badge variant={o.resolves ? "secondary" : "outline"}>
                        {o.resolves ? t("resolves") : t("partly")}
                      </Badge>
                    </div>
                    <p className="text-sm">{screenText(o.description, L)}</p>
                    <p className="text-sm font-medium" data-testid={`option-${o.id}-preview`}>
                      {previewText(o, !!view.event, words)}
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
                                aria-label={screenText(c.label, L)}
                              />
                            ) : (
                              <span aria-hidden>-</span>
                            )}
                            <span>{screenText(c.label, L)}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    <p className="text-sm text-amber-800 dark:text-amber-300">
                      {t("risk", { note: screenText(o.riskNote, L) })}
                    </p>
                    {canEdit && (
                      <div className="flex items-center gap-2">
                        {o.id === "defer" && confirming !== o.id ? (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={pending || keys.length === 0}
                            onClick={() => setConfirming(o.id)}
                          >
                            {t("apply")}
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant={o.id === "defer" ? "destructive" : "default"}
                            disabled={pending || keys.length === 0}
                            onClick={() => apply(o)}
                          >
                            {o.id === "defer"
                              ? t("confirmDelete", { n: keys.length })
                              : multi && keys.length !== o.changes.length
                                ? t("applySelected", { n: keys.length })
                                : t("apply")}
                          </Button>
                        )}
                        {confirming === o.id && (
                          <Button size="sm" variant="ghost" onClick={() => setConfirming(null)}>
                            {tc("cancel")}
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
              {t("conflicts")}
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
                  {t(c.severity === "error" ? "problem" : "note", {
                    message: screenText(c.message, L),
                  })}
                </li>
              ))}
            </ul>
          </section>
        )}

        {view.hasSavedSchedule && view.changes.length > 0 && (
          <section aria-labelledby="chg-h" className="space-y-2">
            <h2 id="chg-h" className="text-lg font-semibold">
              {t("changes", { n: view.changes.length })}
            </h2>
            <ul className="divide-y rounded-md border text-sm" data-testid="schedule-changes">
              {view.changes.slice(0, 25).map((c) => (
                <li key={c.id} className="flex flex-wrap justify-between gap-2 p-2">
                  <span>
                    {c.wbsCode} {names.get(c.id)?.name ?? c.name}
                  </span>
                  <span className="text-muted-foreground">
                    {c.kinds.map((k) => t(`kinds.${k}`)).join(tc("listSeparator"))}
                    {c.after &&
                      c.before &&
                      t("finishChange", { before: c.before.finish, after: c.after.finish })}
                    {c.finishShiftDays
                      ? " " +
                        t("shift", {
                          shift: `${c.finishShiftDays > 0 ? "+" : ""}${c.finishShiftDays}`,
                        })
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
              {t("title")}
            </h2>
            <div role="group" aria-label={t("zoom")} className="flex gap-1">
              {(["day", "week", "month"] as const).map((z) => (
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
          </div>
          <ul className="flex flex-wrap gap-4 text-xs" aria-label={t("legend")}>
            {(
              [
                [t("legendCritical"), GANTT_COLORS.critical],
                ...(view.rows.some((r) => r.atRisk)
                  ? ([[t("legendAtRisk"), GANTT_COLORS.atRisk]] as const)
                  : []),
                [t("legendOther"), GANTT_COLORS.normal],
                [t("legendGroup"), GANTT_COLORS.summary],
                [t("legendGate"), GANTT_COLORS.gate],
                [t("legendMilestone"), GANTT_COLORS.milestone],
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
          <GanttChart rows={chartRows} zoom={zoom} eventDays={view.eventDays} />
          <p className="text-muted-foreground text-xs">
            {t("chartNote", {
              critical: view.criticalCount,
              total: view.activityCount,
              weekend: describeWeekend(view.weekendDays),
              calendar: view.calendarName,
              holidays: view.holidayDates.length,
            })}
          </p>
        </section>

        <section aria-labelledby="gates-h" className="space-y-2">
          <h2 id="gates-h" className="text-lg font-semibold">
            {t("gatesTitle")}
          </h2>
          {view.stakeholders.length === 0 && (
            <p className="text-muted-foreground text-sm">{t("addStakeholdersFirst")}</p>
          )}
          <table className="w-full text-sm" data-testid="gates-table">
            <thead>
              <tr className="text-start">
                <th className="py-2">{t("gate")}</th>
                <th>{t("date")}</th>
                <th>{t("bufferBefore")}</th>
                <th>{t("approver")}</th>
              </tr>
            </thead>
            <tbody>
              {view.gates.map((g) => (
                <tr key={g.id} className="border-t" data-testid="gate-row">
                  <td className="py-2">
                    {g.code} {g.name}
                  </td>
                  <td>{fmt(g.date)}</td>
                  <td>{g.bufferBefore > 0 ? days(g.bufferBefore) : t("none")}</td>
                  <td>
                    <select
                      className="rounded border px-2 py-1"
                      aria-label={t("approverFor", { name: g.name })}
                      value={g.approverStakeholderId ?? ""}
                      disabled={!canEdit || pending || view.stakeholders.length === 0}
                      onChange={(e) => setApprover(g.id, e.target.value)}
                    >
                      <option value="">
                        {g.approverIsDefault ? t("noApprover") : t("noApproverChosen")}
                      </option>
                      {view.stakeholders.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                    {g.approverIsDefault && (
                      <span className="text-muted-foreground ms-2 text-xs">{t("suggested")}</span>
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
            {tc("back")}
          </Button>
          <div className="flex items-center gap-3">
            {!fits && (
              <span className="text-sm text-red-700 dark:text-red-400">{t("doesNotFitYet")}</span>
            )}
            <Button
              disabled={pending || !canEdit}
              onClick={saveAndContinue}
              data-testid="save-schedule"
            >
              {pending ? tc("saving") : fits ? t("saveContinue") : t("saveAnyway")}
            </Button>
          </div>
        </div>
      </div>
    </WizardShell>
  );
}
