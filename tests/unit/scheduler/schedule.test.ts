import { describe, expect, it } from "vitest";
import {
  ScheduleError,
  createCalendar,
  schedulePlan,
  scheduledDuration,
  workingDaysInclusive,
  type SchedActivity,
} from "@/lib/scheduler";
import { a, dep, gate, ms } from "../../helpers/sched";

// Working-day index -> date for a Sunday-to-Thursday week starting 2027-03-07:
// 0 Sun 7, 1 Mon 8, 2 Tue 9, 3 Wed 10, 4 Thu 11, 5 Sun 14, 6 Mon 15, 7 Tue 16, 8 Wed 17, 9 Thu 18, 10 Sun 21.
const cal = createCalendar();
const START = "2027-03-07";
const run = (acts: SchedActivity[], extra: Record<string, unknown> = {}) =>
  schedulePlan(acts, { calendar: cal, startDay: START, ...extra });

describe("durations", () => {
  it("round UP to whole working days, ignoring floating-point noise", () => {
    const d = (m: number) => scheduledDuration(a("x", m));
    expect(d(3)).toBe(3);
    expect(d(2.4)).toBe(3);
    expect(d(3.0000000004)).toBe(3); // noise, not a fourth day
    expect(d(0.2)).toBe(1);
    expect(d(0)).toBe(0);
  });
  it("PERT uses (O + 4M + P) / 6, most-likely uses M", () => {
    const x = a("x", 2, [], { durationO: 1, durationM: 2, durationP: 9 }); // PERT = 3
    expect(scheduledDuration(x, "MOST_LIKELY")).toBe(2);
    expect(scheduledDuration(x, "PERT")).toBe(3);
    expect(run([x]).byId.x.duration).toBe(2);
    expect(run([x], { basis: "PERT" }).byId.x.duration).toBe(3);
  });
  it("milestones and gates take no time whatever their numbers say", () => {
    expect(scheduledDuration(a("m", 5, [], { isMilestone: true }))).toBe(0);
    expect(scheduledDuration(a("g", 5, [], { isGate: true }))).toBe(0);
  });
  it("rejects negative or non-finite durations", () => {
    expect(() => scheduledDuration(a("x", -1))).toThrow(ScheduleError);
    expect(() => scheduledDuration(a("x", Number.NaN))).toThrow(ScheduleError);
  });
});

describe("a single task and simple chains", () => {
  it("a 3-day task from a Sunday works Sunday to Tuesday", () => {
    const r = run([a("A", 3)]);
    expect(r.byId.A).toMatchObject({
      start: "2027-03-07",
      finish: "2027-03-09",
      duration: 3,
      startIndex: 0,
      finishIndex: 3,
    });
    expect(r.finishIndex).toBe(3);
    expect(r.finishDay).toBe("2027-03-09");
  });
  it("FS chain: B starts the working day after A finishes", () => {
    const r = run([a("A", 3), a("B", 2, [dep("A")])]);
    expect(r.byId.B).toMatchObject({ start: "2027-03-10", finish: "2027-03-11" });
    expect(r.finishDay).toBe("2027-03-11");
  });
  it("a task that ends on Thursday is followed by one that starts the next SUNDAY, never Friday or Saturday", () => {
    const r = run([a("A", 5), a("B", 1, [dep("A")])]);
    expect(r.byId.A.finish).toBe("2027-03-11"); // Thursday
    expect(r.byId.B.start).toBe("2027-03-14"); // Sunday
    expect(r.byId.B.finish).toBe("2027-03-14");
  });
  it("a task longer than a week works across the weekend without using it", () => {
    const r = run([a("A", 7)]);
    expect(r.byId.A.start).toBe("2027-03-07");
    expect(r.byId.A.finish).toBe("2027-03-15"); // Sun-Thu, Sun-Mon
    expect(workingDaysInclusive(cal, r.byId.A.start, r.byId.A.finish)).toBe(7);
  });
  it("a holiday inside a task is skipped, so the task takes the same number of WORKING days", () => {
    const holiday = createCalendar({ holidays: ["2027-03-08"] });
    const r = schedulePlan([a("A", 3)], { calendar: holiday, startDay: START });
    expect(r.byId.A.start).toBe("2027-03-07");
    expect(r.byId.A.finish).toBe("2027-03-10"); // Sun, (Mon holiday), Tue, Wed
    expect(workingDaysInclusive(holiday, "2027-03-07", "2027-03-10")).toBe(3);
  });
  it("a project that starts on a non-working day begins on the next working day", () => {
    const r = run([a("A", 1)], { startDay: "2027-03-12" }); // a Friday
    expect(r.startDay).toBe("2027-03-14");
    expect(r.byId.A.start).toBe("2027-03-14");
  });
  it("an empty plan is a zero-length schedule", () => {
    const r = run([]);
    expect(r.activities).toEqual([]);
    expect(r.finishIndex).toBe(0);
    expect(r.finishDay).toBe(START);
    expect(r.criticalPath).toEqual([]);
  });
});

