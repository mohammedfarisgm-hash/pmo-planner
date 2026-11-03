import { describe, expect, it } from "vitest";
import {
  WorkAxis,
  applyEvent,
  createCalendar,
  fitToWindow,
  schedulePlan,
  type SchedActivity,
} from "@/lib/scheduler";
import { syncExecutionActivities } from "@/lib/plan/execution";
import { GATE_KEYS, RUN_UNTIL_CLOSURE_KEYS, ensureStandardItems } from "@/lib/plan/standard";
import { PROJECT_TYPES } from "@/lib/plan/project-types";
import { templatePlan } from "@/lib/plan/templates";
import { feasibilityState } from "@/lib/progress/feasibility-text";
import { schedFromPlan } from "../../helpers/sched-from-plan";

// "As late as possible": preparation the plan wants just before the event (set-up, rehearsal, final readiness review)
// finishes on the working day before Event Day 1 instead of weeks ahead, and the feasibility numbers do not change.
const cal = createCalendar({ weekendDays: [5, 6], holidays: [] }); // Friday and Saturday off
const START = "2026-11-01";
const THU_EVENT = { start: "2027-02-04", finish: "2027-02-05" }; // Thursday and Friday
const plan = syncExecutionActivities(ensureStandardItems(templatePlan("EVENT_CONFERENCE")), 2).plan;
const goLiveId = plan.activities.find((a) => a.standardKey === GATE_KEYS.golive)!.id;
const idOf = (name: string) => plan.activities.find((a) => a.name === name)!.id;
const SETUP = "Venue set-up and technical rehearsal";
const REVIEW = "Final readiness review";

function run(event = THU_EVENT, flag = true, bufferPct = 10) {
  const acts = schedFromPlan(plan).map((a) => ({
    ...a,
    finishBeforeEvent: flag ? a.finishBeforeEvent : false,
  }));
  const applied = applyEvent({
    activities: acts,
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
    bufferPct,
    basis: "MOST_LIKELY",
  });
  return { applied, fit };
}

/** The last working day before `day`. */
const dayBefore = (day: string) => {
  const axis = new WorkAxis(cal, START);
  return axis.dayAt(axis.indexOnOrAfter(day) - 1);
};

describe("as late as possible before the event", () => {
  it("the template flags set-up, rehearsal and the final readiness review", () => {
    const flagged = plan.activities.filter((a) => a.finishBeforeEvent).map((a) => a.name);
    expect(flagged.sort()).toEqual([REVIEW, SETUP].sort());
  });

  it("set-up ends the working day before Event Day 1", () => {
    const { fit } = run();
    expect(fit.schedule.byId[idOf(SETUP)].finish).toBe(dayBefore(THU_EVENT.start)); // Wednesday 3 Feb
    expect(fit.schedule.byId[idOf(SETUP)].finish).toBe("2027-02-03");
  });

  it("the final readiness review also ends just before the event, and Go-Live Approval is that day", () => {
    const { fit } = run();
    expect(fit.schedule.byId[idOf(REVIEW)].finish).toBe("2027-02-03");
    expect(fit.schedule.byId[goLiveId].finish).toBe("2027-02-03");
    // The event itself is still on its own days.
    expect(fit.schedule.byId[idOf("Execute Day 1")].start).toBe("2027-02-04");
  });

  it("an event whose first day is a weekend day: set-up ends the last working day before it", () => {
    // Friday 5 Feb is a weekend day in this calendar: the last working day before it is Thursday 4 Feb.
    const { fit } = run({ start: "2027-02-05", finish: "2027-02-06" });
    expect(fit.schedule.byId[idOf(SETUP)].finish).toBe("2027-02-04");
  });

  it("without the option the same work is as early as its links allow (weeks ahead)", () => {
    const { fit } = run(THU_EVENT, false);
    expect(fit.schedule.byId[idOf(SETUP)].finish < "2027-01-15").toBe(true);
  });

  it("the preparation count, contingency, fit and state do not change", () => {
    const on = run().fit.feasibility;
    const off = run(THU_EVENT, false).fit.feasibility;
    expect(on.preparation).toEqual(off.preparation);
    expect(on.contingencyDays).toBe(off.contingencyDays);
    expect(on.spareDays).toBe(off.spareDays);
    expect(on.contingencyShortDays).toBe(off.contingencyShortDays);
    expect(on.fits).toBe(off.fits);
    expect(feasibilityState(on)).toBe(feasibilityState(off));
    expect(on.projectedFinish).toBe(off.projectedFinish);
  });

  it("Go-Live Approval carries no contingency lead-in (the slack is the idle time before the work)", () => {
    const { fit } = run();
    expect(fit.bufferBefore[goLiveId] ?? 0).toBe(0);
    // The contingency still exists and sits before the earlier gates.
    const total = Object.values(fit.bufferBefore).reduce((a, b) => a + b, 0) + fit.tailBuffer;
    expect(total).toBe(fit.feasibility.contingencyDays);
    expect(total).toBeGreaterThan(0);
  });

  it("an event the preparation cannot meet is still late (red), with the same lateness as without the option", () => {
    const soon = { start: "2026-12-15", finish: "2026-12-16" };
    const on = run(soon).fit.feasibility;
    const off = run(soon, false).fit.feasibility;
    expect(on.bareFits).toBe(false);
    expect(on.preparationLateDays).toBe(off.preparationLateDays);
    expect(on.preparationLateDays).toBeGreaterThan(0);
  });

  it("a short contingency is still amber, not red", () => {
    // Find an event date where the preparation fits bare but the contingency does not.
    let found: { start: string; finish: string } | null = null;
    for (let d = 1; d < 400 && !found; d++) {
      const day = new Date(Date.UTC(2026, 11, d)).toISOString().slice(0, 10);
      const f = run({ start: day, finish: day }).fit.feasibility;
      if (f.bareFits && !f.fits) found = { start: day, finish: day };
    }
    expect(found).not.toBeNull();
    const on = run(found!).fit.feasibility;
    const off = run(found!, false).fit.feasibility;
    expect(feasibilityState(on)).toBe("contingency");
    expect(on.contingencyShortDays).toBe(off.contingencyShortDays);
  });

  it("the option does nothing without an event (no dates to be just before)", () => {
    const acts = schedFromPlan(plan);
    const a = schedulePlan(acts, { calendar: cal, startDay: START });
    const b = schedulePlan(
      acts.map((x) => ({ ...x, finishBeforeEvent: false })),
      { calendar: cal, startDay: START }
    );
    expect(a.byId[idOf(SETUP)].finish).toBe(b.byId[idOf(SETUP)].finish);
  });

  it("nothing lands on a weekend day because of it", () => {
    const { fit } = run();
    for (const a of plan.activities) {
      if (a.eventDay || a.heldToLastEventDay) continue; // pinned event-day activities are the one exception
      const s = fit.schedule.byId[a.id];
      for (const d of [s.start, s.finish])
        expect([5, 6]).not.toContain(new Date(`${d}T00:00:00Z`).getUTCDay());
    }
  });
});

