"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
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
  PREPARATION_COUNT_EXPLAINED,
  preparationCountText,
  startPassedText,
} from "@/lib/progress/feasibility-text";
import { useAutosave } from "./use-generate";
import { WizardShell } from "./wizard-shell";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export const describeWeekend = (days: number[]) =>
  days.length === 0 ? "no weekend" : days.map((d) => WEEKDAYS[d].slice(0, 3)).join(" and ");

const fmt = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", {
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
  if (noFixed || !safe || safe.withoutContingency.status === "na") return null;
  const { withoutContingency: bare, withContingency: full } = safe;
  const one = (x: LatestSafeStart) =>
    x.status === "ok" && x.day ? fmt(x.day) : "already too late";
  return (
    <div className="space-y-1 rounded-md border p-3 text-sm" data-testid="latest-safe-start">
      <p className={bare.status === "late" ? "text-destructive" : undefined}>
        Latest safe start, without contingency: <strong>{one(bare)}</strong>.
      </p>
      <p className={bare.status === "late" ? "text-destructive" : undefined}>
        Latest safe start, with full contingency:{" "}
        <strong>{bare.status === "late" ? one(bare) : one(full)}</strong>.
      </p>
      {safe.preparation && (
        <p data-testid="preparation-count">
          <strong>{preparationCountText(safe.preparation)}</strong>
        </p>
      )}
      {safe.preparation && <p className="text-muted-foreground">{PREPARATION_COUNT_EXPLAINED}</p>}
      <p className="text-muted-foreground">
        Starting after the first date leaves the event at risk; starting after the second leaves
        less contingency than planned.
      </p>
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
  const canEdit = initial.canEdit;
  const [start, setStart] = useState(initial.startDate ?? "");
  const [eventStart, setEventStart] = useState(initial.eventStartDate ?? "");
  const [eventFinish, setEventFinish] = useState(initial.eventFinishDate ?? "");
  const [flexible, setFlexible] = useState(initial.eventFlexible);
  const [noFixed, setNoFixed] = useState(initial.noFixedDate);
  // An event runs for one or more days; every other kind of project has one go-live / deadline date.
  const isEvent = isEventProjectType(initial.projectType);
  const noun = isEvent ? "event" : "go-live / deadline date";
  const [safe, setSafe] = useState<SafeStartInfo | null>(null);
  const [calendarId, setCalendarId] = useState(
    initial.calendarId ?? initial.calendars[0]?.id ?? ""
  );
  const [buffer, setBuffer] = useState(String(initial.bufferPct));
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
    };
  });

  const autosave = useAutosave(async () => {
    const v = latest.current;
    const bufferPct = Number(v.buffer);
    if (v.buffer.trim() === "" || !Number.isFinite(bufferPct))
      throw new Error("Enter the buffer as a number");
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
    });
    if (!r.ok) throw new Error(r.error ?? "Could not save");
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
        return setError("Fix the problem above before adding a blackout.");
      }
      const r = await addBlackoutAction(projectId, bDate, bName);
      if (!r.ok) return setError(r.error ?? "Could not add the blackout");
      setBDate("");
      setBName("");
      router.refresh();
    });
  const removeBlackout = (id: string) =>
    startTransition(async () => {
      setError(null);
      const r = await removeBlackoutAction(projectId, id);
      if (!r.ok) return setError(r.error ?? "Could not remove the blackout");
      router.refresh();
    });

  const next = () =>
    startTransition(async () => {
      setError(null);
      try {
        if (canEdit) await autosave.flush();
      } catch {
        return setError("Fix the problems above before continuing.");
      }
      const s = await goToStepAction(projectId, 6);
      if (!s.ok) return setError(s.error ?? "Could not continue");
      router.push(`/projects/${projectId}/wizard/6`);
    });

  const status =
    autosave.status === "saving"
      ? "Saving..."
      : autosave.status === "saved"
        ? "Draft saved"
        : autosave.status === "error"
          ? `Not saved: ${autosave.error}`
          : "";

  return (
    <WizardShell projectId={projectId} step={5} reached={reached} saveSlot={status}>
      <div className="max-w-3xl space-y-8">
        <p className="text-muted-foreground text-sm">
          Tell us the earliest day you can start, and when the {isEvent ? "event" : "go-live"}{" "}
          happens. You do not need to know how long the work will take: the schedule is worked out
          from your plan, and the project&apos;s finish follows from it. The scheduler only ever
          uses working days: weekends, public holidays and blackout dates are skipped.
        </p>

        <section aria-labelledby="dates-h" className="space-y-3">
          <h2 id="dates-h" className="text-lg font-semibold">
            Dates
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
                <strong>
                  {isEvent ? "Set your event dates." : "Set your go-live / deadline date."}
                </strong>{" "}
                This project was made before {isEvent ? "event dates" : "that date"} existed and
                only has an old finish date ({fmt(initial.finishDate)}). Enter{" "}
                {isEvent ? "the start and finish of the event" : "the date"} below, or choose
                &quot;No fixed date&quot;, so the plan can be checked against what it has to be
                ready for.
                {isEvent && " An event project cannot be baselined without one of the two."}
              </div>
            )}
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">
              Is there a date the project must be ready for?
            </legend>
            {(
              [
                [
                  false,
                  isEvent
                    ? "Yes, the event has fixed dates"
                    : "Yes, there is a go-live / deadline date",
                  "The plan is checked against that date, and you are told how much time there is to spare.",
                ],
                [
                  true,
                  "No fixed date",
                  "Schedule forward from the earliest start and calculate the finish.",
                ],
              ] as const
            ).map(([value, label, hint]) => (
              <label key={label} className="flex items-start gap-2 text-sm">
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
              Earliest day you can start working on the project
              <Input
                type="date"
                value={start}
                disabled={!canEdit}
                onChange={(e) => change(setStart)(e.target.value)}
              />
              <span className="text-muted-foreground">
                The first day the team could begin planning and preparing.
              </span>
            </label>
            {!noFixed && isEvent && (
              <>
                <label className="grid gap-1 text-sm">
                  Event start date
                  <Input
                    type="date"
                    value={eventStart}
                    disabled={!canEdit}
                    onChange={(e) => change(setEventStart)(e.target.value)}
                  />
                  <span className="text-muted-foreground">
                    The first day of the event. Everything must be ready by then.
                  </span>
                </label>
                <label className="grid gap-1 text-sm">
                  Event finish date
                  <Input
                    type="date"
                    value={eventFinish}
                    disabled={!canEdit}
                    onChange={(e) => change(setEventFinish)(e.target.value)}
                  />
                  <span className="text-muted-foreground">
                    The last day of the event (the same day for a one-day event). The event may run
                    on a Friday, a Saturday or a holiday.
                  </span>
                </label>
              </>
            )}
            {!noFixed && !isEvent && (
              <label className="grid gap-1 text-sm">
                Go-live / deadline date
                <Input
                  type="date"
                  value={eventStart}
                  disabled={!canEdit}
                  onChange={(e) => {
                    setEventFinish(e.target.value);
                    change(setEventStart)(e.target.value);
                  }}
                />
                <span className="text-muted-foreground">
                  The day the result goes live, or the deadline. Everything must be ready by then.
                </span>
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
                {isEvent ? "Event date is flexible" : "Go-live / deadline date is flexible"}
                <span className="text-muted-foreground block">
                  Only when ticked is moving the date offered as a way out when the plan is too
                  late. Left unticked, the date is fixed and the plan has to fit it.
                </span>
              </span>
            </label>
          )}
          <LatestSafeStartNote safe={safe} fmt={fmt} noFixed={noFixed} />
          {summary && (
            <div className="space-y-1 text-sm" data-testid="timeline-summary" aria-live="polite">
              {noFixed && (
                <p>
                  There is no date to meet: the schedule runs forward from your earliest start and
                  the finish is calculated from the plan.
                </p>
              )}
              {!noFixed && summary.eventOrder === false && (
                <p role="alert" className="text-destructive">
                  The event cannot finish before it starts.
                </p>
              )}
              {!noFixed && summary.eventAfterStart === false && (
                <p role="alert" className="text-destructive">
                  The {noun} cannot {isEvent ? "start" : "be"} before the earliest day you can start
                  working.
                </p>
              )}
              {!noFixed && summary.prepDays !== null && (
                <p>
                  <strong>{summary.prepDays} working days</strong> to prepare between your earliest
                  start and the {noun} ({summary.prepCalendarDays} calendar days)
                  {summary.holidaysInWindow > 0 &&
                    `, after skipping ${summary.holidaysInWindow} holiday or blackout day${summary.holidaysInWindow === 1 ? "" : "s"}`}
                  . The next step shows whether your plan fits in them.
                </p>
              )}
              {!noFixed && isEvent && summary.eventDays !== null && (
                <p>
                  The event runs <strong>{summary.eventDays}</strong> calendar day
                  {summary.eventDays === 1 ? "" : "s"}. Each day becomes its own activity, held to
                  that day.
                </p>
              )}
              {summary.startPassed && (
                <p className="text-amber-700 dark:text-amber-400" data-testid="start-passed">
                  {startPassedText(summary.startPassed, initial.today, fmt)}
                </p>
              )}
              {start && !summary.startIsWorking && summary.firstDay && !summary.startPassed && (
                <p className="text-amber-700 dark:text-amber-400">
                  {fmt(start)} is not a working day, so work will begin on {fmt(summary.firstDay)}.
                </p>
              )}
              {!noFixed && eventStart && !summary.eventStartIsWorking && summary.deliveryDay && (
                <p className="text-amber-700 dark:text-amber-400">
                  {fmt(eventStart)} is not a working day. The activities that run on the
                  event&apos;s own days stay on their days; all other work that follows the event
                  starts on {fmt(summary.deliveryDay)}, the first working day after it.
                </p>
              )}
            </div>
          )}
        </section>

        <section aria-labelledby="cal-h" className="space-y-3">
          <h2 id="cal-h" className="text-lg font-semibold">
            Working calendar
          </h2>
          <label className="grid max-w-sm gap-1 text-sm">
            Calendar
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
              Weekend: <strong>{describeWeekend(calendar.weekendDays)}</strong>. Calendars and
              public holidays are managed by your Org Admin.
            </p>
          )}
          {calendar && calendar.holidays.length > 0 && (
            <details className="rounded-md border p-3 text-sm">
              <summary className="cursor-pointer">
                Public holidays and blackouts on this calendar ({calendar.holidays.length})
              </summary>
              <ul className="mt-2 grid gap-1 sm:grid-cols-2" data-testid="org-holidays">
                {calendar.holidays.map((h) => {
                  const inside =
                    !!start && !!eventFinish && h.date >= start && h.date <= eventFinish;
                  return (
                    <li key={h.id} className={inside ? "font-medium" : "text-muted-foreground"}>
                      {fmt(h.date)}: {h.name}
                      {inside && " (before the end of the event)"}
                    </li>
                  );
                })}
              </ul>
            </details>
          )}
        </section>

        <section aria-labelledby="blk-h" className="space-y-3">
          <h2 id="blk-h" className="text-lg font-semibold">
            Blackout dates for this project
          </h2>
          <p className="text-muted-foreground text-sm">
            Days nothing should be scheduled on, such as a venue closure or a company shutdown.
          </p>
          <ul className="divide-y rounded-md border" data-testid="project-blackouts">
            {initial.projectBlackouts.length === 0 && (
              <li className="text-muted-foreground p-3 text-sm">
                No project-specific blackout dates.
              </li>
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
                    aria-label={`Remove blackout ${b.name}`}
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
                Date
                <Input
                  type="date"
                  value={bDate}
                  onChange={(e) => setBDate(e.target.value)}
                  aria-label="Blackout date"
                />
              </label>
              <label className="grid gap-1 text-sm">
                Reason
                <Input
                  value={bName}
                  placeholder="e.g. Venue closed"
                  onChange={(e) => setBName(e.target.value)}
                  aria-label="Blackout reason"
                />
              </label>
              <Button
                type="button"
                variant="outline"
                disabled={pending || !bDate || !bName.trim()}
                onClick={addBlackout}
              >
                Add blackout
              </Button>
            </div>
          )}
        </section>

        <section aria-labelledby="buf-h" className="space-y-3">
          <h2 id="buf-h" className="text-lg font-semibold">
            Estimates and buffer
          </h2>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Schedule on</legend>
            {(
              [
                [
                  "MOST_LIKELY",
                  "Most likely durations",
                  "Uses each activity's most likely estimate.",
                ],
                [
                  "PERT",
                  "PERT expected durations",
                  "Uses (optimistic + 4 x most likely + pessimistic) / 6, which allows for risk.",
                ],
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
            Project buffer (% of the critical path)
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
            <span className="text-muted-foreground">
              Contingency time, placed before the approval gates. Default 10%.
            </span>
          </label>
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
            Back
          </Button>
          <Button disabled={pending || !canContinue} onClick={next}>
            {pending ? "Saving..." : "Next: schedule"}
          </Button>
        </div>
      </div>
    </WizardShell>
  );
}
