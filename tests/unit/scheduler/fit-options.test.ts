import { describe, expect, it } from "vitest";
import {
  WorkAxis,
  apportion,
  applyChanges,
  bufferDaysFor,
  buildOptionFromChanges,
  buildOptions,
  createCalendar,
  deferCandidates,
  fitToWindow,
  parallelizeCandidates,
  resourceCandidates,
  schedulePlan,
  type FitInput,
  type SchedActivity,
} from "@/lib/scheduler";
import { a, dep, gate } from "../../helpers/sched";

const cal = createCalendar(); // Friday and Saturday off
const START = "2027-03-07";
const axis = new WorkAxis(cal, START);
const dayAt = (i: number) => axis.dayAt(i);

/** T1(10) -> G1 -> T2(10) -> G2 -> T3(10) -> G3: a 30-working-day critical path with three gates. */
const gated = (): SchedActivity[] => [
  a("T1", 10),
  gate("G1", [dep("T1")]),
  a("T2", 10, [dep("G1")]),
  gate("G2", [dep("T2")]),
  a("T3", 10, [dep("G2")]),
  gate("G3", [dep("T3")]),
];
const input = (
  acts: SchedActivity[],
  windowEndIndex: number,
  over: Partial<FitInput> = {}
): FitInput => ({
  activities: acts,
  calendar: cal,
  startDay: START,
  finishDay: dayAt(windowEndIndex),
  bufferPct: 10,
  basis: "MOST_LIKELY",
  ...over,
});

describe("buffer arithmetic", () => {
  it("contingency is a percentage of the critical path, rounded up to whole days", () => {
    expect(bufferDaysFor(38, 10)).toBe(4);
    expect(bufferDaysFor(40, 10)).toBe(4); // exactly 4.0: floating point must not make it 5
    expect(bufferDaysFor(30, 10)).toBe(3);
    expect(bufferDaysFor(1, 10)).toBe(1);
  });
  it("is zero when there is nothing to protect or no buffer is wanted", () => {
    expect(bufferDaysFor(0, 10)).toBe(0);
    expect(bufferDaysFor(30, 0)).toBe(0);
    expect(bufferDaysFor(30, -5)).toBe(0);
    expect(bufferDaysFor(30, Number.NaN)).toBe(0);
  });
  it("apportion splits a total into whole numbers that add up exactly, in proportion", () => {
    expect(apportion(3, [10, 10, 10])).toEqual([1, 1, 1]);
    expect(apportion(4, [10, 10, 10]).reduce((x, y) => x + y)).toBe(4);
    expect(apportion(10, [1, 3])).toEqual([2, 8]); // 2.5 and 7.5: the tie goes to the later gate
    expect(apportion(5, [0, 10])).toEqual([0, 5]);
    expect(apportion(7, [2, 2, 2]).reduce((x, y) => x + y)).toBe(7);
  });
  it("apportion with no usable proportions puts everything on the last one", () => {
    expect(apportion(4, [0, 0, 0])).toEqual([0, 0, 4]);
    expect(apportion(0, [1, 2])).toEqual([0, 0]);
    expect(apportion(3, [])).toEqual([]);
  });
});

