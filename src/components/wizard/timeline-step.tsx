"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useLabeller } from "@/i18n/labeller";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { goToStepAction } from "@/app/(app)/projects/wizard-actions";
import {
  addBlackoutAction,
  latestSafeStartAction,
  removeBlackoutAction,
  saveTimelineAction,
} from "@/app/(app)/projects/schedule-actions";
import { isEventProjectType } from "@/lib/plan/project-types";
import {
  WorkAxis,
  calendarDaysBetween,
  createCalendar,
  isValidDay,
  isWorkingDay,
  type DurationBasis,
  type LatestSafeStart,
  type SafeStartInfo,
  type TimelineView,
} from "@/lib/scheduler";
import {
  preparationCountText,
  preparationExplained,
  startPassedText,
} from "@/lib/progress/feasibility-text";
import { useAutosave } from "./use-generate";
import { WizardShell } from "./wizard-shell";

/** "Fri" for weekday 5 (0 is Sunday), in the language of the formatter tag. */
const weekdayShort = (tag: string, weekday: number) =>
  // 1 January 2023 was a Sunday.
  new Date(Date.UTC(2023, 0, 1 + weekday)).toLocaleDateString(tag, {
    weekday: "short",
    timeZone: "UTC",
  });

/** Gives the function that words a weekend: "Fri and Sat", or "no weekend". */
export function useDescribeWeekend() {
  const t = useTranslations("wizard.timeline");
  const tag = useLocale();
  return (days: number[]) =>
    days.length === 0
      ? t("noWeekend")
      : days.map((d) => weekdayShort(tag, d)).reduce((a, b) => t("and", { a, b }));
}

const strong = (chunks: ReactNode) => <strong>{chunks}</strong>;

