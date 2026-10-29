import { describe, expect, it } from "vitest";
import {
  computePlanSchedule,
  createCalendar,
  nearestWorkingDay,
  schedulePlan,
  type ProgressFact,
  type SchedActivity,
} from "@/lib/scheduler";
import { a, dep, gate } from "../../helpers/sched";

// Sunday-to-Thursday week. Working days from 2027-03-07:
// Sun 7, Mon 8, Tue 9, Wed 10, Thu 11 | Sun 14, Mon 15, Tue 16, Wed 17, Thu 18 | Sun 21 ... Thu 25 | Sun 28
const cal = createCalendar();
const START = "2027-03-07";
const run = (acts: SchedActivity[], extra: Record<string, unknown> = {}) =>
  schedulePlan(acts, { calendar: cal, startDay: START, ...extra });

describe("nearestWorkingDay", () => {
  it("keeps a working day", () => {
    expect(nearestWorkingDay(cal, "2027-03-10")).toBe("2027-03-10");
  });
  it("snaps a Friday back to Thursday and a Saturday forward to Sunday (the closer one)", () => {
    expect(nearestWorkingDay(cal, "2027-03-12")).toBe("2027-03-11");
    expect(nearestWorkingDay(cal, "2027-03-13")).toBe("2027-03-14");
  });
  it("never returns a holiday, and a tie goes to the later day", () => {
    const withHoliday = createCalendar({ holidays: ["2027-03-10"] });
    expect(nearestWorkingDay(withHoliday, "2027-03-10")).toBe("2027-03-11");
  });
});

describe("start no earlier than", () => {
  it("holds an activity back until that day", () => {
    const r = run([a("A", 2), a("B", 2, [], { startNoEarlierThan: "2027-03-14" })]);
    expect(r.byId.B).toMatchObject({ start: "2027-03-14", finish: "2027-03-15" });
    expect(r.byId.A.start).toBe("2027-03-07");
  });
  it("never overrides a link that already holds the activity later", () => {
    const r = run([a("A", 5), a("B", 2, [dep("A")], { startNoEarlierThan: "2027-03-07" })]);
    expect(r.byId.B.start).toBe("2027-03-14");
  });
  it("lands on a working day when the date is a Friday or Saturday", () => {
    const r = run([a("A", 1, [], { startNoEarlierThan: "2027-03-12" })]);
    expect(r.byId.A.start).toBe("2027-03-14");
  });
  it("on a group, applies to every leaf below it", () => {
    const r = run([
      a("G", 0, [], { startNoEarlierThan: "2027-03-14" }),
      a("x", 1, [], { parentId: "G" }),
      a("y", 1, [], { parentId: "G" }),
    ]);
    expect(r.byId.x.start).toBe("2027-03-14");
    expect(r.byId.y.start).toBe("2027-03-14");
  });
  it("can make an activity miss its late date (negative float)", () => {
    const r = run([
      a("A", 2),
      a("B", 2, [dep("A")]),
      a("C", 1, [], { startNoEarlierThan: "2027-03-21" }),
    ]);
    expect(r.byId.C.totalFloat).toBeLessThanOrEqual(0);
  });
});

describe("ignoreLinks (work that really happened)", () => {
  it("keeps a started activity where it began, whatever its links say", () => {
    const r = run([
      a("A", 5),
      a("B", 2, [dep("A")], { ignoreLinks: true, startNoEarlierThan: "2027-03-08" }),
    ]);
    expect(r.byId.B).toMatchObject({ start: "2027-03-08", finish: "2027-03-09" });
  });
  it("is not delayed by a link to its group either", () => {
    const r = run([
      a("A", 5),
      a("G", 0, [dep("A")]),
      a("x", 2, [], { parentId: "G", ignoreLinks: true, startNoEarlierThan: "2027-03-08" }),
      a("y", 2, [], { parentId: "G" }),
    ]);
    expect(r.byId.x.start).toBe("2027-03-08");
    expect(r.byId.y.start).toBe("2027-03-14");
  });
});

