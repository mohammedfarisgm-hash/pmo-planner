"use client";

import { useCallback, useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Gantt, ViewMode, type Task } from "gantt-task-react";
import "gantt-task-react/dist/index.css";

/**
 * Our own Gantt wrapper. The rest of the app talks to THIS component (plain data in,
 * no library types out), so the chart library can be swapped without touching the pages.
 *
 * Dates are calendar days ("YYYY-MM-DD"), exactly as the scheduler produces them. They are
 * turned into local-midnight Dates here only for drawing, so no time-zone shift can move a bar.
 *
 * Baseline and actual bars are drawn on thin rows under the activity they belong to (the library
 * draws one bar per row). "Today" is a marker row driven by the app's clock helper, not the
 * browser's, so the line is deterministic in tests.
 */
export type GanttZoom = "day" | "week" | "month";

export type GanttRowKind = "workstream" | "summary" | "task" | "milestone" | "gate";

export interface GanttRow {
  id: string;
  name: string;
  /** WBS code shown in the name column ("2.1"); empty for workstream rows. */
  code: string;
  kind: GanttRowKind;
  /** First and last working day of the work (the same day for a milestone or gate). */
  start: string;
  end: string;
  isCritical: boolean;
  /** Negative float: it cannot be ready for the date it is held to (an event day, or what comes before one). */
  atRisk?: boolean;
  /** Id of the parent row (a workstream row or a summary activity). */
  parentId: string | null;
  /** Ids of the rows this one depends on, for the arrows. */
  dependsOn: string[];
  /** Extra text for the tooltip, e.g. float and approver. */
  detail?: string;
  /** Baseline dates (first and last working day), drawn on their own thin row when shown. */
  baselineStart?: string | null;
  baselineEnd?: string | null;
  /** Actual dates; an unfinished activity's actual bar runs to `today`. */
  actualStart?: string | null;
  actualEnd?: string | null;
  /** Percent complete, drawn as the filled part of the bar. */
  percent?: number;
  /** True when the bar may be dragged (moved or resized). */
  canDrag?: boolean;
}

/** What a drag asks for. The server snaps the dates to real working days and proposes the result. */
export interface GanttDrag {
  id: string;
  kind: "move" | "resize";
  start: string;
  /** Last day of the bar as dropped. */
  end: string;
}

export interface GanttOptions {
  /** The app's "today" (from the clock helper). Shown as a marker row. */
  today?: string;
  showBaseline?: boolean;
  showActual?: boolean;
  baselineLabel?: string;
  /** The calendar days the event runs: drawn as one marked band at the top of the chart. */
  eventDays?: readonly string[];
  /** The names of the marker rows, in the person's language (English when left out). */
  words?: GanttWords;
}

/** The words the chart itself writes into row names. */
export interface GanttWords {
  today: (day: string) => string;
  event: (days: number, first: string, last: string) => string;
  baseline: (label?: string) => string;
  actual: string;
}

const ENGLISH_WORDS: GanttWords = {
  today: (day) => `Today (${day})`,
  event: (n, first, last) =>
    `Event: ${n} day${n === 1 ? "" : "s"} (${first}${last === first ? "" : ` to ${last}`})`,
  baseline: (label) => `Baseline${label ? ` ${label}` : ""}`,
  actual: "Actual",
};

const ZOOM: Record<GanttZoom, { mode: ViewMode; columnWidth: number }> = {
  day: { mode: ViewMode.Day, columnWidth: 58 },
  week: { mode: ViewMode.Week, columnWidth: 120 },
  month: { mode: ViewMode.Month, columnWidth: 180 },
};

export const GANTT_COLORS = {
  critical: "#dc2626",
  /** Negative float: darker than the critical path, and always marked in the name too. */
  atRisk: "#7f1d1d",
  normal: "#2563eb",
  summary: "#475569",
  gate: "#7c3aed",
  milestone: "#0d9488",
  baseline: "#94a3b8",
  actual: "#16a34a",
  today: "#e11d48",
  event: "#d97706",
} as const;

const GHOST = { base: "base:", actual: "actual:", today: "__today", event: "__event" } as const;
export const isGhostId = (id: string) =>
  id.startsWith(GHOST.base) ||
  id.startsWith(GHOST.actual) ||
  id === GHOST.today ||
  id === GHOST.event;

/** "YYYY-MM-DD" to a local-midnight Date (what the chart draws with). */
export function dayToDate(day: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d);
}

/** A drawn Date back to a calendar day, rounding to the nearest midnight (a drag can land mid-day). */
export function dateToDay(d: Date): string {
  const r = new Date(d.getFullYear(), d.getMonth(), d.getDate() + (d.getHours() >= 12 ? 1 : 0));
  const p = (n: number) => String(n).padStart(2, "0");
  return `${r.getFullYear()}-${p(r.getMonth() + 1)}-${p(r.getDate())}`;
}