describe("other templates: event-relative work", () => {
  const flaggedByType = Object.fromEntries(
    PROJECT_TYPES.map((t) => [
      t,
      templatePlan(t)
        .activities.filter((a) => a.finishBeforeEvent)
        .map((a) => a.name)
        .sort(),
    ])
  );

  it("lists exactly the tasks that belong just before the event or go-live", () => {
    expect(flaggedByType).toEqual({
      EVENT_CONFERENCE: [REVIEW, SETUP].sort(),
      PRODUCT_LAUNCH: ["Execute pre-launch teaser campaign", "Launch readiness review"],
      MARKETING_CAMPAIGN: ["Soft launch and quality check"],
      IT_IMPLEMENTATION: ["Go/no-go readiness review"],
      DIGITAL_TRANSFORMATION: [],
      OFFICE_RELOCATION: [],
      PROCESS_IMPROVEMENT: [],
      ORGANIZATIONAL_CHANGE: [],
      PROCUREMENT_ONBOARDING: [],
      CONSTRUCTION_FITOUT: [],
      TRAINING_PROGRAM: ["Prepare trainers (train-the-trainer)"],
      MA_INTEGRATION: [],
      CUSTOM: [],
    });
  });

  for (const type of PROJECT_TYPES) {
    it(`${type}: flagged work finishes the working day before the event and the plan still fits`, () => {
      const p = syncExecutionActivities(ensureStandardItems(templatePlan(type)), 1).plan;
      const goLive = p.activities.find((a) => a.standardKey === GATE_KEYS.golive)!.id;
      const event = { start: "2027-09-16", finish: "2027-09-16" };
      const applied = applyEvent({
        activities: schedFromPlan(p),
        goLiveId: goLive,
        calendar: cal,
        startDay: "2027-01-03",
        basis: "MOST_LIKELY",
        event,
      });
      const fit = fitToWindow({
        activities: applied.activities,
        calendar: cal,
        startDay: "2027-01-03",
        finishDay: applied.requestedFinish,
        bufferPct: 10,
        basis: "MOST_LIKELY",
      });
      expect(feasibilityState(fit.feasibility)).toBe("ok");
      for (const a of p.activities.filter((x) => x.finishBeforeEvent)) {
        const axis = new WorkAxis(cal, "2027-01-03");
        expect(fit.schedule.byId[a.id].finish, a.name).toBe(
          axis.dayAt(axis.indexOnOrAfter(event.start) - 1)
        );
      }
    });
  }
});

