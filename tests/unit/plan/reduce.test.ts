import { describe, expect, it } from "vitest";
import { reduceTransitive } from "@/lib/plan/reduce";
import { ensureStandardItems } from "@/lib/plan/standard";
import { syncExecutionActivities } from "@/lib/plan/execution";
import { PROJECT_TYPES } from "@/lib/plan/project-types";
import { templatePlan } from "@/lib/plan/templates";
import type { DependencyType, Plan, PlanActivity } from "@/lib/plan/types";
import { createCalendar, fitToWindow, schedulePlan } from "@/lib/scheduler";
import { rng } from "../../helpers/sched";
import { schedFromPlan } from "../../helpers/sched-from-plan";

const act = (
  id: string,
  deps: [string, DependencyType?, number?][] = [],
  durationM = 2
): PlanActivity => ({
  id,
  workstreamId: "w",
  parentId: null,
  wbsCode: "",
  name: id,
  description: "",
  deliverable: "",
  processGroup: "EXECUTING",
  durationO: durationM,
  durationM,
  durationP: durationM,
  effortHours: null,
  ownerRole: "",
  isMilestone: false,
  isGate: false,
  standardKey: null,
  dependencies: deps.map(([predecessorId, type = "FS", lagDays = 0]) => ({
    predecessorId,
    type,
    lagDays,
  })),
});
const planOf = (...a: PlanActivity[]): Plan => ({
  workstreams: [{ id: "w", name: "W", description: "" }],
  activities: a,
});
const predsOf = (p: Plan, id: string) =>
  p.activities.find((a) => a.id === id)!.dependencies.map((d) => d.predecessorId);

describe("transitive reduction of finish-to-start links", () => {
  it("drops a link that the path through another activity already implies", () => {
    const r = reduceTransitive(planOf(act("A"), act("B", [["A"]]), act("C", [["A"], ["B"]])));
    expect(r.removed).toBe(1);
    expect(predsOf(r.plan, "C")).toEqual(["B"]);
    expect(r.notes[0]).toContain('"C" no longer lists "A"');
  });

  it("works through a longer path and for several links at once", () => {
    const r = reduceTransitive(
      planOf(
        act("A"),
        act("B", [["A"]]),
        act("C", [["B"]]),
        act("D", [["A"], ["B"], ["C"]]),
        act("E", [["C"], ["D"]])
      )
    );
    expect(predsOf(r.plan, "D")).toEqual(["C"]);
    expect(predsOf(r.plan, "E")).toEqual(["D"]);
    expect(r.removed).toBe(3);
  });

  it("keeps a link when nothing else implies it", () => {
    const p = planOf(act("A"), act("B"), act("C", [["A"], ["B"]]));
    const r = reduceTransitive(p);
    expect(r.removed).toBe(0);
    expect(r.plan).toBe(p);
  });

  it("keeps a lagged link that the path does not cover, and drops one it does", () => {
    // A -> C with a lag of 3; the path A -> B -> C only carries 0.
    const kept = reduceTransitive(
      planOf(act("A"), act("B", [["A"]]), act("C", [["A", "FS", 3], ["B"]]))
    );
    expect(predsOf(kept.plan, "C")).toEqual(["A", "B"]);
    // The path carries 2 + 1 = 3: the same constraint, so the direct link goes.
    const dropped = reduceTransitive(
      planOf(
        act("A"),
        act("B", [["A", "FS", 2]]),
        act("C", [
          ["A", "FS", 3],
          ["B", "FS", 1],
        ])
      )
    );
    expect(predsOf(dropped.plan, "C")).toEqual(["B"]);
  });

  it("never touches start-to-start, finish-to-finish, start-to-finish or lead links", () => {
    const p = planOf(
      act("A"),
      act("B", [["A"]]),
      act("C", [["A", "SS"], ["B"]]),
      act("D", [["A", "FF"], ["B"]]),
      act("E", [["A", "SF"], ["B"]]),
      act("F", [["A", "FS", -1], ["B"]])
    );
    const r = reduceTransitive(p);
    expect(r.removed).toBe(0);
  });

  it("is idempotent", () => {
    const once = reduceTransitive(
      planOf(act("A"), act("B", [["A"]]), act("C", [["A"], ["B"]]))
    ).plan;
    expect(reduceTransitive(once).removed).toBe(0);
  });

  it("reduces the links a template plan gets from the standard-item wiring", () => {
    let total = 0;
    for (const type of PROJECT_TYPES)
      total += reduceTransitive(ensureStandardItems(templatePlan(type))).removed;
    expect(total).toBeGreaterThan(0);
  });
});

