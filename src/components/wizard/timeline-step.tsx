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
  removeBlackoutAction,
  saveTimelineAction,
} from "@/app/(app)/projects/schedule-actions";
import {
  WorkAxis,
  calendarDaysBetween,
  createCalendar,
  isValidDay,
  isWorkingDay,
  workingDaysInclusive,
  type DurationBasis,
  type TimelineView,
} from "@/lib/scheduler";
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
  const [finish, setFinish] = useState(initial.finishDate ?? "");
  const [calendarId, setCalendarId] = useState(
    initial.calendarId ?? initial.calendars[0]?.id ?? ""
  );
  const [buffer, setBuffer] = useState(String(initial.bufferPct));
  const [basis, setBasis] = useState<DurationBasis>(initial.basis);
  const [bDate, setBDate] = useState("");
  const [bName, setBName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const latest = useRef({ start, finish, calendarId, buffer, basis });
  useEffect(() => {
    latest.current = { start, finish, calendarId, buffer, basis };
  });

  const autosave = useAutosave(async () => {
    const v = latest.current;
    const bufferPct = Number(v.buffer);
    if (v.buffer.trim() === "" || !Number.isFinite(bufferPct))
      throw new Error("Enter the buffer as a number");
    const r = await saveTimelineAction(projectId, {
      startDate: v.start || null,
      finishDate: v.finish || null,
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
    const s = isValidDay(start) ? start : null;
    const f = isValidDay(finish) ? finish : null;
    const inWindow =
      s && f
        ? holidayDays.filter(
            (d) =>
              d >= s &&
              d <= f &&
              !calendar.weekendDays.includes(new Date(`${d}T00:00:00Z`).getUTCDay())
          )
        : [];
    return {
      cal,
      firstDay: s ? new WorkAxis(cal, s).first : null,
      startIsWorking: s ? isWorkingDay(cal, s) : true,
      finishIsWorking: f ? isWorkingDay(cal, f) : true,
      windowDays: s && f ? workingDaysInclusive(cal, s, f) : null,
      calendarDays: s && f ? calendarDaysBetween(s, f) + 1 : null,
      holidaysInWindow: new Set(inWindow).size,
      order: s && f ? f >= s : true,
    };
  }, [calendar, initial.projectBlackouts, start, finish]);

  const bufferNum = Number(buffer);
  const bufferOk =
    buffer.trim() !== "" && Number.isFinite(bufferNum) && bufferNum >= 0 && bufferNum <= 50;
  const canContinue = !!start && !!finish && summary?.order !== false && bufferOk;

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
          Choose the window the project must fit in and the working calendar. The scheduler only
          ever uses working days: weekends, public holidays and blackout dates are skipped.
        </p>

        <section aria-labelledby="dates-h" className="space-y-3">
          <h2 id="dates-h" className="text-lg font-semibold">
            Dates
          </h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="grid gap-1 text-sm">
              Start date
              <Input
                type="date"
                value={start}
                disabled={!canEdit}
                onChange={(e) => change(setStart)(e.target.value)}
              />
            </label>
            <label className="grid gap-1 text-sm">
              Finish date
              <Input
                type="date"
                value={finish}
                disabled={!canEdit}
                onChange={(e) => change(setFinish)(e.target.value)}
              />
            </label>
          </div>
          {summary && (
            <div className="space-y-1 text-sm" data-testid="timeline-summary" aria-live="polite">
              {summary.order === false && (
                <p role="alert" className="text-destructive">
                  The finish date must be on or after the start date.
                </p>
              )}
              {summary.windowDays !== null && summary.order && (
                <p>
                  <strong>{summary.windowDays} working days</strong> between the start and the
                  finish ({summary.calendarDays} calendar days)
                  {summary.holidaysInWindow > 0 &&
                    `, after skipping ${summary.holidaysInWindow} holiday or blackout day${summary.holidaysInWindow === 1 ? "" : "s"}`}
                  .
                </p>
              )}
              {start && !summary.startIsWorking && summary.firstDay && (
                <p className="text-amber-700 dark:text-amber-400">
                  {fmt(start)} is not a working day, so work will begin on {fmt(summary.firstDay)}.
                </p>
              )}
              {finish && !summary.finishIsWorking && (
                <p className="text-amber-700 dark:text-amber-400">
                  {fmt(finish)} is not a working day: the last day available to the work is the
                  working day before it.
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
                  const inside = !!start && !!finish && h.date >= start && h.date <= finish;
                  return (
                    <li key={h.id} className={inside ? "font-medium" : "text-muted-foreground"}>
                      {fmt(h.date)}: {h.name}
                      {inside && " (in your window)"}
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
