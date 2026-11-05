import { describe, expect, it } from "vitest";
import {
  applyEvent,
  computePlanSchedule,
  createCalendar,
  effectiveStart,
  fitToWindow,
  WorkAxis,
} from "@/lib/scheduler";
import { syncExecutionActivities } from "@/lib/plan/execution";
import { GATE_KEYS, ensureStandardItems } from "@/lib/plan/standard";
import { templatePlan } from "@/lib/plan/templates";
import { preparationCountText, startPassedText } from "@/lib/progress/feasibility-text";
import { schedFromPlan } from "../../helpers/sched-from-plan";

// An earliest start that has already passed. Work cannot begin in the past, so Step 5, Step 6, the baseline readiness
// check and the dashboard all count from TODAY, and they agree (test run 4 was GREEN at baseline and RED the same day).
const cal = createCalendar({ weekendDays: [5, 6], holidays: [] }); // Sunday to Thursday week
const START = "2027-03-07"; // a Sunday
const TODAY = "2027-03-09"; // the Tuesday after: Sunday and Monday have gone
const EVENT = { start: "2027-09-16", finish: "2027-09-17" };
const plan = syncExecutionActivities(ensureStandardItems(templatePlan("CUSTOM")), 2).plan;
const goLiveId = plan.activities.find((a) => a.standardKey === GATE_KEYS.golive)!.id;

describe("effectiveStart", () => {
  it("is today when the earliest start has passed, before the first baseline", () => {
    expect(effectiveStart(START, TODAY, { frozen: false })).toBe(TODAY);
  });
  it("is the earliest start when it is today or later", () => {
    expect(effectiveStart(TODAY, TODAY, { frozen: false })).toBe(TODAY);
    expect(effectiveStart("2027-04-01", TODAY, { frozen: false })).toBe("2027-04-01");
  });
  it("stays as it was after the first baseline (work that began is pinned to when it did)", () => {
    expect(effectiveStart(START, TODAY, { frozen: true })).toBe(START);
  });
});

describe("the same figures before and after the baseline, on the same day", () => {
  const applied = (startDay: string) =>
    applyEvent({
      activities: schedFromPlan(plan),
      goLiveId,
      calendar: cal,
      startDay,
      basis: "MOST_LIKELY",
      event: EVENT,
    });

  // Before the baseline: the start is moved to today (what `prepare` does).
  const before = (() => {
    const a = applied(TODAY);
    return fitToWindow({
      activities: a.activities,
      calendar: cal,
      startDay: TODAY,
      finishDay: a.requestedFinish,
      bufferPct: 0,
      basis: "MOST_LIKELY",
    }).feasibility;
  })();

  // After it: the start stays, nothing is done, so unstarted work is held back to today (what the dashboard does).
  const after = (() => {
    const a = applied(START);
    return computePlanSchedule({
      activities: a.activities,
      calendar: cal,
      startDay: START,
      finishDay: a.requestedFinish,
      bufferPct: 0,
      basis: "MOST_LIKELY",
      progress: {},
      today: TODAY,
      frozenBuffer: { bufferBefore: {}, tailBuffer: 0 },
    }).feasibility;
  })();

  it("needed and available are the same, counted from today", () => {
    expect(after.preparation!.neededDays).toBe(before.preparation!.neededDays);
    expect(after.preparation!.availableDays).toBe(before.preparation!.availableDays);
    expect(after.spareDays).toBe(before.spareDays);
  });

  it("the days that have gone are not available any more", () => {
    const fromStart = new WorkAxis(cal, START).indexOnOrAfter(EVENT.start);
    const fromToday = new WorkAxis(cal, TODAY).indexOnOrAfter(EVENT.start);
    expect(fromStart - fromToday).toBe(2); // Sunday and Monday
    expect(after.preparation!.availableDays).toBe(fromToday);
  });

  it("reads as one sentence on every screen", () => {
    expect(preparationCountText(after.preparation!)).toBe(
      preparationCountText(before.preparation!)
    );
  });
});

describe("the note", () => {
  it("says the start has passed and from when the count is", () => {
    expect(startPassedText("2027-03-07", "2027-03-09")).toBe(
      "The earliest start (2027-03-07) has passed, so work is counted from today (2027-03-09)."
    );
    expect(startPassedText("2027-03-07", "2027-03-09", (d) => `<${d}>`)).toContain("<2027-03-07>");
  });
});
