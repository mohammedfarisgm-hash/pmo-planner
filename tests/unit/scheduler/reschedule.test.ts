import { describe, expect, it } from "vitest";
import {
  RescheduleError,
  createCalendar,
  isWorkingDay,
  proposeReschedule,
  type PlanScheduleInput,
  type ProgressFact,
  type SchedActivity,
} from "@/lib/scheduler";
import { a, dep, ms } from "../../helpers/sched";

// Sunday-to-Thursday week; working days from 2027-03-07: Sun 7 Mon 8 Tue 9 Wed 10 Thu 11 | Sun 14 ...
const cal = createCalendar();
const plan = (): SchedActivity[] => [
  a("A", 3),
  a("B", 3, [dep("A")]),
  a("C", 2),
  ms("M", [dep("B")]),
];
const input = (over: Partial<PlanScheduleInput> = {}): PlanScheduleInput => ({
  activities: plan(),
  calendar: cal,
  startDay: "2027-03-07",
  finishDay: "2027-06-30",
  bufferPct: 0,
  basis: "MOST_LIKELY",
  ...over,
});

describe("proposeReschedule: move", () => {
  it("sets a start-no-earlier-than constraint and shows what moved", () => {
    const p = proposeReschedule(input(), undefined, {
      kind: "move",
      activityId: "C",
      start: "2027-03-15",
    });
    expect(p.patch).toEqual({ activityId: "C", startNoEarlierThan: "2027-03-15" });
    expect(p.after.schedule.byId.C.start).toBe("2027-03-15");
    expect(p.changes.map((c) => c.id)).toContain("C");
    expect(p.applicable).toBe(true);
    expect(p.blocked).toBeNull();
  });

  it("snaps a drop on a Friday to the nearest working day, never a weekend", () => {
    const p = proposeReschedule(input(), undefined, {
      kind: "move",
      activityId: "C",
      start: "2027-03-12",
    });
    expect(p.snapped.start).toBe("2027-03-11");
    expect(isWorkingDay(cal, p.snapped.start!)).toBe(true);
  });

  it("snaps away from a holiday", () => {
    const withHoliday = createCalendar({ holidays: ["2027-03-16"] });
    const p = proposeReschedule(input({ calendar: withHoliday }), undefined, {
      kind: "move",
      activityId: "C",
      start: "2027-03-16",
    });
    expect(isWorkingDay(withHoliday, p.snapped.start!)).toBe(true);
    expect(p.snapped.start).not.toBe("2027-03-16");
  });

  it("a drop earlier than the links allow is NOT applied: it is a conflict naming the link", () => {
    const p = proposeReschedule(input(), undefined, {
      kind: "move",
      activityId: "B",
      start: "2027-03-08",
    });
    expect(p.blocked).toMatchObject({ activityId: "B", earliestStart: "2027-03-10" });
    expect(p.blocked?.link).toMatchObject({ predecessorId: "A", type: "FS" });
    expect(p.patch.startNoEarlierThan).toBeUndefined(); // nothing is stored
    expect(p.after.schedule.byId.B.start).toBe("2027-03-10"); // the links win
    expect(p.changes).toHaveLength(0);
    expect(p.applicable).toBe(false);
    const c = p.conflicts.find((x) => x.kind === "dependency_blocked");
    expect(c?.severity).toBe("error");
    expect(c?.message).toContain("Activity A");
  });

  it("a later drop pushes successors and reports a slipped milestone", () => {
    const p = proposeReschedule(input(), undefined, {
      kind: "move",
      activityId: "B",
      start: "2027-03-21",
    });
    expect(p.blocked).toBeNull();
    expect(
      p.changes
        .filter((c) => c.kinds.includes("moved"))
        .map((c) => c.id)
        .sort()
    ).toEqual(["B", "M"]);
    // A did not move, but it is no longer on the critical path.
    expect(p.changes.find((c) => c.id === "A")?.kinds).toEqual(["no_longer_critical"]);
    expect(p.conflicts.some((c) => c.kind === "slipped_milestone")).toBe(true);
  });

  it("reports a finish that no longer fits the window", () => {
    const p = proposeReschedule(input({ finishDay: "2027-03-18" }), undefined, {
      kind: "move",
      activityId: "C",
      start: "2027-03-28",
    });
    expect(p.conflicts.some((c) => c.kind === "finish_at_risk")).toBe(true);
  });
});

