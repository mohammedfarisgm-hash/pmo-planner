import { describe, expect, it } from "vitest";
import {
  applyEvent,
  computePlanSchedule,
  createCalendar,
  fitToWindow,
  WorkAxis,
} from "@/lib/scheduler";
import { syncExecutionActivities } from "@/lib/plan/execution";
import { GATE_KEYS, ensureStandardItems } from "@/lib/plan/standard";
import { templatePlan } from "@/lib/plan/templates";
import { feasibilityState } from "@/lib/progress/feasibility-text";
import { schedFromPlan } from "../../helpers/sched-from-plan";

// In a fixed-date project "needed vs available" counts the PREPARATION only: the working days up to Go-Live Approval
// against the working days before Event Day 1. The whole-project figures (critical path + contingency vs the window to
// the calculated finish) also contain the closing work after the event, so the two pairs can differ.
const cal = createCalendar({ weekendDays: [5, 6], holidays: [] });
const START = "2027-03-07";
const plan = syncExecutionActivities(ensureStandardItems(templatePlan("CUSTOM")), 2).plan;
const goLiveId = plan.activities.find((a) => a.standardKey === GATE_KEYS.golive)!.id;
const IN_TIME = { start: "2027-09-16", finish: "2027-09-17" };

type Tweak = (
  a: ReturnType<typeof schedFromPlan>[number]
) => ReturnType<typeof schedFromPlan>[number];

function run(event = IN_TIME, bufferPct = 10, tweak: Tweak = (a) => a) {
  const applied = applyEvent({
    activities: schedFromPlan(plan).map(tweak),
    goLiveId,
    calendar: cal,
    startDay: START,
    basis: "MOST_LIKELY",
    event,
  });
  return fitToWindow({
    activities: applied.activities,
    calendar: cal,
    startDay: START,
    finishDay: applied.requestedFinish,
    bufferPct,
    basis: "MOST_LIKELY",
  }).feasibility;
}

const longer =
  (names: (n: string) => boolean, by: number): Tweak =>
  (a) => {
    const n = plan.activities.find((p) => p.id === a.id)!.name;
    return names(n)
      ? {
          ...a,
          durationO: a.durationO + by,
          durationM: a.durationM + by,
          durationP: a.durationP + by,
        }
      : a;
  };

