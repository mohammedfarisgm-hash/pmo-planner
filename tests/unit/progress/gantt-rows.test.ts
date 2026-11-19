import { describe, expect, it } from "vitest";
import { buildGanttRows } from "@/lib/progress/gantt-rows";
import { toGanttTasks, dateToDay, dayToDate } from "@/components/gantt/gantt-chart";
import type { TrackedRow } from "@/lib/progress/view-types";
import { labeller } from "@/lib/exports/lang";

const row = (id: string, over: Partial<TrackedRow> = {}): TrackedRow => ({
  id,
  parentId: null,
  workstreamId: "w1",
  workstreamName: "Stream",
  code: id,
  name: `Activity ${id}`,
  kind: "task",
  isLeaf: true,
  status: "NOT_STARTED",
  percentComplete: 0,
  plannedStart: "2027-03-07",
  plannedFinish: "2027-03-09",
  forecastStart: "2027-03-07",
  forecastFinish: "2027-03-09",
  baselineStart: "2027-03-07",
  baselineFinish: "2027-03-08",
  actualStart: null,
  actualFinish: null,
  isCritical: false,
  dependsOn: [],
  startNoEarlierThan: null,
  assigneeId: null,
  assigneeName: null,
  ownerRole: "",
  approverName: null,
  ...over,
});
const ws = [
  { id: "w1", name: "Stream", percentComplete: 10, start: "2027-03-07", finish: "2027-03-20" },
];

describe("buildGanttRows", () => {
  it("puts parents before children under their workstream", () => {
    const rows = buildGanttRows(
      [
        row("c", { parentId: "g", code: "1.1" }),
        row("g", { kind: "summary", isLeaf: false }),
        row("x"),
      ],
      ws,
      { canEdit: true }
    );
    expect(rows.map((r) => r.id)).toEqual(["ws:w1", "g", "c", "x"]);
    expect(rows.find((r) => r.id === "c")?.parentId).toBe("g");
    expect(rows.find((r) => r.id === "g")?.parentId).toBe("ws:w1");
  });
  it("lets only editors drag unfinished leaf work", () => {
    const list = [
      row("a"),
      row("done", { status: "DONE" }),
      row("g", { kind: "summary", isLeaf: false }),
    ];
    const editor = buildGanttRows(list, ws, { canEdit: true });
    expect(editor.find((r) => r.id === "a")?.canDrag).toBe(true);
    expect(editor.find((r) => r.id === "done")?.canDrag).toBe(false);
    expect(editor.find((r) => r.id === "g")?.canDrag).toBe(false);
    expect(editor.find((r) => r.id === "ws:w1")?.canDrag).toBeUndefined();
    expect(buildGanttRows(list, ws, { canEdit: false }).some((r) => r.canDrag)).toBe(false);
  });
  it("skips activities that are not scheduled", () => {
    const rows = buildGanttRows([row("a", { plannedStart: null, forecastStart: null })], ws, {
      canEdit: true,
    });
    expect(rows.map((r) => r.id)).toEqual(["ws:w1"]);
  });
  it("carries baseline, actual and percent for the thin rows and the fill", () => {
    const [, a] = buildGanttRows(
      [row("a", { status: "IN_PROGRESS", percentComplete: 40, actualStart: "2027-03-07" })],
      ws,
      { canEdit: true }
    );
    expect(a).toMatchObject({ baselineEnd: "2027-03-08", actualStart: "2027-03-07", percent: 40 });
    expect(a.detail).toContain("In progress, 40% complete");
  });
});

describe("toGanttTasks with baseline, actual and today", () => {
  const rows = buildGanttRows(
    [
      row("a", { status: "IN_PROGRESS", percentComplete: 40, actualStart: "2027-03-07" }),
      row("m", { kind: "milestone", plannedStart: "2027-03-09", plannedFinish: "2027-03-09" }),
    ],
    ws,
    { canEdit: true }
  );
  it("adds a Today row first, and thin baseline and actual rows under their activity", () => {
    const tasks = toGanttTasks(rows, new Set(), {
      today: "2027-03-08",
      showBaseline: true,
      showActual: true,
      baselineLabel: "v2",
    });
    expect(tasks.map((t) => t.id)).toEqual(["__today", "ws:w1", "a", "base:a", "actual:a", "m"]);
    expect(tasks[0].name).toBe("Today (2027-03-08)");
    expect(dateToDay(tasks[0].start)).toBe("2027-03-08");
    expect(tasks[3].name).toContain("Baseline v2");
    expect(tasks[3].isDisabled).toBe(true);
    // The actual bar of unfinished work runs to today.
    const end = tasks[4].end; // the bar ends when the next day begins
    expect(dateToDay(new Date(end.getFullYear(), end.getMonth(), end.getDate() - 1))).toBe(
      "2027-03-08"
    );
    expect(tasks.map((t) => t.displayOrder)).toEqual([1, 2, 3, 4, 5, 6]);
  });
  it("draws nothing extra unless asked, and never baselines a milestone", () => {
    expect(toGanttTasks(rows).map((t) => t.id)).toEqual(["ws:w1", "a", "m"]);
    expect(
      toGanttTasks(rows, new Set(), { showBaseline: true }).some((t) => t.id === "base:m")
    ).toBe(false);
  });
  it("only draggable rows are enabled", () => {
    const tasks = toGanttTasks(rows);
    expect(tasks.find((t) => t.id === "a")?.isDisabled).toBe(false);
    expect(tasks.find((t) => t.id === "ws:w1")?.isDisabled).toBe(true);
  });
  it("turns dates back to days, rounding a mid-day drop to the nearest midnight", () => {
    expect(dateToDay(dayToDate("2027-03-10"))).toBe("2027-03-10");
    const noon = dayToDate("2027-03-10");
    noon.setHours(13);
    expect(dateToDay(noon)).toBe("2027-03-11");
  });
});

describe("the tooltip line of a row", () => {
  const list = [
    row("a", {
      status: "IN_PROGRESS",
      percentComplete: 40,
      assigneeName: "Priya Manager",
      startNoEarlierThan: "2027-03-08",
    }),
  ];
  const detailOf = (rows: ReturnType<typeof buildGanttRows>) =>
    rows.find((r) => r.id === "a")?.detail ?? "";

  it("English is the line it has always been", () => {
    expect(detailOf(buildGanttRows(list, ws, { canEdit: true }))).toBe(
      "In progress, 40% complete. Assigned to Priya Manager. Starts no earlier than 2027-03-08. Baseline finish 2027-03-08"
    );
  });

  it("with the Arabic labeller the words are Arabic and the figures, dates and name are the same", () => {
    const arabic = detailOf(buildGanttRows(list, ws, { canEdit: true }, labeller("ar")));
    expect(arabic).toMatch(/[؀-ۿ]/);
    for (const kept of ["40%", "Priya Manager", "2027-03-08"]) expect(arabic).toContain(kept);
    expect(arabic.replace("Priya Manager", "")).not.toMatch(/[A-Za-z]{3,}/);
  });
});