describe("proposeReschedule: resize", () => {
  it("changes the length in working days (finish dropped on a working day)", () => {
    const p = proposeReschedule(input(), undefined, {
      kind: "resize",
      activityId: "C",
      start: "2027-03-07",
      end: "2027-03-11",
    });
    expect(p.patch).toEqual({ activityId: "C", duration: 5 });
    expect(p.after.schedule.byId.C.finish).toBe("2027-03-11");
  });

  it("counts only working days, so a weekend inside the bar is not a day of work", () => {
    const p = proposeReschedule(input(), undefined, {
      kind: "resize",
      activityId: "C",
      start: "2027-03-10",
      end: "2027-03-14",
    });
    expect(p.patch.duration).toBe(3); // Wed, Thu, Sun
    expect(p.patch.startNoEarlierThan).toBe("2027-03-10"); // left edge moved: the constraint follows
  });

  it("snaps a finish dropped on a Saturday", () => {
    const p = proposeReschedule(input(), undefined, {
      kind: "resize",
      activityId: "C",
      start: "2027-03-07",
      end: "2027-03-13",
    });
    expect(p.snapped.end).toBe("2027-03-14");
  });

  it("rejects a finish before the start, a milestone and a group", () => {
    expect(() =>
      proposeReschedule(input(), undefined, {
        kind: "resize",
        activityId: "C",
        start: "2027-03-14",
        end: "2027-03-08",
      })
    ).toThrow(RescheduleError);
    expect(() =>
      proposeReschedule(input(), undefined, {
        kind: "resize",
        activityId: "M",
        start: "2027-03-14",
        end: "2027-03-15",
      })
    ).toThrow(/no length/);
    const grouped = [a("G", 0), a("x", 1, [], { parentId: "G" })];
    expect(() =>
      proposeReschedule(input({ activities: grouped }), undefined, {
        kind: "move",
        activityId: "G",
        start: "2027-03-14",
      })
    ).toThrow(/group/);
  });
});

describe("proposeReschedule: the constraint editor and progress", () => {
  it("sets and clears a constraint", () => {
    const set = proposeReschedule(input(), undefined, {
      kind: "constraint",
      activityId: "C",
      startNoEarlierThan: "2027-03-21",
    });
    expect(set.after.schedule.byId.C.start).toBe("2027-03-21");
    const withIt = input({ activities: set.activities });
    const clear = proposeReschedule(withIt, undefined, {
      kind: "constraint",
      activityId: "C",
      startNoEarlierThan: null,
    });
    expect(clear.patch.startNoEarlierThan).toBeNull();
    expect(clear.after.schedule.byId.C.start).toBe("2027-03-07");
  });

  it("refuses to move work that has started or resize work that is done", () => {
    const progress: Record<string, ProgressFact> = {
      A: {
        status: "IN_PROGRESS",
        percentComplete: 30,
        actualStart: "2027-03-07",
        actualFinish: null,
      },
      C: {
        status: "DONE",
        percentComplete: 100,
        actualStart: "2027-03-07",
        actualFinish: "2027-03-08",
      },
    };
    const i = input({ progress, today: "2027-03-09" });
    expect(() =>
      proposeReschedule(i, undefined, { kind: "move", activityId: "A", start: "2027-03-14" })
    ).toThrow(/already started/);
    expect(() =>
      proposeReschedule(i, undefined, {
        kind: "resize",
        activityId: "C",
        start: "2027-03-07",
        end: "2027-03-10",
      })
    ).toThrow(/done/);
  });

  it("diffs against the previously saved dates when given", () => {
    const previous = { C: { start: "2027-03-01", finish: "2027-03-02" } };
    const p = proposeReschedule(input(), previous, {
      kind: "move",
      activityId: "C",
      start: "2027-03-15",
    });
    expect(p.changes.find((c) => c.id === "C")?.before).toEqual({
      start: "2027-03-01",
      finish: "2027-03-02",
    });
  });

  it("rejects an unknown activity", () => {
    expect(() =>
      proposeReschedule(input(), undefined, {
        kind: "move",
        activityId: "nope",
        start: "2027-03-14",
      })
    ).toThrow(RescheduleError);
  });
});