describe("preparation count of a fixed event", () => {
  const f = run();

  it("available = the working days from the earliest start to the day before Event Day 1", () => {
    const axis = new WorkAxis(cal, START);
    expect(f.preparation!.availableDays).toBe(axis.indexOnOrAfter(IN_TIME.start));
  });

  it("needed with contingency = needed + the contingency, and the spare days are available - needed", () => {
    const p = f.preparation!;
    expect(p.neededWithContingencyDays).toBe(p.neededDays + f.contingencyDays);
    expect(f.spareDays).toBe(p.availableDays - p.neededDays);
    expect(f.bareFits).toBe(true);
    expect(feasibilityState(f)).toBe(
      p.neededWithContingencyDays <= p.availableDays ? "ok" : "contingency"
    );
  });

  it("the two numbers can differ: the whole-project figures are not the preparation figures", () => {
    const p = f.preparation!;
    expect(f.windowDays).not.toBe(p.availableDays);
    expect(f.requiredDays).not.toBe(p.neededWithContingencyDays);
  });

  it("work after the event does not count: lengthening the closing work leaves the days needed and available untouched", () => {
    const g = run(
      IN_TIME,
      10,
      longer((n) => n === "Formal Closure & Handover", 15)
    );
    expect(g.preparation!.neededDays).toBe(f.preparation!.neededDays);
    expect(g.preparation!.availableDays).toBe(f.preparation!.availableDays);
    expect(g.requiredDays).toBeGreaterThan(f.requiredDays);
    // The contingency is a share of the preparation, so work after the event cannot change it, or the state.
    expect(g.contingencyDays).toBe(f.contingencyDays);
    expect(g.preparation!.neededWithContingencyDays).toBe(f.preparation!.neededWithContingencyDays);
    expect(g.spareDays).toBe(f.spareDays);
    expect(g.contingencyShortDays).toBe(f.contingencyShortDays);
    expect(feasibilityState(g)).toBe(feasibilityState(f));
  });

  it("work before the event does count", () => {
    const h = run(IN_TIME, 10, (a) => {
      // Every activity that leads to Go-Live Approval gets longer.
      const gate = plan.activities.find((p) => p.id === a.id)!;
      return gate.processGroup === "EXECUTING"
        ? {
            ...a,
            durationO: a.durationO + 3,
            durationM: a.durationM + 3,
            durationP: a.durationP + 3,
          }
        : a;
    });
    expect(h.preparation!.neededDays).toBeGreaterThan(f.preparation!.neededDays);
  });

  it("an event the preparation cannot meet is late by needed - available (red), and fits is false", () => {
    const soon = run({ start: "2027-04-08", finish: "2027-04-09" });
    const p = soon.preparation!;
    expect(p.neededDays).toBeGreaterThan(p.availableDays);
    expect(soon.preparationLateDays).toBe(p.neededDays - p.availableDays);
    expect(soon.fits).toBe(false);
    expect(feasibilityState(soon)).toBe("late");
  });

  it("contingency short = the contingency minus the spare days (amber), found by moving the event", () => {
    const base = run();
    const n = base.preparation!.neededDays;
    // Put the event so that spare is 1 working day: the 10% contingency then cannot fit.
    const axis = new WorkAxis(cal, START);
    const target = axis.dayAt(n + 1);
    const r = run({ start: target, finish: target });
    expect(r.preparation!.availableDays - r.preparation!.neededDays).toBe(1);
    expect(r.contingencyDays).toBeGreaterThan(1);
    expect(feasibilityState(r)).toBe("contingency");
    expect(r.spareDays).toBe(1);
    expect(r.contingencyShortDays).toBe(r.contingencyDays - 1);
  });

  it("the contingency is the buffer % of the preparation (rounded up), not of the whole critical path (see the closing-work test)", () => {
    const p = f.preparation!;
    expect(f.contingencyDays).toBe(Math.ceil(p.neededDays * 0.1 - 1e-9));
  });

  it("the old rule stays when there is no fixed date to be ready for", () => {
    const applied = applyEvent({
      activities: schedFromPlan(plan),
      goLiveId,
      calendar: cal,
      startDay: START,
      basis: "MOST_LIKELY",
      event: IN_TIME,
    });
    const g = fitToWindow({
      activities: applied.activities,
      calendar: cal,
      startDay: START,
      finishDay: applied.requestedFinish,
      bufferPct: 10,
      basis: "MOST_LIKELY",
      noPreparationCount: true,
    }).feasibility;
    expect(g.preparation).toBeNull();
    expect(g.contingencyDays).toBe(Math.ceil(g.criticalPathDays * 0.1 - 1e-9));
  });

  it("a plan without a fixed event has no preparation count", () => {
    const bare = ensureStandardItems(templatePlan("CUSTOM"));
    const fit = fitToWindow({
      activities: schedFromPlan(bare),
      calendar: cal,
      startDay: START,
      finishDay: "2027-12-30",
      bufferPct: 10,
      basis: "MOST_LIKELY",
    }).feasibility;
    expect(fit.preparation).toBeNull();
  });
});

describe("after a baseline (frozen contingency) the preparation count is the same", () => {
  it("reports the contingency the baseline set aside, not zero", () => {
    const applied = applyEvent({
      activities: schedFromPlan(plan),
      goLiveId,
      calendar: cal,
      startDay: START,
      basis: "MOST_LIKELY",
      event: IN_TIME,
    });
    const input = {
      activities: applied.activities,
      calendar: cal,
      startDay: START,
      finishDay: applied.requestedFinish,
      bufferPct: 10,
      basis: "MOST_LIKELY" as const,
    };
    const before = fitToWindow(input);
    const after = computePlanSchedule({
      ...input,
      frozenBuffer: { bufferBefore: before.bufferBefore, tailBuffer: before.tailBuffer },
    });
    expect(before.feasibility.contingencyDays).toBeGreaterThan(0);
    expect(after.feasibility.contingencyDays).toBe(before.feasibility.contingencyDays);
    expect(after.feasibility.preparation).toEqual(before.feasibility.preparation);
  });
});