function addCalendarDay(d: Date, n: number): Date {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}

type NewTask = Omit<Task, "displayOrder">;

const barStyles = (color: string, progressColor = color) => ({
  backgroundColor: color,
  backgroundSelectedColor: color,
  progressColor,
  progressSelectedColor: progressColor,
});

/** Converts our rows to the library's tasks. Exported for tests. */
export function toGanttTasks(
  rows: GanttRow[],
  collapsed: ReadonlySet<string> = new Set(),
  opts: GanttOptions = {}
): Task[] {
  const hasChildren = new Set(rows.map((r) => r.parentId).filter((v): v is string => !!v));
  const words = opts.words ?? ENGLISH_WORDS;
  const out: NewTask[] = [];
  if (opts.today)
    out.push({
      id: GHOST.today,
      name: words.today(opts.today),
      type: "milestone",
      start: dayToDate(opts.today),
      end: dayToDate(opts.today),
      progress: 0,
      isDisabled: true,
      styles: barStyles(GANTT_COLORS.today),
    });
  if (opts.eventDays && opts.eventDays.length > 0) {
    const first = opts.eventDays[0];
    const last = opts.eventDays[opts.eventDays.length - 1];
    out.push({
      id: GHOST.event,
      name: words.event(opts.eventDays.length, first, last),
      type: "task",
      start: dayToDate(first),
      end: addCalendarDay(dayToDate(last), 1),
      progress: 0,
      isDisabled: true,
      styles: barStyles(GANTT_COLORS.event),
    });
  }
  for (const r of rows) {
    const isPoint = r.kind === "milestone" || r.kind === "gate";
    const color =
      r.atRisk && r.kind !== "workstream"
        ? GANTT_COLORS.atRisk
        : r.kind === "gate"
          ? GANTT_COLORS.gate
          : r.kind === "milestone"
            ? GANTT_COLORS.milestone
            : r.kind === "workstream" || r.kind === "summary"
              ? GANTT_COLORS.summary
              : r.isCritical
                ? GANTT_COLORS.critical
                : GANTT_COLORS.normal;
    const start = dayToDate(r.start);
    out.push({
      id: r.id,
      name: `${r.atRisk ? "\u26A0 " : ""}${r.code ? `${r.code} ${r.name}` : r.name}`,
      type: isPoint ? "milestone" : hasChildren.has(r.id) ? "project" : "task",
      start,
      // The bar must cover the whole last working day, so it ends when the next day begins.
      end: isPoint ? start : addCalendarDay(dayToDate(r.end), 1),
      progress: r.percent ?? 0,
      project: r.parentId ?? undefined,
      dependencies: r.dependsOn,
      // Dates come from the scheduler. A drag only ever PROPOSES a change; the server decides.
      isDisabled: !r.canDrag,
      hideChildren: collapsed.has(r.id),
      styles: barStyles(color, r.percent ? "rgba(255,255,255,0.55)" : color),
    });
    const ghost = (id: string, name: string, from: string, to: string, c: string) =>
      out.push({
        id,
        name,
        type: "task",
        start: dayToDate(from),
        end: addCalendarDay(dayToDate(to), 1),
        progress: 0,
        project: r.parentId ?? undefined,
        isDisabled: true,
        styles: barStyles(c),
      });
    if (opts.showBaseline && r.baselineStart && r.baselineEnd && !isPoint)
      ghost(
        `${GHOST.base}${r.id}`,
        `  ${words.baseline(opts.baselineLabel)}`,
        r.baselineStart,
        r.baselineEnd,
        GANTT_COLORS.baseline
      );
    if (opts.showActual && r.actualStart && (r.actualEnd || opts.today) && !isPoint) {
      const to = r.actualEnd ?? opts.today!;
      ghost(
        `${GHOST.actual}${r.id}`,
        `  ${words.actual}`,
        r.actualStart,
        to < r.actualStart ? r.actualStart : to,
        GANTT_COLORS.actual
      );
    }
  }
  // The library treats 0 as "unset" and sorts it last, so numbering starts at 1.
  return out.map((t, i) => ({ ...t, displayOrder: i + 1 }));
}

const fmt = (d: Date, tag: string) =>
  d.toLocaleDateString(tag, {
    weekday: "short",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });

const fmtShort = (d: Date, tag: string) =>
  d.toLocaleDateString(tag, { weekday: "short", day: "2-digit", month: "short" });