describe("fit to window: it fits", () => {
  const fit = fitToWindow(input(gated(), 39)); // a 40 working-day window
  it("reports the critical path, the buffer, the length needed and the slack", () => {
    expect(fit.feasibility).toMatchObject({
      fits: true,
      criticalPathDays: 30,
      bufferDays: 3,
      requiredDays: 33,
      windowDays: 40,
      slackDays: 7,
      shortfallDays: 0,
      startAdjusted: false,
    });
  });
  it("the projected finish is the last working day of the buffered schedule", () => {
    expect(fit.feasibility.projectedFinish).toBe(dayAt(32));
  });
  it("distributes the buffer BEFORE the gates, in proportion to the work leading up to each", () => {
    expect(fit.bufferBefore).toEqual({ G1: 1, G2: 1, G3: 1 });
    expect(fit.tailBuffer).toBe(0);
  });
  it("the buffer shifts each gate (and the work after it) later by the buffer ahead of it", () => {
    const plain = schedulePlan(gated(), { calendar: cal, startDay: START });
    expect(fit.schedule.byId.G1.startIndex).toBe(plain.byId.G1.startIndex + 1);
    expect(fit.schedule.byId.T2.startIndex).toBe(plain.byId.T2.startIndex + 1);
    expect(fit.schedule.byId.G2.startIndex).toBe(plain.byId.G2.startIndex + 2);
    expect(fit.schedule.byId.G3.startIndex).toBe(plain.byId.G3.startIndex + 3);
    expect(fit.schedule.finishIndex).toBe(33);
  });
  it("schedules as soon as possible: the work starts on the first day", () => {
    expect(fit.schedule.byId.T1.start).toBe(START);
  });
  it("a slack of exactly zero still fits", () => {
    const f = fitToWindow(input(gated(), 32)).feasibility;
    expect(f).toMatchObject({ fits: true, slackDays: 0, windowDays: 33 });
  });
  it("no buffer: the required length is the critical path", () => {
    const f = fitToWindow(input(gated(), 39, { bufferPct: 0 })).feasibility;
    expect(f).toMatchObject({ requiredDays: 30, bufferDays: 0, fits: true });
  });
  it("a plan with no gates carries the whole buffer at the end", () => {
    const f = fitToWindow(input([a("T", 10)], 39));
    expect(f.tailBuffer).toBe(1);
    expect(f.bufferBefore).toEqual({});
    expect(f.feasibility).toMatchObject({ requiredDays: 11, projectedFinish: dayAt(10) });
  });
  it("an empty plan fits any window", () => {
    expect(fitToWindow(input([], 5)).feasibility).toMatchObject({ fits: true, requiredDays: 0 });
  });
});

describe("fit to window: it does not fit", () => {
  const f = fitToWindow(input(gated(), 31)).feasibility; // 32 days of window, 33 needed
  it("is a feasibility warning with the exact shortfall and the date it would finish", () => {
    expect(f).toMatchObject({
      fits: false,
      windowDays: 32,
      requiredDays: 33,
      shortfallDays: 1,
      slackDays: 0,
    });
    expect(f.projectedFinish).toBe(dayAt(32));
  });
  it("a finish date before the start is infeasible", () => {
    const x = fitToWindow(input(gated(), 0, { finishDay: "2027-03-01" })).feasibility;
    expect(x).toMatchObject({ fits: false, windowDays: 0, requiredDays: 33 });
  });
  it("a start on a weekend is moved to the next working day and flagged", () => {
    const x = fitToWindow(input(gated(), 50, { startDay: "2027-03-12" })).feasibility;
    expect(x).toMatchObject({ startAdjusted: true, startDay: "2027-03-14" });
  });
  it("rejects a malformed finish date", () => {
    expect(() => fitToWindow(input(gated(), 5, { finishDay: "soon" }))).toThrow();
  });
});