describe("float and the critical path", () => {
  const diamond = () => [
    a("A", 2),
    a("B", 5, [dep("A")]),
    a("C", 1, [dep("A")]),
    a("D", 1, [dep("B"), dep("C")]),
  ];
  it("computes early and late dates and total float", () => {
    const r = run(diamond());
    expect(r.finishIndex).toBe(8);
    expect(r.byId.C).toMatchObject({
      startIndex: 2,
      finishIndex: 3,
      lateStartIndex: 6,
      lateFinishIndex: 7,
      totalFloat: 4,
    });
    expect(r.byId.B.totalFloat).toBe(0);
    expect(r.byId.A.totalFloat).toBe(0);
    expect(r.byId.D.totalFloat).toBe(0);
  });
  it("flags exactly the zero-float chain as critical, in schedule order", () => {
    const r = run(diamond());
    expect(r.criticalPath).toEqual(["A", "B", "D"]);
    expect(r.byId.C.isCritical).toBe(false);
  });
  it("the critical path adds up to the whole project length", () => {
    const r = run(diamond());
    const total = r.criticalPath.reduce((s, id) => s + r.byId[id].duration, 0);
    expect(total).toBe(r.finishIndex);
  });
  it("late dates are working days too", () => {
    const r = run(diamond());
    expect(r.byId.C.lateStart).toBe("2027-03-15");
    expect(r.byId.C.lateFinish).toBe("2027-03-15");
  });
  it("float is never negative without a deadline", () => {
    for (const x of run(diamond()).activities) expect(x.totalFloat).toBeGreaterThanOrEqual(0);
  });
  it("two parallel chains of equal length are both critical", () => {
    const r = run([a("A", 3), a("B", 3)]);
    expect(r.criticalPath).toEqual(["A", "B"]);
  });
});

describe("dependency types and lag", () => {
  it("SS with lag: B starts 2 working days after A starts", () => {
    const r = run([a("A", 4), a("B", 3, [dep("A", "SS", 2)])]);
    expect(r.byId.B).toMatchObject({ startIndex: 2, finishIndex: 5 });
    expect(r.finishIndex).toBe(5);
    expect(r.byId.A.totalFloat).toBe(0); // A drives B's start
  });
  it("FF: B cannot finish before A finishes", () => {
    const r = run([a("A", 5), a("B", 2, [dep("A", "FF")])]);
    expect(r.byId.B).toMatchObject({ startIndex: 3, finishIndex: 5 });
  });
  it("FF with lag: B finishes 1 working day after A", () => {
    const r = run([a("A", 5), a("B", 2, [dep("A", "FF", 1)])]);
    expect(r.byId.B.finishIndex).toBe(6);
  });
  it("SF: B cannot finish before A starts (plus lag), and nothing starts before the project does", () => {
    const early = run([a("A", 4), a("B", 2, [dep("A", "SF")])]);
    expect(early.byId.B).toMatchObject({ startIndex: 0, finishIndex: 2 });
    const lagged = run([a("A", 4), a("B", 2, [dep("A", "SF", 3)])]);
    expect(lagged.byId.B).toMatchObject({ startIndex: 1, finishIndex: 3 });
  });
  it("FS with lag delays the successor", () => {
    expect(run([a("A", 2), a("B", 1, [dep("A", "FS", 2)])]).byId.B.startIndex).toBe(4);
  });
  it("FS with a lead (negative lag) lets the successor start early", () => {
    expect(run([a("A", 3), a("B", 2, [dep("A", "FS", -1)])]).byId.B.startIndex).toBe(2);
  });
  it("a lead larger than the predecessor cannot push work before the project start", () => {
    expect(run([a("A", 1), a("B", 2, [dep("A", "FS", -10)])]).byId.B.startIndex).toBe(0);
  });
  it("an activity waits for ALL of its predecessors", () => {
    const r = run([a("A", 1), a("B", 4), a("C", 1, [dep("A"), dep("B")])]);
    expect(r.byId.C.startIndex).toBe(4);
  });
  it("mixed link types agree with each other", () => {
    const r = run([
      a("A", 6),
      a("B", 4, [dep("A", "SS", 1)]),
      a("C", 2, [dep("B", "FF", 0)]),
      a("D", 1, [dep("C", "FS", 1)]),
    ]);
    expect(r.byId.B.startIndex).toBe(1);
    expect(r.byId.C.finishIndex).toBe(r.byId.B.finishIndex);
    expect(r.byId.D.startIndex).toBe(r.byId.C.finishIndex + 1);
  });
});