/** The last working day of a task as drawn (its bar ends when the next day begins). */
const lastDay = (t: Task) => (t.type === "milestone" ? t.start : addCalendarDay(t.end, -1));

const NAME_W = 250;
const DATE_W = 112;

function ListHeader({
  headerHeight,
}: {
  headerHeight: number;
  rowWidth: string;
  fontFamily: string;
  fontSize: string;
}) {
  const t = useTranslations("gantt");
  const cell = "flex items-center border-e border-b border-slate-200 px-2 text-xs font-semibold";
  return (
    <div className="flex bg-slate-50" style={{ height: headerHeight }}>
      <div className={cell} style={{ width: NAME_W }}>
        {t("name")}
      </div>
      <div className={cell} style={{ width: DATE_W }}>
        {t("start")}
      </div>
      <div className={cell} style={{ width: DATE_W }}>
        {t("finish")}
      </div>
    </div>
  );
}

function makeListTable(onToggle: (id: string) => void, onSelect?: (id: string) => void) {
  return function ListTable({
    rowHeight,
    tasks,
    selectedTaskId,
    setSelectedTask,
    fontSize,
  }: {
    rowHeight: number;
    rowWidth: string;
    fontFamily: string;
    fontSize: string;
    locale: string;
    tasks: Task[];
    selectedTaskId: string;
    setSelectedTask: (taskId: string) => void;
    onExpanderClick: (task: Task) => void;
  }) {
    const words = useTranslations("gantt");
    const tag = useLocale();
    const cell = "flex items-center overflow-hidden border-e border-b border-slate-200 px-2";
    return (
      <div data-testid="gantt-list">
        {tasks.map((t) => (
          <div
            key={t.id}
            data-testid="gantt-list-row"
            data-task-id={t.id}
            data-ghost={isGhostId(t.id) ? "true" : undefined}
            className={`flex ${t.id === selectedTaskId ? "bg-sky-50" : "bg-white"}`}
            style={{ height: rowHeight, fontSize }}
            onClick={() => {
              setSelectedTask(t.id);
              if (!isGhostId(t.id)) onSelect?.(t.id);
            }}
          >
            <div className={cell} style={{ width: NAME_W }} title={t.name}>
              {t.type === "project" ? (
                <button
                  type="button"
                  aria-label={words(t.hideChildren ? "expand" : "collapse", { name: t.name })}
                  className="me-1 cursor-pointer text-slate-500"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggle(t.id);
                  }}
                >
                  {t.hideChildren ? "▶" : "▼"}
                </button>
              ) : (
                <span className="me-1 inline-block w-3" />
              )}
              {isGhostId(t.id) ? (
                <span
                  className={`truncate ${t.type === "project" ? "font-semibold" : ""} text-xs text-slate-500 italic`}
                >
                  {t.name}
                </span>
              ) : (
                // A real button: the row's click is for the mouse, this is the way in for the keyboard (Tab, then Enter or Space).
                <button
                  type="button"
                  aria-pressed={t.id === selectedTaskId}
                  className={`cursor-pointer truncate rounded-sm text-start hover:underline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-700 ${t.type === "project" ? "font-semibold" : ""}`}
                  // The chart library's wrapper calls preventDefault() on EVERY key (it scrolls with the arrows), which stops
                  // Enter and Space from pressing a button inside it: keep these two keys for the button.
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") e.stopPropagation();
                  }}
                  onClick={(e) => {
                    e.stopPropagation(); // the row's own click is for the mouse: not twice (selecting twice would deselect)
                    setSelectedTask(t.id);
                    onSelect?.(t.id);
                  }}
                >
                  {t.name}
                </button>
              )}
            </div>
            <div className={cell} style={{ width: DATE_W }}>
              {fmtShort(t.start, tag)}
            </div>
            <div className={cell} style={{ width: DATE_W }}>
              {fmtShort(lastDay(t), tag)}
            </div>
          </div>
        ))}
      </div>
    );
  };
}

function Tooltip({
  task,
  rows,
}: {
  task: Task;
  fontSize: string;
  fontFamily: string;
  rows: Map<string, GanttRow>;
}) {
  const row = rows.get(task.id);
  const t = useTranslations("gantt");
  const tag = useLocale();
  return (
    <div className="max-w-xs rounded-md border bg-white p-2 text-xs text-slate-900 shadow-md">
      <div className="font-semibold">{task.name}</div>
      <div>
        {task.type === "milestone"
          ? fmt(task.start, tag)
          : t("range", { start: fmt(task.start, tag), finish: fmt(lastDay(task), tag) })}
      </div>
      {row?.atRisk && (
        <div className="font-medium text-red-800 dark:text-red-300">{t("atRisk")}</div>
      )}
      {row?.isCritical && <div className="font-medium text-red-600">{t("critical")}</div>}
      {row?.detail && <div className="text-slate-600">{row.detail}</div>}
    </div>
  );
}