describe("feasibility options", () => {
  const tight = () => {
    const inp = input(gated(), 24); // 25-day window, 33 needed
    return { inp, fit: fitToWindow(inp) };
  };

  it("there are none when the plan fits", () => {
    const inp = input(gated(), 39);
    expect(buildOptions(inp, fitToWindow(inp))).toEqual([]);
  });

  it("offers the spec's options in the spec's order", () => {
    const { inp, fit } = tight();
    const ids = buildOptions(inp, fit).map((o) => o.id);
    const order = ["extend", "start_earlier", "parallelize", "defer", "resources", "remove_buffer"];
    expect(ids[0]).toBe("extend");
    expect(ids).toContain("remove_buffer");
    const positions = ids.map((id) => order.indexOf(id));
    expect(positions).toEqual([...positions].sort((x, y) => x - y));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("every preview is exactly what you get by really applying the change and re-scheduling", () => {
    const { inp, fit } = tight();
    for (const o of buildOptions(inp, fit)) {
      const after = fitToWindow(applyChanges(inp, o.changes)).feasibility;
      expect(o.preview.fits, o.id).toBe(after.fits);
      expect(o.preview.requiredDays, o.id).toBe(after.requiredDays);
      expect(o.preview.shortfallDays, o.id).toBe(after.shortfallDays);
      expect(o.preview.projectedFinish, o.id).toBe(after.projectedFinish);
      expect(o.resolves, o.id).toBe(after.fits);
    }
  });

  it("(a) extend: moves the finish date to when the schedule finishes, and then it fits with nothing to spare", () => {
    const { inp, fit } = tight();
    const o = buildOptions(inp, fit).find((x) => x.id === "extend")!;
    expect(o.changes).toHaveLength(1);
    expect(o.changes[0]).toMatchObject({ kind: "finishDate", to: fit.feasibility.projectedFinish });
    expect(o.resolves).toBe(true);
    expect(o.preview).toMatchObject({
      fits: true,
      slackDays: 0,
      finishDay: fit.feasibility.projectedFinish,
      savedDays: 0,
    });
  });

  it("(e) remove the buffer: gives back exactly the buffer, with a risk note", () => {
    const inp = input(gated(), 29); // 30-day window: it fits only without the 3-day buffer
    const fit = fitToWindow(inp);
    const o = buildOptions(inp, fit).find((x) => x.id === "remove_buffer")!;
    expect(o.resolves).toBe(true);
    expect(o.preview).toMatchObject({ fits: true, requiredDays: 30, savedDays: 3 });
    expect(o.riskNote).toMatch(/no contingency/i);
  });

  it("(e) is not offered when there is no buffer to remove", () => {
    const inp = input(gated(), 24, { bufferPct: 0 });
    expect(buildOptions(inp, fitToWindow(inp)).map((o) => o.id)).not.toContain("remove_buffer");
  });

  it("(b) parallelize: proposes starting a critical task when the one before it is half done", () => {
    const acts = [a("A", 10), a("B", 10, [dep("A")]), a("C", 10, [dep("B")])];
    const inp = input(acts, 19, { bufferPct: 0 }); // 20-day window, 30 needed
    const fit = fitToWindow(inp);
    const o = buildOptions(inp, fit).find((x) => x.id === "parallelize")!;
    expect(o).toBeDefined();
    expect(o.changes.length).toBeGreaterThan(0);
    for (const c of o.changes) {
      expect(c).toMatchObject({ kind: "dependency", from: "FS", to: "SS", lagDays: 5 });
    }
    expect(o.preview.savedDays).toBeGreaterThan(0);
    expect(o.preview.requiredDays).toBeLessThan(30);
    // Applied, the successor really does start 5 working days after its predecessor starts.
    const s = fitToWindow(applyChanges(inp, o.changes)).schedule;
    const link = o.changes[0];
    if (link.kind === "dependency")
      expect(s.byId[link.activityId].startIndex).toBe(s.byId[link.predecessorId].startIndex + 5);
  });

  it("(b) only ever proposes links that already exist between two critical tasks", () => {
    const acts = [
      a("A", 10),
      a("B", 10, [dep("A")]),
      a("X", 2),
      a("Y", 4, [dep("X")]),
      a("C", 10, [dep("B")]),
    ];
    const inp = input(acts, 19, { bufferPct: 0 });
    const fit = fitToWindow(inp);
    const real = new Set(
      acts.flatMap((x) => x.dependencies.map((d) => `dependency:${x.id}:${d.predecessorId}`))
    );
    for (const c of parallelizeCandidates(inp, fit)) {
      expect(real.has(c.key)).toBe(true);
      if (c.kind === "dependency") {
        expect(fit.schedule.byId[c.activityId].isCritical).toBe(true);
        expect(fit.schedule.byId[c.predecessorId].isCritical).toBe(true);
      }
    }
    expect(parallelizeCandidates(inp, fit).map((c) => c.key)).not.toContain("dependency:Y:X");
  });

  it("(b) never overlaps work through a gate or milestone, or a predecessor shorter than 2 days", () => {
    const acts = [a("A", 1), a("B", 10, [dep("A")]), gate("G", [dep("B")]), a("C", 10, [dep("G")])];
    const inp = input(acts, 9, { bufferPct: 0 });
    const keys = parallelizeCandidates(inp, fitToWindow(inp)).map((c) => c.key);
    expect(keys).not.toContain("dependency:B:A"); // A is 1 day
    expect(keys).not.toContain("dependency:G:B"); // the successor is a gate
    expect(keys).not.toContain("dependency:C:G"); // the predecessor is a gate
  });

  it("(c) defer: removes critical, non-standard work, and the plan still schedules", () => {
    const acts = [
      a("A", 10, [], { protected: true }),
      a("B", 8, [dep("A")]),
      a("C", 6, [dep("B")]),
      a("D", 10, [dep("C")], { protected: true }),
    ];
    const inp = input(acts, 29, { bufferPct: 0 }); // 30-day window, 34 needed
    const fit = fitToWindow(inp);
    const o = buildOptions(inp, fit).find((x) => x.id === "defer")!;
    expect(o).toBeDefined();
    const removed = o.changes.map((c) => (c.kind === "remove" ? c.activityId : ""));
    expect(removed).not.toContain("A");
    expect(removed).not.toContain("D");
    expect(removed.every((id) => ["B", "C"].includes(id))).toBe(true);
    expect(o.resolves).toBe(true);
    const after = fitToWindow(applyChanges(inp, o.changes));
    for (const id of removed) expect(after.schedule.byId[id]).toBeUndefined();
    expect(after.feasibility.fits).toBe(true);
  });

  it("(c) never proposes gates, milestones, standard items, or the only child of a group", () => {
    const acts = [
      a("P", 0),
      a("ONLY", 10, [], { parentId: "P" }),
      a("STD", 10, [dep("ONLY")], { protected: true }),
      gate("G", [dep("STD")]),
      a("LAST", 5, [dep("G")]),
    ];
    const inp = input(acts, 9, { bufferPct: 0 });
    const keys = deferCandidates(inp, fitToWindow(inp)).map((c) => c.key);
    expect(keys).toEqual(["remove:LAST"]);
  });

  it("(c) removing work keeps what came after it from jumping to the start", () => {
    const acts = [a("A", 5), a("B", 5, [dep("A")]), a("C", 5, [dep("B")])];
    const next = applyChanges(input(acts, 40), [
      { key: "remove:B", kind: "remove", activityId: "B", label: "" },
    ]);
    expect(next.activities.map((x) => x.id)).toEqual(["A", "C"]);
    expect(
      next.activities.find((x) => x.id === "C")!.dependencies.map((d) => d.predecessorId)
    ).toEqual(["A"]);
  });

  it("(d) resources: shortens critical tasks to three quarters and keeps O <= M <= P", () => {
    const acts = [
      a("A", 12, [], { durationO: 8, durationM: 12, durationP: 20 }),
      a("B", 8, [dep("A")]),
    ];
    const inp = input(acts, 14, { bufferPct: 0 }); // 15-day window, 20 needed
    const fit = fitToWindow(inp);
    const cands = resourceCandidates(inp, fit);
    expect(cands.length).toBe(2);
    for (const c of cands)
      if (c.kind === "duration") {
        expect(c.to.m).toBeLessThan(c.from.m);
        expect(c.to.o).toBeLessThanOrEqual(c.to.m);
        expect(c.to.m).toBeLessThanOrEqual(c.to.p);
      }
    const o = buildOptions(inp, fit).find((x) => x.id === "resources")!;
    expect(o.preview.savedDays).toBeGreaterThan(0);
    expect(o.riskNote).toMatch(/cost|people/i);
    expect(applyChanges(inp, o.changes).activities.find((x) => x.id === "A")!.durationM).toBe(9);
  });

  it("(d) offers nothing for tasks that are too short to shorten", () => {
    const acts = [a("A", 1), a("B", 2, [dep("A")])];
    const inp = input(acts, 0, { bufferPct: 0 });
    expect(resourceCandidates(inp, fitToWindow(inp))).toEqual([]);
  });

  it("an option that cannot help is left out rather than shown as empty", () => {
    // One protected 1-day task: nothing to overlap, defer or shorten. Only moving the finish or the start can help.
    const acts = [a("A", 1, [], { protected: true }), gate("G", [dep("A")])];
    const inp = input(acts, 0, { bufferPct: 0, finishDay: "2027-03-01" });
    const ids = buildOptions(inp, fitToWindow(inp)).map((o) => o.id);
    expect(ids).toEqual(["extend", "start_earlier"]);
  });

  it("an option can fall short: it is shown with its honest result, not as a fix", () => {
    const acts = [a("A", 10), a("B", 10, [dep("A")])];
    const inp = input(acts, 4, { bufferPct: 0 }); // 5-day window, 20 needed
    const o = buildOptions(inp, fitToWindow(inp)).find((x) => x.id === "parallelize")!;
    expect(o.resolves).toBe(false);
    expect(o.preview.shortfallDays).toBeGreaterThan(0);
  });

  it("a hand-picked subset of changes can be previewed too", () => {
    const { inp, fit } = tight();
    const all = buildOptions(inp, fit).find((x) => x.id === "resources");
    if (!all) return;
    const one = buildOptionFromChanges("resources", inp, fit, all.changes.slice(0, 1))!;
    expect(one.changes).toHaveLength(1);
    expect(one.preview.savedDays).toBeLessThanOrEqual(all.preview.savedDays);
    expect(buildOptionFromChanges("resources", inp, fit, [])).toBeNull();
  });

  it("applying changes never modifies the original input", () => {
    const { inp, fit } = tight();
    const before = JSON.stringify(inp);
    for (const o of buildOptions(inp, fit)) applyChanges(inp, o.changes);
    expect(JSON.stringify(inp)).toBe(before);
  });
});

describe("buffer when the gates are NOT on the critical chain", () => {
  // A 40-day task runs alongside a short gated chain: the gate sits far from the end of the project.
  const offChain = (): SchedActivity[] => [a("LONG", 40), a("S", 5), gate("G", [dep("S")])];

  it("the plan still needs the critical path PLUS the buffer: contingency is never absorbed by float", () => {
    const f = fitToWindow(input(offChain(), 60));
    expect(f.feasibility).toMatchObject({ criticalPathDays: 40, bufferDays: 4, requiredDays: 44 });
    expect(f.bufferBefore).toEqual({ G: 4 }); // still placed before the gate...
    expect(f.tailBuffer).toBe(4); // ...but it did not lengthen the project, so it is carried at the end
    expect(f.feasibility.projectedFinish).toBe(dayAt(43));
  });

  it("the gate itself still moves later by its buffer", () => {
    const plain = schedulePlan(offChain(), { calendar: cal, startDay: START });
    const f = fitToWindow(input(offChain(), 60));
    expect(f.schedule.byId.G.startIndex).toBe(plain.byId.G.startIndex + 4);
  });

  it("a buffer that DOES lengthen the project is not counted twice", () => {
    const f = fitToWindow(input(gated(), 60));
    expect(f.feasibility.requiredDays).toBe(33); // 30 + 3, not 36
    expect(f.tailBuffer).toBe(0);
  });

  it("so a window that only fits without the buffer offers to remove it", () => {
    const inp = input(offChain(), 41); // 42-day window: 40 fits, 44 does not
    const opts = buildOptions(inp, fitToWindow(inp));
    const o = opts.find((x) => x.id === "remove_buffer")!;
    expect(o).toBeDefined();
    expect(o.resolves).toBe(true);
    expect(o.preview).toMatchObject({ requiredDays: 40, savedDays: 4 });
  });
});
