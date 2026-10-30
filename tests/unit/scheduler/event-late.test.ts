import { describe, expect, it } from "vitest";
import {
  addCalendarDays,
  applyEvent,
  createCalendar,
  fitToWindow,
  preparationLateness,
  WorkAxis,
} from "@/lib/scheduler";
import { syncExecutionActivities } from "@/lib/plan/execution";
import { GATE_KEYS, ensureStandardItems } from "@/lib/plan/standard";
import { templatePlan } from "@/lib/plan/templates";
import { ragStatus } from "@/lib/progress/metrics";
import { schedFromPlan } from "../../helpers/sched-from-plan";

// Sunday to Thursday week. The event is fixed; Execute Day 1 and 2 are pinned to its days.
const cal = createCalendar({ weekendDays: [5, 6], holidays: [] });
const START = "2027-03-07";
const plan = syncExecutionActivities(ensureStandardItems(templatePlan("EVENT_CONFERENCE")), 2).plan;
const goLiveId = plan.activities.find((a) => a.standardKey === GATE_KEYS.golive)!.id;
const day1 = plan.activities.find((a) => a.eventDay === 1)!;
const day2 = plan.activities.find((a) => a.eventDay === 2)!;
const byName = (n: string) => plan.activities.find((a) => a.name === n)!;

function run(event: { start: string; finish: string }) {
  const applied = applyEvent({
    activities: schedFromPlan(plan),
    goLiveId,
    calendar: cal,
    startDay: START,
    basis: "MOST_LIKELY",
    event,
  });
  const fit = fitToWindow({
    activities: applied.activities,
    calendar: cal,
    startDay: START,
    finishDay: applied.requestedFinish,
    bufferPct: 10,
    basis: "MOST_LIKELY",
  });
  const late = preparationLateness({
    activities: applied.activities,
    schedule: fit.schedule,
    calendar: cal,
    startDay: START,
  });
  return { applied, fit, late };
}

const TOO_SOON = { start: "2027-04-08", finish: "2027-04-09" }; // Thursday, Friday
const IN_TIME = { start: "2027-09-16", finish: "2027-09-17" };

describe("a fixed event the preparation cannot be ready for", () => {
  const { fit, late } = run(TOO_SOON);
  const f = (n: string) => fit.schedule.byId[n];

  it("keeps Execute Day N on the event's days, however late the preparation is", () => {
    expect(f(day1.id).start).toBe("2027-04-08");
    expect(f(day2.id).start).toBe("2027-04-09");
  });

  it("gives the event days negative float: they cannot start on the day they are held to", () => {
    expect(f(day1.id).totalFloat).toBeLessThan(0);
    expect(f(day2.id).totalFloat).toBeLessThan(0);
    expect(f(day1.id).isCritical).toBe(true);
  });

  it("gives negative float to what they wait for (the set-up chain back to Go-Live Approval), and only that", () => {
    expect(f(goLiveId).totalFloat).toBeLessThan(0);
    const preds = new Set<string>();
    const walk = (id: string) => {
      for (const d of plan.activities.find((a) => a.id === id)!.dependencies)
        if (!preds.has(d.predecessorId)) {
          preds.add(d.predecessorId);
          walk(d.predecessorId);
        }
    };
    walk(day1.id);
    expect(preds.has(goLiveId)).toBe(true);
    for (const id of preds)
      expect(f(id).totalFloat, plan.activities.find((a) => a.id === id)!.name).toBeLessThan(0);
    // Work that does not lead to the event (the control activities, the closing items after it) is not at risk.
    for (const n of ["Lessons Learned", "Formal Closure & Handover"])
      expect(f(byName(n).id).totalFloat, n).toBeGreaterThanOrEqual(0);
  });

  it("says how many working days the preparation finishes after Event Day 1, and it is the float of Day 1", () => {
    expect(late).toBeGreaterThan(0);
    expect(f(day1.id).totalFloat).toBe(-late!);
    // It is a count of working days: Day 1 really starts that many working days after its own day.
    const axis = new WorkAxis(cal, START);
    expect(f(day1.id).startIndex - axis.indexOnOrAfter("2027-04-08")).toBe(late);
  });

  it("the closer the event, the later the preparation (monotone)", () => {
    const lates = ["2027-04-08", "2027-05-06", "2027-06-03", "2027-07-01"].map(
      (d) => run({ start: d, finish: addCalendarDays(d, 1) }).late!
    );
    expect(lates).toEqual([...lates].sort((a, b) => b - a));
    expect(lates[0]).toBeGreaterThan(lates.at(-1)!);
  });
});

describe("an event the preparation is ready for", () => {
  const { fit, late } = run(IN_TIME);

  it("has no lateness and no negative float anywhere", () => {
    expect(late).toBe(0);
    for (const a of plan.activities)
      expect(fit.schedule.byId[a.id].totalFloat, a.name).toBeGreaterThanOrEqual(0);
  });

  it("the event days have float equal to the spare working days between the preparation and the event", () => {
    const f1 = fit.schedule.byId[day1.id];
    const axis = new WorkAxis(cal, START);
    expect(f1.totalFloat).toBe(axis.indexOnOrAfter("2027-09-16") - f1.startIndex);
    expect(f1.totalFloat).toBeGreaterThanOrEqual(0);
  });

  it("a plan with no execution days has nothing to measure", () => {
    const bare = ensureStandardItems(templatePlan("EVENT_CONFERENCE"));
    const acts = schedFromPlan(bare);
    const applied = applyEvent({
      activities: acts,
      goLiveId: bare.activities.find((a) => a.standardKey === GATE_KEYS.golive)!.id,
      calendar: cal,
      startDay: START,
      basis: "MOST_LIKELY",
      event: IN_TIME,
    });
    const fit2 = fitToWindow({
      activities: applied.activities,
      calendar: cal,
      startDay: START,
      finishDay: applied.requestedFinish,
      bufferPct: 10,
      basis: "MOST_LIKELY",
    });
    expect(
      preparationLateness({
        activities: applied.activities,
        schedule: fit2.schedule,
        calendar: cal,
        startDay: START,
      })
    ).toBeNull();
  });
});

describe("an event at risk is never green", () => {
  const base = {
    spi: 1,
    forecastFinish: "2027-06-01",
    baselineFinish: "2027-06-01",
    requestedFinish: "2027-06-01",
    amberPct: 95,
    redPct: 85,
  };

  it("RED when the preparation finishes after Event Day 1, even if every other number looks fine", () => {
    const r = ragStatus({ ...base, eventAtRiskDays: 3 });
    expect(r.rag).toBe("RED");
    expect(r.reasons.join(" ")).toContain(
      "Event at risk: preparation finishes 3 working days after Event Day 1"
    );
  });

  it("RED when the forecast finish is after the requested finish (a project baselined late)", () => {
    const r = ragStatus({ ...base, forecastFinish: "2027-06-10", baselineFinish: "2027-06-10" });
    expect(r.rag).toBe("RED");
  });

  it("GREEN only when nothing is wrong", () => {
    expect(ragStatus({ ...base, eventAtRiskDays: 0 }).rag).toBe("GREEN");
    expect(ragStatus(base).rag).toBe("GREEN");
  });

  it("says 'day' for one day", () => {
    expect(ragStatus({ ...base, eventAtRiskDays: 1 }).reasons.join(" ")).toContain(
      "1 working day after"
    );
  });
});