describe("milestones and gates", () => {
  it("a milestone sits on the last working day of the work it follows", () => {
    const r = run([a("A", 3), ms("M", [dep("A")])]);
    expect(r.byId.M).toMatchObject({ isEvent: true, startIndex: 3, finishIndex: 3 });
    expect(r.byId.M.start).toBe("2027-03-09"); // the Tuesday A finishes
    expect(r.byId.M.finish).toBe("2027-03-09");
  });
  it("work after a milestone starts the working day after it", () => {
    const r = run([a("A", 3), ms("M", [dep("A")]), a("B", 1, [dep("M")])]);
    expect(r.byId.B.start).toBe("2027-03-10");
  });
  it("a milestone at the very start is on the first day", () => {
    expect(run([ms("M")]).byId.M.start).toBe(START);
  });
  it("a gate before the weekend is on Thursday, and what follows it starts on Sunday", () => {
    const r = run([a("A", 5), gate("G", [dep("A")]), a("B", 1, [dep("G")])]);
    expect(r.byId.G.start).toBe("2027-03-11");
    expect(r.byId.B.start).toBe("2027-03-14");
  });
  it("a zero-duration activity that is not flagged is still treated as an event", () => {
    const r = run([a("A", 2), a("Z", 0, [dep("A")])]);
    expect(r.byId.Z.isEvent).toBe(true);
  });
  it("buffer before a gate pushes the gate and everything after it", () => {
    const acts = [a("A", 3), gate("G", [dep("A")]), a("B", 1, [dep("G")])];
    const plain = run(acts);
    const buffered = run(acts, { bufferBefore: { G: 2 } });
    expect(buffered.byId.G.startIndex).toBe(plain.byId.G.startIndex + 2);
    expect(buffered.byId.B.startIndex).toBe(plain.byId.B.startIndex + 2);
    expect(buffered.finishIndex).toBe(plain.finishIndex + 2);
    expect(buffered.byId.G.bufferBefore).toBe(2);
    expect(buffered.byId.A.totalFloat).toBe(0); // the buffer is on the critical chain, so A is still critical
  });
  it("buffer must be a whole, non-negative number of days", () => {
    expect(() => run([gate("G")], { bufferBefore: { G: -1 } })).toThrow(ScheduleError);
    expect(() => run([gate("G")], { bufferBefore: { G: 1.5 } })).toThrow(ScheduleError);
  });
});

describe("groups (summary activities)", () => {
  const group = () => [
    a("P", 0, [], { name: "Group P" }),
    a("C1", 2, [], { parentId: "P" }),
    a("C2", 3, [dep("C1")], { parentId: "P" }),
  ];
  it("a summary spans its children and has no duration of its own", () => {
    const r = run(group());
    expect(r.byId.P).toMatchObject({
      isSummary: true,
      startIndex: 0,
      finishIndex: 5,
      duration: 5,
      start: START,
      finish: "2027-03-11",
    });
    expect(r.byId.C1.isSummary).toBe(false);
  });
  it("a summary's float is the smallest float of its children and it is critical if any child is", () => {
    const r = run([...group(), a("Z", 1)]);
    expect(r.byId.P.totalFloat).toBe(0);
    expect(r.byId.P.isCritical).toBe(true);
    expect(r.byId.Z.totalFloat).toBe(4);
  });
  it("only leaves count as critical-path activities", () => {
    expect(run(group()).criticalPath).toEqual(["C1", "C2"]);
  });
  it("a link FROM a summary waits for its last child", () => {
    const r = run([...group(), a("X", 1, [dep("P")])]);
    expect(r.byId.X.startIndex).toBe(5);
  });
  it("a link TO a summary holds back every one of its children", () => {
    const r = run([
      a("Y", 4),
      ...group().map((x) => (x.id === "P" ? { ...x, dependencies: [dep("Y")] } : x)),
    ]);
    expect(r.byId.C1.startIndex).toBe(4);
    expect(r.byId.C2.startIndex).toBe(6);
  });
  it("an SS link from a summary is driven by its earliest-starting child, with no negative float", () => {
    const acts = [
      a("P", 0),
      a("C1", 2, [], { parentId: "P" }),
      a("C2", 2, [dep("C1", "FS", 3)], { parentId: "P" }),
      a("X", 2, [dep("P", "SS")]),
    ];
    const r = run(acts);
    expect(r.byId.X.startIndex).toBe(0);
    for (const x of r.activities) expect(x.totalFloat).toBeGreaterThanOrEqual(0);
  });
  it("nested groups roll up through every level", () => {
    const r = run([
      a("G1", 0),
      a("G2", 0, [], { parentId: "G1" }),
      a("L1", 2, [], { parentId: "G2" }),
      a("L2", 1, [dep("L1")], { parentId: "G1" }),
    ]);
    expect(r.byId.G1).toMatchObject({ startIndex: 0, finishIndex: 3 });
    expect(r.byId.G2).toMatchObject({ startIndex: 0, finishIndex: 2 });
  });
  it("a group of only milestones is an event", () => {
    const r = run([a("G", 0), ms("M1", [], { parentId: "G" })]);
    expect(r.byId.G.start).toBe(START);
    expect(r.byId.G.duration).toBe(0);
  });
});

