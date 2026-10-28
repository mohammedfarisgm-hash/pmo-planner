"use client";

import { useCallback, useMemo, useState } from "react";
import { Gantt, ViewMode, type Task } from "gantt-task-react";
import "gantt-task-react/dist/index.css";

/**
 * Our own Gantt wrapper. The rest of the app talks to THIS component (plain data in,
 * no library types out), so the chart library can be swapped without touching the pages.
 *
 * Dates are calendar days ("YYYY-MM-DD"), exactly as the scheduler produces them. They are
 * turned into local-midnight Dates here only for drawing, so no time-zone shift can move a bar.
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
  /** Id of the parent row (a workstream row or a summary activity). */
  parentId: string | null;
  /** Ids of the rows this one depends on, for the arrows. */
  dependsOn: string[];
  /** Extra text for the tooltip, e.g. float and approver. */
  detail?: string;
}

const ZOOM: Record<GanttZoom, { mode: ViewMode; columnWidth: number }> = {
  day: { mode: ViewMode.Day, columnWidth: 58 },
  week: { mode: ViewMode.Week, columnWidth: 120 },
  month: { mode: ViewMode.Month, columnWidth: 180 },
};

export const GANTT_COLORS = {
  critical: "#dc2626",
  normal: "#2563eb",
  summary: "#475569",
  gate: "#7c3aed",
  milestone: "#0d9488",
} as const;

/** "YYYY-MM-DD" to a local-midnight Date (what the chart draws with). */
export function dayToDate(day: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function addCalendarDay(d: Date, n: number): Date {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}

/** Converts our rows to the library's tasks. Exported for tests. */
export function toGanttTasks(rows: GanttRow[], collapsed: ReadonlySet<string> = new Set()): Task[] {
  const hasChildren = new Set(rows.map((r) => r.parentId).filter((v): v is string => !!v));
  return rows.map((r, i) => {
    const isPoint = r.kind === "milestone" || r.kind === "gate";
    const color =
      r.kind === "gate"
        ? GANTT_COLORS.gate
        : r.kind === "milestone"
          ? GANTT_COLORS.milestone
          : r.kind === "workstream" || r.kind === "summary"
            ? GANTT_COLORS.summary
            : r.isCritical
              ? GANTT_COLORS.critical
              : GANTT_COLORS.normal;
    const start = dayToDate(r.start);
    return {
      id: r.id,
      name: r.code ? `${r.code} ${r.name}` : r.name,
      type: isPoint ? "milestone" : hasChildren.has(r.id) ? "project" : "task",
      start,
      // The bar must cover the whole last working day, so it ends when the next day begins.
      end: isPoint ? start : addCalendarDay(dayToDate(r.end), 1),
      progress: 0,
      project: r.parentId ?? undefined,
      dependencies: r.dependsOn,
      isDisabled: true, // read-only: dates come from the scheduler, never from dragging
      // The library treats 0 as "unset" and sorts it last, so numbering starts at 1.
      displayOrder: i + 1,
      hideChildren: collapsed.has(r.id),
      styles: {
        backgroundColor: color,
        backgroundSelectedColor: color,
        progressColor: color,
        progressSelectedColor: color,
      },
    };
  });
}

const fmt = (d: Date) =>
  d.toLocaleDateString("en-GB", {
    weekday: "short",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });

const fmtShort = (d: Date) =>
  d.toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short" });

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
  const cell = "flex items-center border-r border-b border-slate-200 px-2 text-xs font-semibold";
  return (
    <div className="flex bg-slate-50" style={{ height: headerHeight }}>
      <div className={cell} style={{ width: NAME_W }}>
        Name
      </div>
      <div className={cell} style={{ width: DATE_W }}>
        Start
      </div>
      <div className={cell} style={{ width: DATE_W }}>
        Finish
      </div>
    </div>
  );
}

function makeListTable(onToggle: (id: string) => void) {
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
    const cell = "flex items-center overflow-hidden border-r border-b border-slate-200 px-2";
    return (
      <div data-testid="gantt-list">
        {tasks.map((t) => (
          <div
            key={t.id}
            data-testid="gantt-list-row"
            className={`flex ${t.id === selectedTaskId ? "bg-sky-50" : "bg-white"}`}
            style={{ height: rowHeight, fontSize }}
            onClick={() => setSelectedTask(t.id)}
          >
            <div className={cell} style={{ width: NAME_W }} title={t.name}>
              {t.type === "project" ? (
                <button
                  type="button"
                  aria-label={`${t.hideChildren ? "Expand" : "Collapse"} ${t.name}`}
                  className="mr-1 cursor-pointer text-slate-500"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggle(t.id);
                  }}
                >
                  {t.hideChildren ? "▶" : "▼"}
                </button>
              ) : (
                <span className="mr-1 inline-block w-3" />
              )}
              <span className={`truncate ${t.type === "project" ? "font-semibold" : ""}`}>
                {t.name}
              </span>
            </div>
            <div className={cell} style={{ width: DATE_W }}>
              {fmtShort(t.start)}
            </div>
            <div className={cell} style={{ width: DATE_W }}>
              {fmtShort(lastDay(t))}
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
  return (
    <div className="max-w-xs rounded-md border bg-white p-2 text-xs text-slate-900 shadow-md">
      <div className="font-semibold">{task.name}</div>
      <div>
        {task.type === "milestone"
          ? fmt(task.start)
          : `${fmt(task.start)} to ${fmt(lastDay(task))}`}
      </div>
      {row?.isCritical && <div className="font-medium text-red-600">On the critical path</div>}
      {row?.detail && <div className="text-slate-600">{row.detail}</div>}
    </div>
  );
}

/**
 * The chart. `rows` must be in display order (parents before children). Read-only:
 * rescheduling by dragging arrives with the re-planning work in Phase 7.
 */
export function GanttChart({
  rows,
  zoom,
  height = 520,
}: {
  rows: GanttRow[];
  zoom: GanttZoom;
  height?: number;
}) {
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
  const tasks = useMemo(() => toGanttTasks(rows, collapsed), [rows, collapsed]);
  const byId = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);
  const ListTable = useMemo(() => makeListTable(toggle), [toggle]);
  const TooltipContent = useMemo(
    () =>
      function Content(p: { task: Task; fontSize: string; fontFamily: string }) {
        return <Tooltip {...p} rows={byId} />;
      },
    [byId]
  );
  if (tasks.length === 0)
    return <p className="text-muted-foreground text-sm">Nothing to show yet.</p>;
  const z = ZOOM[zoom];
  return (
    <div
      className="overflow-hidden rounded-md border bg-white text-slate-900"
      data-testid="gantt"
      data-zoom={zoom}
      data-task-count={rows.length}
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
        todayColor="rgba(250, 204, 21, 0.25)"
        arrowColor="#64748b"
        locale="en-GB"
        TaskListHeader={ListHeader}
        TaskListTable={ListTable}
        // The library only hides a group's children when it is given this handler.
        onExpanderClick={(t) => toggle(t.id)}
        TooltipContent={TooltipContent}
      />
    </div>
  );
}