const fmtDate = (day: string, tag: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString(tag, {
    weekday: "short",
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

/** The last day work can start and still be ready in time (asked of the server: it depends on the plan). */
function LatestSafeStartNote({
  safe,
  fmt,
  noFixed,
}: {
  safe: SafeStartInfo | null;
  fmt: (d: string) => string;
  noFixed: boolean;
}) {
  const t = useTranslations("wizard.timeline");
  const L = useLabeller();
  if (noFixed || !safe || safe.withoutContingency.status === "na") return null;
  const { withoutContingency: bare, withContingency: full } = safe;
  const one = (x: LatestSafeStart) =>
    x.status === "ok" && x.day ? fmt(x.day) : t("alreadyTooLate");
  return (
    <div className="space-y-1 rounded-md border p-3 text-sm" data-testid="latest-safe-start">
      <p className={bare.status === "late" ? "text-destructive" : undefined}>
        {t.rich("safeWithout", { day: one(bare), b: strong })}
      </p>
      <p className={bare.status === "late" ? "text-destructive" : undefined}>
        {t.rich("safeWith", { day: bare.status === "late" ? one(bare) : one(full), b: strong })}
      </p>
      {safe.preparation && (
        <p data-testid="preparation-count">
          <strong>{preparationCountText(safe.preparation, L)}</strong>
        </p>
      )}
      {safe.preparation && <p className="text-muted-foreground">{preparationExplained(L)}</p>}
      <p className="text-muted-foreground">{t("safeExplained")}</p>
    </div>
  );
}

export function TimelineStep({
  projectId,
  initial,
  reached,
}: {
  projectId: string;
  initial: TimelineView;
  reached: number;
}) {
  const router = useRouter();
  const t = useTranslations("wizard.timeline");
  const tc = useTranslations("wizard.common");
  const L = useLabeller();
  const tag = useLocale();
  const fmt = (day: string) => fmtDate(day, tag);
  const describeWeekend = useDescribeWeekend();
  const canEdit = initial.canEdit;
  const [start, setStart] = useState(initial.startDate ?? "");
  const [eventStart, setEventStart] = useState(initial.eventStartDate ?? "");
  const [eventFinish, setEventFinish] = useState(initial.eventFinishDate ?? "");
  const [flexible, setFlexible] = useState(initial.eventFlexible);
  const [noFixed, setNoFixed] = useState(initial.noFixedDate);
  // An event runs for one or more days; every other kind of project has one go-live / deadline date.
  const isEvent = isEventProjectType(initial.projectType);

  const [safe, setSafe] = useState<SafeStartInfo | null>(null);
  const [calendarId, setCalendarId] = useState(
    initial.calendarId ?? initial.calendars[0]?.id ?? ""
  );
  const [buffer, setBuffer] = useState(String(initial.bufferPct));
  // Where a fixed date's contingency is held: all of it before Go-Live Approval, or shared out before the approval gates.
  const [beforeGoLive, setBeforeGoLive] = useState(initial.contingencyBeforeGoLive);
  const [basis, setBasis] = useState<DurationBasis>(initial.basis);
  const [bDate, setBDate] = useState("");
  const [bName, setBName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const latest = useRef({
    start,
    eventStart,
    eventFinish,
    flexible,
    noFixed,
    calendarId,
    buffer,
    basis,
    beforeGoLive,
  });
  useEffect(() => {
    latest.current = {
      start,
      eventStart,
      eventFinish,
      flexible,
      noFixed,
      calendarId,
      buffer,
      basis,
      beforeGoLive,
    };
  });

  const autosave = useAutosave(async () => {
    const v = latest.current;
    const bufferPct = Number(v.buffer);
    if (v.buffer.trim() === "" || !Number.isFinite(bufferPct)) throw new Error(t("bufferNumber"));
    const r = await saveTimelineAction(projectId, {
      startDate: v.start || null,
      eventStartDate: v.noFixed ? null : v.eventStart || null,
      // A go-live / deadline date is a single day.
      eventFinishDate: v.noFixed ? null : (isEvent ? v.eventFinish : v.eventStart) || null,
      eventFlexible: v.flexible,
      noFixedDate: v.noFixed,
      // A project made before event dates existed keeps its old finish until the event is entered.
      finishDate: v.eventStart || v.noFixed ? null : initial.finishDate,
      calendarId: v.calendarId || null,
      bufferPct,
      basis: v.basis,
      contingencyBeforeGoLive: v.beforeGoLive,
    });
    if (!r.ok) throw new Error(r.error ?? tc("couldNotSave"));
  });
  const change =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      set(v);
      autosave.schedule();
    };

  // The latest safe start comes from the plan, so it is asked of the server after each save.
  useEffect(() => {
    if (autosave.status === "saving" || autosave.status === "error") return;
    let live = true;
    void latestSafeStartAction(projectId).then((r) => {
      if (live && r.ok && r.data) setSafe(r.data);
    });
    return () => {
      live = false;
    };
  }, [projectId, autosave.status]);

  const calendar = initial.calendars.find((c) => c.id === calendarId) ?? initial.calendars[0];

  // Everything shown below is computed here with the SAME calendar code the scheduler uses.
  const summary = useMemo(() => {
    if (!calendar) return null;
    const holidayDays = [
      ...calendar.holidays.map((h) => h.date),
      ...initial.projectBlackouts.map((b) => b.date),
    ];
    let cal;
    try {
      cal = createCalendar({ weekendDays: calendar.weekendDays, holidays: holidayDays });
    } catch {
      return null;
    }
    const typed = isValidDay(start) ? start : null;
    // Work cannot begin in the past: an earliest start that has passed is counted from today (the scheduler does the same).
    const st = typed && initial.today > typed ? initial.today : typed;
    const startPassed = typed && st && st !== typed ? typed : null;
    const es = isValidDay(eventStart) ? eventStart : null;
    const ef = isEvent ? (isValidDay(eventFinish) ? eventFinish : null) : es;
    const axis = st ? new WorkAxis(cal, st) : null;
    const lastDay = ef ?? es;
    const inWindow =
      st && lastDay
        ? holidayDays.filter(
            (d) =>
              d >= st &&
              d <= lastDay &&
              !calendar.weekendDays.includes(new Date(`${d}T00:00:00Z`).getUTCDay())
          )
        : [];
    return {
      cal,
      startPassed,
      firstDay: axis ? axis.first : null,
      startIsWorking: st ? isWorkingDay(cal, st) : true,
      eventStartIsWorking: es ? isWorkingDay(cal, es) : true,
      // The first working day on or after the event's start: where delivery work is held until.
      deliveryDay: es && axis ? axis.dayAt(axis.indexOnOrAfter(es)) : null,
      // Working days between the earliest start and the event: the time there is to prepare.
      prepDays: es && axis && es >= (st as string) ? axis.indexOnOrAfter(es) : null,
      prepCalendarDays: st && es && es >= st ? calendarDaysBetween(st, es) : null,
      eventDays: es && ef && ef >= es ? calendarDaysBetween(es, ef) + 1 : null,
      holidaysInWindow: new Set(inWindow).size,
      eventOrder: es && ef ? ef >= es : true,
      eventAfterStart: st && es ? es >= st : true,
    };
  }, [calendar, initial.projectBlackouts, initial.today, start, eventStart, eventFinish, isEvent]);

  const bufferNum = Number(buffer);
  const bufferOk =
    buffer.trim() !== "" && Number.isFinite(bufferNum) && bufferNum >= 0 && bufferNum <= 50;
  const canContinue =
    !!start &&
    (noFixed || (!!eventStart && (!isEvent || !!eventFinish))) &&
    (noFixed || summary?.eventOrder !== false) &&
    (noFixed || summary?.eventAfterStart !== false) &&
    bufferOk;

  const addBlackout = () =>
    startTransition(async () => {
      setError(null);
      try {
        await autosave.flush();
      } catch {
        return setError(t("fixBeforeBlackout"));
      }
      const r = await addBlackoutAction(projectId, bDate, bName);
      if (!r.ok) return setError(r.error ?? t("couldNotAddBlackout"));
      setBDate("");
      setBName("");
      router.refresh();
    });
  const removeBlackout = (id: string) =>
    startTransition(async () => {
      setError(null);
      const r = await removeBlackoutAction(projectId, id);
      if (!r.ok) return setError(r.error ?? t("couldNotRemoveBlackout"));
      router.refresh();
    });

  const next = () =>
    startTransition(async () => {
      setError(null);
      try {
        if (canEdit) await autosave.flush();
      } catch {
        return setError(tc("fixAbove"));
      }
      const s = await goToStepAction(projectId, 6);
      if (!s.ok) return setError(s.error ?? tc("couldNotContinue"));
      router.push(`/projects/${projectId}/wizard/6`);
    });

  const status =
    autosave.status === "saving"
      ? tc("saving")
      : autosave.status === "saved"
        ? tc("draftSaved")
        : autosave.status === "error"
          ? tc("notSaved", { error: autosave.error ?? "" })
          : "";

  return (
    <WizardShell projectId={projectId} step={5} reached={reached} saveSlot={status}>
      <div className="max-w-3xl space-y-8">
        <p className="text-muted-foreground text-sm">
          {isEvent ? t("introEvent") : t("introOther")}
        </p>

        <section aria-labelledby="dates-h" className="space-y-3">
          <h2 id="dates-h" className="text-lg font-semibold">
            {t("dates")}
          </h2>
          {initial.finishDate &&
            !initial.eventStartDate &&
            !initial.noFixedDate &&
            !eventStart &&
            !noFixed && (
              <div
                role="alert"
                data-testid="set-dates-prompt"
                className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-100"
              >
                {t.rich(isEvent ? "setDatesEvent" : "setDatesOther", {
                  date: fmt(initial.finishDate),
                  b: strong,
                })}
              </div>
            )}
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t("mustBeReady")}</legend>
            {(
              [
                [false, isEvent ? t("fixedEvent") : t("fixedOther"), t("fixedHint")],
                [true, t("noFixed"), t("noFixedHint")],
              ] as const
            ).map(([value, label, hint]) => (
              <label key={String(value)} className="flex items-start gap-2 text-sm">
                <input
                  type="radio"
                  name="date-mode"
                  className="mt-1"
                  checked={noFixed === value}
                  disabled={!canEdit}
                  onChange={() => change(setNoFixed)(value)}
                />
                <span>
                  {label}
                  <span className="text-muted-foreground block">{hint}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <div
            className={`grid gap-4 ${noFixed ? "sm:grid-cols-1" : isEvent ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}
          >
            <label className="grid gap-1 text-sm">
              {t("earliestStart")}
              <Input
                type="date"
                value={start}
                disabled={!canEdit}
                onChange={(e) => change(setStart)(e.target.value)}
              />
              <span className="text-muted-foreground">{t("earliestStartHelp")}</span>
            </label>
            {!noFixed && isEvent && (
              <>
                <label className="grid gap-1 text-sm">
                  {t("eventStart")}
                  <Input
                    type="date"
                    value={eventStart}
                    disabled={!canEdit}
                    onChange={(e) => change(setEventStart)(e.target.value)}
                  />
                  <span className="text-muted-foreground">{t("eventStartHelp")}</span>
                </label>
                <label className="grid gap-1 text-sm">
                  {t("eventFinish")}
                  <Input
                    type="date"
                    value={eventFinish}
                    disabled={!canEdit}
                    onChange={(e) => change(setEventFinish)(e.target.value)}
                  />
                  <span className="text-muted-foreground">{t("eventFinishHelp")}</span>
                </label>
              </>
            )}
            {!noFixed && !isEvent && (
              <label className="grid gap-1 text-sm">
                {t("goLive")}
                <Input
                  type="date"
                  value={eventStart}
                  disabled={!canEdit}
                  onChange={(e) => {
                    setEventFinish(e.target.value);
                    change(setEventStart)(e.target.value);
                  }}
                />
                <span className="text-muted-foreground">{t("goLiveHelp")}</span>
              </label>
            )}
          </div>
          {!noFixed && (
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-1"
                checked={flexible}
                disabled={!canEdit}
                onChange={(e) => change(setFlexible)(e.target.checked)}
              />
              <span>
                {isEvent ? t("flexibleEvent") : t("flexibleOther")}
                <span className="text-muted-foreground block">{t("flexibleHelp")}</span>
              </span>
            </label>
          )}
          <LatestSafeStartNote safe={safe} fmt={fmt} noFixed={noFixed} />
          {summary && (
            <div className="space-y-1 text-sm" data-testid="timeline-summary" aria-live="polite">
              {noFixed && <p>{t("noDateToMeet")}</p>}
              {!noFixed && summary.eventOrder === false && (
                <p role="alert" className="text-destructive">
                  {t("eventOrder")}
                </p>
              )}
              {!noFixed && summary.eventAfterStart === false && (
                <p role="alert" className="text-destructive">
                  {isEvent ? t("beforeStartEvent") : t("beforeStartOther")}
                </p>
              )}
              {!noFixed && summary.prepDays !== null && (
                <p>
                  {t.rich(isEvent ? "prepEvent" : "prepOther", {
                    days: summary.prepDays,
                    calendarDays: summary.prepCalendarDays ?? 0,
                    skipped:
                      summary.holidaysInWindow > 0
                        ? t("skipped", { n: summary.holidaysInWindow })
                        : "",
                    b: strong,
                  })}
                </p>
              )}
              {!noFixed && isEvent && summary.eventDays !== null && (
                <p>{t.rich("eventRuns", { n: summary.eventDays, b: strong })}</p>
              )}
              {summary.startPassed && (
                <p className="text-amber-700 dark:text-amber-400" data-testid="start-passed">
                  {startPassedText(summary.startPassed, initial.today, fmt, L)}
                </p>
              )}
              {start && !summary.startIsWorking && summary.firstDay && !summary.startPassed && (
                <p className="text-amber-700 dark:text-amber-400">
                  {t("startNotWorking", { day: fmt(start), first: fmt(summary.firstDay) })}
                </p>
              )}
              {!noFixed && eventStart && !summary.eventStartIsWorking && summary.deliveryDay && (
                <p className="text-amber-700 dark:text-amber-400">
                  {t("eventNotWorking", { day: fmt(eventStart), next: fmt(summary.deliveryDay) })}
                </p>
              )}
            </div>
          )}
        </section>

        <section aria-labelledby="cal-h" className="space-y-3">
          <h2 id="cal-h" className="text-lg font-semibold">
            {t("calendarTitle")}
          </h2>
          <label className="grid max-w-sm gap-1 text-sm">
            {t("calendar")}
            <select
              className="rounded border px-2 py-2"
              value={calendarId}
              disabled={!canEdit}
              onChange={(e) => change(setCalendarId)(e.target.value)}
            >
              {initial.calendars.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          {calendar && (
            <p className="text-sm" data-testid="calendar-weekend">
              {t.rich("weekend", { days: describeWeekend(calendar.weekendDays), b: strong })}
            </p>
          )}
          {calendar && calendar.holidays.length > 0 && (
            <details className="rounded-md border p-3 text-sm">
              <summary className="cursor-pointer">
                {t("holidays", { n: calendar.holidays.length })}
              </summary>
              <ul className="mt-2 grid gap-1 sm:grid-cols-2" data-testid="org-holidays">
                {calendar.holidays.map((h) => {
                  const inside =
                    !!start && !!eventFinish && h.date >= start && h.date <= eventFinish;
                  return (
                    <li key={h.id} className={inside ? "font-medium" : "text-muted-foreground"}>
                      {fmt(h.date)}: {h.name}
                      {inside && " " + t("beforeEventEnd")}
                    </li>
                  );
                })}
              </ul>
            </details>
          )}
        </section>

        <section aria-labelledby="blk-h" className="space-y-3">
          <h2 id="blk-h" className="text-lg font-semibold">
            {t("blackouts")}
          </h2>
          <p className="text-muted-foreground text-sm">{t("blackoutsHelp")}</p>
          <ul className="divide-y rounded-md border" data-testid="project-blackouts">
            {initial.projectBlackouts.length === 0 && (
              <li className="text-muted-foreground p-3 text-sm">{t("noBlackouts")}</li>
            )}
            {initial.projectBlackouts.map((b) => (
              <li key={b.id} className="flex items-center justify-between p-3 text-sm">
                <span>
                  {fmt(b.date)}: {b.name}
                </span>
                {canEdit && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={t("removeBlackout", { name: b.name })}
                    disabled={pending}
                    onClick={() => removeBlackout(b.id)}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {canEdit && (
            <div className="flex flex-wrap items-end gap-2">
              <label className="grid gap-1 text-sm">
                {t("date")}
                <Input
                  type="date"
                  value={bDate}
                  onChange={(e) => setBDate(e.target.value)}
                  aria-label={t("blackoutDate")}
                />
              </label>
              <label className="grid gap-1 text-sm">
                {t("reason")}
                <Input
                  value={bName}
                  placeholder={t("reasonPlaceholder")}
                  onChange={(e) => setBName(e.target.value)}
                  aria-label={t("blackoutReason")}
                />
              </label>
              <Button
                type="button"
                variant="outline"
                disabled={pending || !bDate || !bName.trim()}
                onClick={addBlackout}
              >
                {t("addBlackout")}
              </Button>
            </div>
          )}
        </section>

        <section aria-labelledby="buf-h" className="space-y-3">
          <h2 id="buf-h" className="text-lg font-semibold">
            {t("estimates")}
          </h2>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t("scheduleOn")}</legend>
            {(
              [
                ["MOST_LIKELY", t("basisMostLikely"), t("basisMostLikelyHint")],
                ["PERT", t("basisPert"), t("basisPertHint")],
              ] as const
            ).map(([value, label, hint]) => (
              <label key={value} className="flex items-start gap-2 text-sm">
                <input
                  type="radio"
                  name="basis"
                  className="mt-1"
                  checked={basis === value}
                  disabled={!canEdit}
                  onChange={() => change(setBasis)(value)}
                />
                <span>
                  {label}
                  <span className="text-muted-foreground block">{hint}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <label className="grid max-w-xs gap-1 text-sm">
            {t("buffer")}
            <Input
              type="number"
              min={0}
              max={50}
              step={0.5}
              value={buffer}
              disabled={!canEdit}
              onChange={(e) => change(setBuffer)(e.target.value)}
              aria-invalid={!bufferOk}
            />
            <span className="text-muted-foreground" data-testid="buffer-help">
              {/* A fixed date, on a project planned with that rule: the whole contingency is before Go-Live Approval. */}
              {beforeGoLive && !noFixed ? t("bufferHelpGoLive") : t("bufferHelp")}
            </span>
          </label>
          {/* The rule only means something when there is a date to be ready for. */}
          {!noFixed && (
            <fieldset className="space-y-2" data-testid="contingency-rule">
              <legend className="text-sm font-medium">{t("contingencyPlace")}</legend>
              {(
                [
                  [true, t("placeGoLive"), t("placeGoLiveHint")],
                  [false, t("placeGates"), t("placeGatesHint")],
                ] as const
              ).map(([value, label, hint]) => (
                <label key={String(value)} className="flex items-start gap-2 text-sm">
                  <input
                    type="radio"
                    name="contingency-rule"
                    className="mt-1"
                    checked={beforeGoLive === value}
                    disabled={!canEdit}
                    onChange={() => change(setBeforeGoLive)(value)}
                  />
                  <span>
                    {label}
                    <span className="text-muted-foreground block">{hint}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          )}
        </section>

        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
        <div className="flex items-center justify-between">
          <Button
            variant="outline"
            nativeButton={false}
            render={<Link href={`/projects/${projectId}/wizard/4`} />}
          >
            {tc("back")}
          </Button>
          <Button disabled={pending || !canContinue} onClick={next}>
            {pending ? tc("saving") : t("next")}
          </Button>
        </div>
      </div>
    </WizardShell>
  );
}