describe("removing the links never moves a date", () => {
  const cal = createCalendar({ weekendDays: [5, 6], holidays: ["2027-03-24"] });
  const same = (plan: Plan, bufferPct = 10) => {
    const reduced = reduceTransitive(plan).plan;
    for (const p of [plan, reduced]) void p;
    const run = (pl: Plan) =>
      fitToWindow({
        activities: schedFromPlan(pl),
        calendar: cal,
        startDay: "2027-03-07",
        finishDay: "2029-12-30",
        bufferPct,
        basis: "MOST_LIKELY",
      });
    const a = run(plan);
    const b = run(reduced);
    expect(b.feasibility.projectedFinish).toBe(a.feasibility.projectedFinish);
    expect(b.feasibility.requiredDays).toBe(a.feasibility.requiredDays);
    expect(b.bufferBefore).toEqual(a.bufferBefore);
    for (const x of plan.activities) {
      const s1 = a.schedule.byId[x.id];
      const s2 = b.schedule.byId[x.id];
      expect([s2.startIndex, s2.finishIndex, s2.start, s2.finish], x.name).toEqual([
        s1.startIndex,
        s1.finishIndex,
        s1.start,
        s1.finish,
      ]);
    }
    return reduceTransitive(plan).removed;
  };

  it("every template, with and without execution days, with and without buffer", () => {
    for (const type of PROJECT_TYPES) {
      const std = ensureStandardItems(templatePlan(type));
      same(std, 0);
      same(std, 15);
      same(syncExecutionActivities(std, 3).plan, 10);
    }
  });

  it("500 random plans with random lags and link types", () => {
    const r = rng(8472);
    let removedTotal = 0;
    for (let trial = 0; trial < 500; trial++) {
      const n = r.int(4, 16);
      const acts: PlanActivity[] = [];
      for (let i = 0; i < n; i++) {
        const deps: [string, DependencyType?, number?][] = [];
        for (let j = 0; j < i; j++)
          if (r.chance(0.45))
            deps.push([
              `t${j}`,
              r.chance(0.8) ? "FS" : (["SS", "FF", "SF"] as const)[r.int(0, 2)],
              r.chance(0.7) ? 0 : r.int(-1, 3),
            ]);
        acts.push(act(`t${i}`, deps, r.int(1, 6)));
      }
      removedTotal += same(planOf(...acts), r.chance(0.5) ? 0 : 10);
    }
    // The test is only meaningful if it actually removed links.
    expect(removedTotal).toBeGreaterThan(200);
  }, 60_000);

  it("schedules from the same indices on a plan with start-to-start links and lags", () => {
    const p = planOf(
      act("A", [], 5),
      act("B", [["A", "SS", 2]], 3),
      act("C", [["A"], ["B"]], 2),
      act("D", [["A"], ["C"]], 2)
    );
    const before = schedulePlan(schedFromPlan(p), { calendar: cal, startDay: "2027-03-07" });
    const after = schedulePlan(schedFromPlan(reduceTransitive(p).plan), {
      calendar: cal,
      startDay: "2027-03-07",
    });
    expect(after.finishIndex).toBe(before.finishIndex);
    expect(after.byId.D.startIndex).toBe(before.byId.D.startIndex);
  });
});