describe("deadline float", () => {
  it("measures slack against the requested finish; negative means it cannot make the date", () => {
    const acts = [a("A", 5)];
    // 10 working days to Thursday 18 March; the plan needs 5.
    expect(run(acts, { deadlineDay: "2027-03-18" }).byId.A.deadlineFloat).toBe(5);
    expect(run(acts, { deadlineDay: "2027-03-18" }).deadlineIndex).toBe(10);
    // Only 3 working days (to Tuesday 9 March).
    expect(run(acts, { deadlineDay: "2027-03-09" }).byId.A.deadlineFloat).toBe(-2);
  });
  it("is null when there is no deadline", () => {
    expect(run([a("A", 1)]).byId.A.deadlineFloat).toBeNull();
  });
  it("does not change the schedule or the critical path", () => {
    const acts = [a("A", 2), a("B", 5, [dep("A")]), a("C", 1, [dep("A")])];
    const a1 = run(acts);
    const a2 = run(acts, { deadlineDay: "2027-03-08" });
    expect(a2.criticalPath).toEqual(a1.criticalPath);
    expect(a2.byId.B.startIndex).toBe(a1.byId.B.startIndex);
  });
});

describe("bad input is rejected with a clear message", () => {
  it("names the activities in a circular dependency", () => {
    let err: ScheduleError | undefined;
    try {
      run([a("A", 1, [dep("B")]), a("B", 1, [dep("A")])]);
    } catch (e) {
      err = e as ScheduleError;
    }
    expect(err).toBeInstanceOf(ScheduleError);
    expect(err!.message).toMatch(/Circular dependency/);
    expect(err!.message).toContain("Activity A");
    expect(err!.message).toContain("Activity B");
    expect(err!.cycle.length).toBeGreaterThanOrEqual(3);
  });
  it("catches a longer cycle", () => {
    expect(() =>
      run([a("A", 1, [dep("C")]), a("B", 1, [dep("A")]), a("C", 1, [dep("B")])])
    ).toThrow(/Circular/);
  });
  it("rejects a child that depends on its own group", () => {
    expect(() => run([a("P", 0), a("C", 1, [dep("P")], { parentId: "P" })])).toThrow(ScheduleError);
  });
  it("rejects duplicate ids, missing parents, missing predecessors, self links and fractional lags", () => {
    expect(() => run([a("A", 1), a("A", 1)])).toThrow(/Duplicate/);
    expect(() => run([a("A", 1, [], { parentId: "nope" })])).toThrow(/parent/);
    expect(() => run([a("A", 1, [], { parentId: "A" })])).toThrow(/own parent/);
    expect(() => run([a("A", 1, [dep("nope")])])).toThrow(/does not exist/);
    expect(() => run([a("A", 1, [dep("A")])])).toThrow(/depends on itself/);
    expect(() => run([a("A", 1), a("B", 1, [dep("A", "FS", 0.5)])])).toThrow(/whole number/);
  });
  it("rejects a loop in the hierarchy", () => {
    expect(() => run([a("A", 1, [], { parentId: "B" }), a("B", 1, [], { parentId: "A" })])).toThrow(
      /loop/
    );
  });
});

describe("determinism", () => {
  it("the same input always produces exactly the same schedule", () => {
    const acts = [
      a("A", 2),
      a("B", 5, [dep("A", "SS", 1)]),
      a("C", 3, [dep("A")]),
      gate("G", [dep("B"), dep("C")]),
    ];
    expect(run(acts)).toEqual(run(acts));
  });
  it("does not modify its input", () => {
    const acts = [a("A", 2), a("B", 5, [dep("A")])];
    const before = JSON.stringify(acts);
    run(acts);
    expect(JSON.stringify(acts)).toBe(before);
  });
});