describe("tear-down on the last event day", () => {
  const TEAR = "Venue tear-down and equipment return";
  const lastDayOf = (event: { start: string; finish: string }) => event.finish;

  it("the event template holds it to the last event day, for any length of event, with no link to the programme days", () => {
    for (const days of [1, 2, 5]) {
      const p = syncExecutionActivities(
        ensureStandardItems(templatePlan("EVENT_CONFERENCE")),
        days
      ).plan;
      const tear = p.activities.find((a) => a.name === TEAR)!;
      expect(tear, `${days} days`).toBeTruthy();
      expect(tear.heldToLastEventDay).toBe(true);
      const exec = p.activities.filter((a) => a.eventDay).map((a) => a.id);
      expect(exec).toHaveLength(days);
      // It happens ON the last day: it does not wait for the execution days through a link (that pushed it past the weekend).
      for (const id of exec)
        expect(tear.dependencies.map((d) => d.predecessorId)).not.toContain(id);
    }
  });

  it("it is dated on the last event day (a Friday, a weekend day here), not pushed to the next working day", () => {
    const { fit } = run(); // Thursday 4 and Friday 5 Feb; the weekend is Friday and Saturday
    const tear = fit.schedule.byId[idOf(TEAR)];
    expect(tear.start).toBe(lastDayOf(THU_EVENT));
    expect(tear.finish).toBe(lastDayOf(THU_EVENT));
  });

  it("with a longer or a one-day event it follows the new last day", () => {
    for (const ev of [
      { start: "2027-02-04", finish: "2027-02-04" }, // Thursday only: a working day
      { start: "2027-02-04", finish: "2027-02-07" }, // Thursday to Sunday
    ]) {
      const { fit } = run(ev);
      expect(fit.schedule.byId[idOf(TEAR)].start, JSON.stringify(ev)).toBe(ev.finish);
    }
  });

  it("it is after the programme: the closing items still follow the working calendar, after the event", () => {
    const { fit } = run();
    const survey = fit.schedule.byId[idOf("Post-event survey and report")];
    expect(survey.start > "2027-02-05").toBe(true);
  });

  it("the closure sign-off waits for it", () => {
    const closure = plan.activities.find((a) => a.standardKey === GATE_KEYS.closure)!;
    expect(closure.dependencies.map((d) => d.predecessorId)).toContain(idOf(TEAR));
  });
});

describe("Change Control and Status Reporting are level of effort", () => {
  const loe = (p: typeof plan) =>
    p.activities.filter((a) => a.standardKey && RUN_UNTIL_CLOSURE_KEYS.includes(a.standardKey));
  const planApproval = plan.activities.find((a) => a.standardKey === GATE_KEYS.plan)!.id;
  const closureId = plan.activities.find((a) => a.standardKey === GATE_KEYS.closure)!.id;

  const schedule = (acts: SchedActivity[]) => {
    const applied = applyEvent({
      activities: acts,
      goLiveId,
      calendar: cal,
      startDay: START,
      basis: "MOST_LIKELY",
      event: THU_EVENT,
    });
    return fitToWindow({
      activities: applied.activities,
      calendar: cal,
      startDay: START,
      finishDay: applied.requestedFinish,
      bufferPct: 10,
      basis: "MOST_LIKELY",
    });
  };

  it("they start after Plan Approval and run until Closure Sign-off, with no input from the user", () => {
    const { schedule: s } = schedule(schedFromPlan(plan));
    expect(loe(plan)).toHaveLength(2);
    for (const a of loe(plan)) {
      expect(a.dependencies.map((d) => d.predecessorId)).toContain(planApproval);
      expect(s.byId[a.id].start > s.byId[planApproval].finish).toBe(true);
      expect(s.byId[a.id].finish).toBe(s.byId[closureId].finish);
    }
  });

  it("they are never critical, whatever their length", () => {
    const { schedule: s } = schedule(schedFromPlan(plan));
    for (const a of loe(plan)) expect(s.byId[a.id].isCritical).toBe(false);
    expect(s.criticalPath.some((id) => loe(plan).some((a) => a.id === id))).toBe(false);
  });

  it("they never drive the finish: removing them changes neither the finish, the critical path nor the contingency", () => {
    const base = schedule(schedFromPlan(plan));
    const without = schedule(
      schedFromPlan({
        ...plan,
        activities: plan.activities.filter((a) => !loe(plan).some((l) => l.id === a.id)),
      })
    );
    expect(without.feasibility.projectedFinish).toBe(base.feasibility.projectedFinish);
    expect(without.feasibility.contingencyDays).toBe(base.feasibility.contingencyDays);
    expect(without.schedule.criticalPath).toEqual(base.schedule.criticalPath);
  });

  it("making them very long in the plan does not move the finish (their length is what the project makes it)", () => {
    const base = schedule(schedFromPlan(plan));
    const long = schedule(
      schedFromPlan(plan).map((a) =>
        loe(plan).some((l) => l.id === a.id)
          ? { ...a, durationO: 90, durationM: 90, durationP: 90 }
          : a
      )
    );
    expect(long.feasibility.projectedFinish).toBe(base.feasibility.projectedFinish);
    for (const a of loe(plan))
      expect(long.schedule.byId[a.id].finish).toBe(base.schedule.byId[a.id].finish);
  });
});