describe("computePlanSchedule with progress", () => {
  const chain = () => [a("A", 5), a("B", 5, [dep("A")]), a("C", 5, [dep("B")])];
  const base = (over: Record<string, unknown> = {}) => ({
    activities: chain(),
    calendar: cal,
    startDay: START,
    finishDay: "2027-04-30",
    bufferPct: 0,
    basis: "MOST_LIKELY" as const,
    ...over,
  });
  const fact = (f: Partial<ProgressFact>): ProgressFact => ({
    status: "NOT_STARTED",
    percentComplete: 0,
    actualStart: null,
    actualFinish: null,
    ...f,
  });

  it("without progress it is the plain fitted schedule", () => {
    const r = computePlanSchedule(base());
    expect(r.schedule.byId.C.finish).toBe("2027-03-25");
    expect(r.projectedFinish).toBe("2027-03-25");
  });

  it("done work keeps its actual dates and later work follows", () => {
    const r = computePlanSchedule(
      base({
        today: "2027-03-15",
        progress: {
          A: fact({
            status: "DONE",
            percentComplete: 100,
            actualStart: "2027-03-07",
            actualFinish: "2027-03-14",
          }),
        },
      })
    );
    expect(r.schedule.byId.A).toMatchObject({ start: "2027-03-07", finish: "2027-03-14" });
    expect(r.schedule.byId.B.start).toBe("2027-03-15");
    expect(r.projectedFinish).toBe("2027-03-28"); // one working day later than planned
  });

  it("work in progress adds the time already spent to the time left", () => {
    const onTrack = computePlanSchedule(
      base({
        today: "2027-03-09",
        progress: {
          A: fact({ status: "IN_PROGRESS", percentComplete: 40, actualStart: "2027-03-07" }),
        },
      })
    );
    expect(onTrack.schedule.byId.A.finish).toBe("2027-03-11"); // 2 spent + 3 left = 5
    const behind = computePlanSchedule(
      base({
        today: "2027-03-09",
        progress: {
          A: fact({ status: "IN_PROGRESS", percentComplete: 20, actualStart: "2027-03-07" }),
        },
      })
    );
    expect(behind.schedule.byId.A.finish).toBe("2027-03-14"); // 2 spent + 4 left = 6
    expect(behind.projectedFinish).toBe("2027-03-28");
  });

  it("work that has not started cannot start in the past", () => {
    const r = computePlanSchedule(base({ today: "2027-03-10", progress: { A: fact({}) } }));
    expect(r.schedule.byId.A.start).toBe("2027-03-10");
    expect(r.projectedFinish).toBe("2027-03-30");
  });

  it("a blocked activity that never began is treated as not started", () => {
    const r = computePlanSchedule(
      base({ today: "2027-03-10", progress: { A: fact({ status: "BLOCKED" }) } })
    );
    expect(r.schedule.byId.A.start).toBe("2027-03-10");
  });

  it("keeps the baseline's contingency fixed instead of re-deriving it", () => {
    const acts = [a("A", 5), gate("G", [dep("A")]), a("B", 2, [dep("G")])];
    const r = computePlanSchedule({
      activities: acts,
      calendar: cal,
      startDay: START,
      finishDay: "2027-04-30",
      bufferPct: 0,
      basis: "MOST_LIKELY",
      frozenBuffer: { bufferBefore: { G: 2 }, tailBuffer: 1 },
      progress: {},
      today: "2027-03-01",
    });
    // A ends Thu 11; 2 buffer days push the gate's follower: B starts idx 7 (Tue 16).
    expect(r.schedule.byId.B.start).toBe("2027-03-16");
    expect(r.tailBuffer).toBe(1);
    expect(r.projectedFinish).toBe("2027-03-18");
  });

  it("flags a forecast that misses the requested finish", () => {
    const r = computePlanSchedule(
      base({ finishDay: "2027-03-24", today: "2027-03-01", progress: {} })
    );
    expect(r.feasibility.fits).toBe(false);
    expect(r.feasibility.shortfallDays).toBe(1);
  });

  it("is deterministic: the same inputs give the same dates", () => {
    const input = base({
      today: "2027-03-15",
      progress: {
        A: fact({
          status: "DONE",
          percentComplete: 100,
          actualStart: "2027-03-07",
          actualFinish: "2027-03-14",
        }),
      },
    });
    expect(computePlanSchedule(input).schedule.byId).toEqual(
      computePlanSchedule(input).schedule.byId
    );
  });
});