/**
 * The chart. `rows` must be in display order (parents before children). Bars with `canDrag` can be
 * moved or resized; a drop calls `onDrag` and the bar snaps back, because the new dates only appear
 * after the server has proposed the change and the user has confirmed it.
 */
export function GanttChart({
  rows,
  zoom,
  height = 520,
  today,
  showBaseline,
  showActual,
  baselineLabel,
  eventDays,
  onDrag,
  onSelect,
}: {
  rows: GanttRow[];
  zoom: GanttZoom;
  height?: number;
  onDrag?: (drag: GanttDrag) => void;
  onSelect?: (id: string) => void;
} & GanttOptions) {
  const t = useTranslations("gantt");
  const tag = useLocale();
  const words = useMemo<GanttWords>(
    () => ({
      today: (day) => t("today", { day }),
      event: (n, first, last) =>
        first === last ? t("eventOneDay", { n, first }) : t("eventRange", { n, first, last }),
      baseline: (label) => (label ? t("baselineOf", { label }) : t("baseline")),
      actual: t("actual"),
    }),
    [t]
  );
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const toggle = useCallback(
    (id: string) =>
      setCollapsed((c) => {
        const n = new Set(c);
        if (n.has(id)) n.delete(id);
        else n.add(id);
        return n;
      }),
    []
  );
  const tasks = useMemo(
    () =>
      toGanttTasks(rows, collapsed, {
        today,
        showBaseline,
        showActual,
        baselineLabel,
        eventDays,
        words,
      }),
    [rows, collapsed, today, showBaseline, showActual, baselineLabel, eventDays, words]
  );
  const byId = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);
  // The list table is a component type made when `onSelect` changes: a caller must pass a STABLE `onSelect` (useCallback),
  // or React remounts the table on every render and the keyboard focus on a task button is lost.
  const ListTable = useMemo(() => makeListTable(toggle, onSelect), [toggle, onSelect]);
  const TooltipContent = useMemo(
    () =>
      function Content(p: { task: Task; fontSize: string; fontFamily: string }) {
        return <Tooltip {...p} rows={byId} />;
      },
    [byId]
  );
  const handleDateChange = useCallback(
    (task: Task) => {
      const row = byId.get(task.id);
      if (!row || !onDrag) return false;
      const start = dateToDay(task.start);
      if (row.kind === "milestone" || row.kind === "gate") {
        if (start !== row.start) onDrag({ id: row.id, kind: "move", start, end: start });
        return false;
      }
      // The bar ends when the NEXT day begins, so its last day is the day before.
      const end = dateToDay(addCalendarDay(task.end, -1));
      if (start === row.start && end === row.end) return false;
      const length = (a: string, b: string) =>
        Math.round((dayToDate(b).getTime() - dayToDate(a).getTime()) / 86_400_000);
      onDrag({
        id: row.id,
        kind: length(start, end) === length(row.start, row.end) ? "move" : "resize",
        start,
        end,
      });
      return false; // snap back: nothing changes until the user has confirmed the diff
    },
    [byId, onDrag]
  );
  if (tasks.length === 0) return <p className="text-muted-foreground text-sm">{t("empty")}</p>;
  const z = ZOOM[zoom];
  return (
    <div
      // A figure with a left-to-right time axis in every language: the library's own `rtl` mode draws an empty chart here
      // (checked in a browser, Phase 10 slice 7), so the whole chart is kept coherent instead of half-mirrored.
      dir="ltr"
      className="overflow-hidden rounded-md border bg-white text-slate-900"
      data-testid="gantt"
      data-zoom={zoom}
      data-task-count={rows.length}
      data-today={today}
      data-event-days={eventDays?.length ?? 0}
    >
      <Gantt
        tasks={tasks}
        viewMode={z.mode}
        columnWidth={z.columnWidth}
        listCellWidth="1px"
        ganttHeight={height}
        rowHeight={32}
        headerHeight={48}
        barCornerRadius={3}
        // With an injected "today" the Today row is the marker; the library's own highlight would use
        // the browser's clock instead.
        todayColor={today ? "transparent" : "rgba(250, 204, 21, 0.25)"}
        arrowColor="#64748b"
        locale={tag}
        timeStep={86_400_000}
        TaskListHeader={ListHeader}
        TaskListTable={ListTable}
        // The library only hides a group's children when it is given this handler.
        onExpanderClick={(t) => toggle(t.id)}
        onDateChange={onDrag ? handleDateChange : undefined}
        TooltipContent={TooltipContent}
      />
    </div>
  );
}
