import { describe, expect, it } from "vitest";
import {
  OPTION_TEXT,
  REMOVE_RESERVE_DESCRIPTION,
  addWorkingDays,
  applyEvent,
  buildOptions,
  computePlanSchedule,
  contingencySetAside,
  createCalendar,
  fitToWindow,
  isWorkingDay,
  schedulePlan,
  type SchedActivity,
} from "@/lib/scheduler";
import { syncExecutionActivities } from "@/lib/plan/execution";
import { GATE_KEYS, ensureStandardItems } from "@/lib/plan/standard";
import { PROJECT_TYPES } from "@/lib/plan/project-types";
import { templatePlan } from "@/lib/plan/templates";
import { labeller } from "@/lib/exports/lang";
import { bufferLeftText, bufferText, bufferView, contingencySpare } from "@/lib/progress/buffer";
import { isKnownScreenText, screenText } from "@/lib/screen-text";
import { schedFromPlan } from "../../helpers/sched-from-plan";

/**
 * Contingency before Go-Live Approval (decision 21): for a project with a fixed event date that is planned with this rule
 * the WHOLE contingency is one reserve in front of Go-Live Approval, instead of being shared out in front of the early
 * gates. A project planned before the rule (no activity carries `holdsContingency`) is scheduled exactly as it was.
 *
 * The plan below is small enough to work out by hand. Sunday-to-Thursday week, start Sunday 1 Nov 2026 (working day 0).
 *
 *   A Write charter 5d -> G1 Charter Sign-off -> B Plan the work 10d -> G2 Plan Approval
 *     -> C Prepare 15d  -> J Set-up 2d (as late as possible before the event) -> GL Go-Live Approval
 *     -> E Print materials 20d ---------------------------------------------> GL
 *   C also leads straight to GL.   GL -> D1 Execute Day 1 -> Z Close.
 *
 * The preparation is 35 working days (A, B, E): 10% contingency is 4.
 */
const cal = createCalendar({ weekendDays: [5, 6], holidays: [] });
const START = "2026-11-01";
const FAR = { start: "2027-01-10", finish: "2027-01-10" }; // working day 50: 15 days to spare
const NEAR = { start: "2026-12-22", finish: "2026-12-22" }; // working day 37: 2 days to spare

const act = (
  id: string,
  days: number,
  after: string[],
  more: Partial<SchedActivity> = {}
): SchedActivity => ({
  id,
  parentId: null,
  name: id,
  wbsCode: id,
  workstreamId: "w",
  durationO: days,
  durationM: days,
  durationP: days,
  isMilestone: days === 0,
  isGate: false,
  dependencies: after.map((predecessorId) => ({ predecessorId, type: "FS", lagDays: 0 })),
  ...more,
});
const gate = (id: string, after: string[]) => act(id, 0, after, { isGate: true });

function plan(o: { rule: boolean; justInTime?: boolean }): SchedActivity[] {
  return [
    act("A", 5, []),
    gate("G1", ["A"]),
    act("B", 10, ["G1"]),
    gate("G2", ["B"]),
    act("C", 15, ["G2"]),
    act("E", 20, ["G2"]),
    act("J", 2, ["C"], { finishBeforeEvent: o.justInTime ?? true }),
    { ...gate("GL", ["J", "C", "E"]), holdsContingency: o.rule },
    act("D1", 1, ["GL"], { eventDay: 1 }),
    act("Z", 1, ["D1"]),
  ];
}

function run(o: { rule: boolean; justInTime?: boolean; event?: typeof FAR; pct?: number }) {
  const event = o.event ?? FAR;
  const applied = applyEvent({
    activities: plan(o),
    goLiveId: "GL",
    calendar: cal,
    startDay: START,
    basis: "MOST_LIKELY",
    event,
  });
  const input = {
    activities: applied.activities,
    calendar: cal,
    startDay: START,
    finishDay: applied.requestedFinish,
    bufferPct: o.pct ?? 10,
    basis: "MOST_LIKELY" as const,
  };
  return { input, fit: fitToWindow(input) };
}
const at = (fit: ReturnType<typeof fitToWindow>, id: string) => fit.schedule.byId[id];

describe("contingency before Go-Live Approval: the whole reserve in one place", () => {
  it("the old rule (a project planned before): the contingency is shared out before the early gates", () => {
    const { fit } = run({ rule: false });
    // Go-Live Approval follows work the event holds, so it gets none: 4 days over the 5 and 10 days of work before them.
    expect(fit.bufferBefore).toEqual({ G1: 1, G2: 3 });
    expect(at(fit, "G1").startIndex).toBe(6);
    expect(at(fit, "G1").finish).toBe("2026-11-08");
    expect(at(fit, "G2").startIndex).toBe(19);
    expect(at(fit, "G2").finish).toBe("2026-11-25");
    expect(at(fit, "C").finishIndex).toBe(34);
  });

  it("the new rule: all of it before Go-Live Approval, and the early gates are as early as the work allows", () => {
    const { fit } = run({ rule: true });
    expect(fit.bufferBefore).toEqual({ GL: 4 });
    expect(fit.tailBuffer).toBe(0);
    expect(at(fit, "G1").startIndex).toBe(5);
    expect(at(fit, "G1").finish).toBe("2026-11-05");
    expect(at(fit, "G1").bufferBefore).toBe(0);
    expect(at(fit, "G2").startIndex).toBe(15);
    expect(at(fit, "G2").finish).toBe("2026-11-19");
    expect(at(fit, "C").finishIndex).toBe(30);
    expect(at(fit, "E").finishIndex).toBe(35);
    expect(at(fit, "GL").bufferBefore).toBe(4);
  });

  it("with room to spare nothing the event holds moves: set-up and the gate are still just before the event", () => {
    const { fit } = run({ rule: true });
    expect(at(fit, "J").startIndex).toBe(48);
    expect(at(fit, "J").finish).toBe("2027-01-07");
    expect(at(fit, "GL").startIndex).toBe(50);
    expect(at(fit, "GL").finish).toBe("2027-01-07");
    expect(at(fit, "D1").start).toBe("2027-01-10");
    expect(at(fit, "D1").totalFloat).toBe(0);
  });

  it("the reserve is in front of everything the event holds: float is what is left after it", () => {
    const { fit } = run({ rule: true });
    // C ends on day 30 and set-up starts on day 48: 18 days, of which 4 are the reserve.
    expect(at(fit, "C").totalFloat).toBe(14);
    // E ends on day 35 and leads straight to the gate on day 50: 15 days, of which 4 are the reserve.
    expect(at(fit, "E").totalFloat).toBe(11);
    expect(at(fit, "B").totalFloat).toBe(11);
    expect(at(fit, "A").totalFloat).toBe(11);
  });

  it("a link inside what the event holds carries no reserve (set-up to the gate)", () => {
    // If it did, the gate would be 4 days after set-up, past the event, and the event would look late.
    const { fit } = run({ rule: true });
    expect(at(fit, "GL").startIndex).toBe(at(fit, "J").finishIndex);
    expect(fit.schedule.activities.every((a) => a.totalFloat >= 0)).toBe(true);
  });

  it("what the preparation needs, has and spares is the same under both rules", () => {
    for (const event of [FAR, NEAR]) {
      const before = run({ rule: false, event }).fit.feasibility;
      const after = run({ rule: true, event }).fit.feasibility;
      expect(after.preparation).toEqual(before.preparation);
      for (const key of [
        "fits",
        "bareFits",
        "spareDays",
        "contingencyDays",
        "contingencyShortDays",
        "preparationLateDays",
        "slackDays",
        "shortfallDays",
        "bufferDays",
      ] as const)
        expect(after[key], key).toBe(before[key]);
    }
    const f = run({ rule: true }).fit.feasibility;
    expect(f.preparation).toEqual({
      neededDays: 35,
      neededWithContingencyDays: 39,
      availableDays: 50,
    });
    expect(f.spareDays).toBe(15);
    expect(f.fits).toBe(true);
  });

  it("no work just before the event: the gate itself waits for the reserve", () => {
    const { fit } = run({ rule: true, justInTime: false });
    expect(fit.bufferBefore).toEqual({ GL: 4 });
    // E ends on day 35; the gate is 4 working days later, dated on the working day before day 39.
    expect(at(fit, "GL").startIndex).toBe(39);
    expect(at(fit, "GL").finish).toBe("2026-12-23");
    expect(at(fit, "D1").start).toBe("2027-01-10");
    // Under the old rule the same plan gives the gate a share like any other gate.
    expect(run({ rule: false, justInTime: false }).fit.bufferBefore).toEqual({
      G1: 1,
      G2: 1,
      GL: 2,
    });
  });

  it("no contingency at all: nothing is held back", () => {
    const { fit } = run({ rule: true, pct: 0 });
    expect(fit.bufferBefore).toEqual({});
    expect(at(fit, "E").totalFloat).toBe(15);
  });

  it("a project with no fixed date keeps the old rule even if its gate is marked", () => {
    const { input } = run({ rule: true });
    const fit = fitToWindow({ ...input, noPreparationCount: true });
    expect(Object.keys(fit.bufferBefore).sort()).toEqual(["G1", "G2"]);
  });
});

describe("contingency before Go-Live Approval: a baseline keeps the rule it was set with", () => {
  it("frozen under the new rule: the reserve stays in front of what the event holds", () => {
    const { input, fit } = run({ rule: true });
    const frozen = computePlanSchedule({
      ...input,
      frozenBuffer: { bufferBefore: fit.bufferBefore, tailBuffer: fit.tailBuffer },
    });
    expect(frozen.schedule.activities).toEqual(fit.schedule.activities);
    expect(frozen.feasibility.contingencyDays).toBe(4);
    expect(frozen.feasibility.preparation).toEqual(fit.feasibility.preparation);
  });

  it("frozen under the old rule: scheduled exactly as before, whatever the gate is marked with", () => {
    const old = run({ rule: false });
    const oldFrozen = { bufferBefore: old.fit.bufferBefore, tailBuffer: old.fit.tailBuffer };
    const asBefore = computePlanSchedule({ ...old.input, frozenBuffer: oldFrozen });
    expect(asBefore.schedule.activities).toEqual(old.fit.schedule.activities);
    // The same baseline read with the gate marked (the project's setting changed afterwards): the lead-ins that were
    // frozen are in front of the early gates, the marked gate has none, so nothing is treated as a reserve.
    const marked = run({ rule: true }).input;
    const stillTheSame = computePlanSchedule({ ...marked, frozenBuffer: oldFrozen });
    expect(stillTheSame.schedule.activities).toEqual(old.fit.schedule.activities);
    expect(stillTheSame.bufferBefore).toEqual({ G1: 1, G2: 3 });
  });

  it("the scheduler alone: without a lead-in on the marked gate, marking changes nothing", () => {
    const opts = { calendar: cal, startDay: START, basis: "MOST_LIKELY" as const };
    const frozen: Record<string, number>[] = [{}, { G1: 2 }, { G1: 1, G2: 3 }];
    for (const bufferBefore of frozen)
      expect(
        schedulePlan(run({ rule: true }).input.activities, { ...opts, bufferBefore }).activities
      ).toEqual(
        schedulePlan(run({ rule: false }).input.activities, { ...opts, bufferBefore }).activities
      );
  });
});

describe("contingency before Go-Live Approval: the 13 built-in plans", () => {
  // A two-day event far enough away for every plan, and one so close that no plan can make it.
  const EVENTS = {
    far: { start: "2028-06-04", finish: "2028-06-05" },
    near: { start: "2026-12-06", finish: "2026-12-07" },
  };
  for (const type of PROJECT_TYPES) {
    const p = syncExecutionActivities(ensureStandardItems(templatePlan(type)), 2).plan;
    const goLiveId = p.activities.find((a) => a.standardKey === GATE_KEYS.golive)!.id;
    const fitWith = (rule: boolean, event: { start: string; finish: string }) => {
      const applied = applyEvent({
        activities: schedFromPlan(p).map((a) =>
          a.id === goLiveId ? { ...a, holdsContingency: rule } : a
        ),
        goLiveId,
        calendar: cal,
        startDay: START,
        basis: "MOST_LIKELY",
        event,
      });
      return {
        applied,
        fit: fitToWindow({
          activities: applied.activities,
          calendar: cal,
          startDay: START,
          finishDay: applied.requestedFinish,
          bufferPct: 10,
          basis: "MOST_LIKELY",
        }),
      };
    };

    it(`${type}: one reserve before Go-Live Approval, and the early gates are no later than under the old rule`, () => {
      const before = fitWith(false, EVENTS.far);
      const { applied, fit } = fitWith(true, EVENTS.far);
      const f = fit.feasibility;
      expect(f.fits).toBe(true);
      expect(f.contingencyDays).toBeGreaterThan(0);
      expect(fit.bufferBefore).toEqual({ [goLiveId]: f.contingencyDays });
      // the old rule put it somewhere else
      expect(Object.keys(before.fit.bufferBefore)).not.toEqual([goLiveId]);
      const pinned = new Set(applied.activities.filter((a) => a.fixedDay).map((a) => a.id));
      for (const a of applied.activities) {
        const now = fit.schedule.byId[a.id];
        if (a.isGate && a.id !== goLiveId)
          expect(now.startIndex, a.name).toBeLessThanOrEqual(
            before.fit.schedule.byId[a.id].startIndex
          );
        if (pinned.has(a.id)) continue;
        expect(isWorkingDay(cal, now.start), `${a.name} starts ${now.start}`).toBe(true);
        expect(isWorkingDay(cal, now.finish), `${a.name} ends ${now.finish}`).toBe(true);
      }
      // nothing is late, and the gate is before the event
      expect(fit.schedule.activities.every((a) => a.totalFloat >= 0)).toBe(true);
      expect(fit.schedule.byId[goLiveId].finish < EVENTS.far.start).toBe(true);
    });

    it(`${type}: setting the baseline does not change what a person is told (in time, contingency short, late)`, () => {
      // An event one working day after the earliest one the preparation can be ready for: in time, the contingency short.
      const eventOn = (index: number) => ({
        start: addWorkingDays(cal, START, index),
        finish: addWorkingDays(cal, START, index + 1),
      });
      let lo = 1;
      let hi = 800;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (fitWith(true, eventOn(mid)).fit.feasibility.bareFits) hi = mid;
        else lo = mid + 1;
      }
      const tight = eventOn(lo + 1);
      const short = fitWith(true, tight).fit.feasibility;
      expect(short.bareFits && !short.fits, "ready in time, the contingency short").toBe(true);
      let sawTail = false;
      let sawReserveTail = false;
      for (const event of [EVENTS.far, tight, EVENTS.near])
        for (const rule of [true, false]) {
          const { applied, fit } = fitWith(rule, event);
          const label = `${rule ? "before Go-Live Approval" : "before the gates"}, event ${event.start}`;
          const told = (frozenBuffer: {
            bufferBefore: Record<string, number>;
            tailBuffer: number;
            contingencyDays?: number;
          }) =>
            computePlanSchedule({
              activities: applied.activities,
              calendar: cal,
              startDay: START,
              finishDay: applied.requestedFinish,
              bufferPct: 10,
              basis: "MOST_LIKELY",
              frozenBuffer,
            });
          const same = (after: ReturnType<typeof told>, what: string) => {
            expect(after.feasibility.preparation, `${what}, ${label}`).toEqual(
              fit.feasibility.preparation
            );
            for (const key of [
              "fits",
              "bareFits",
              "contingencyDays",
              "contingencyShortDays",
              "preparationLateDays",
              "spareDays",
              "requiredDays",
              "projectedFinish",
            ] as const)
              expect(after.feasibility[key], `${key} (${what}, ${label})`).toBe(
                fit.feasibility[key]
              );
            // what the buffer line calls "set aside" is that same contingency
            expect(after.contingencyDays, `${what}, ${label}`).toBe(
              fit.feasibility.contingencyDays
            );
          };
          // A baseline records the contingency the plan asked for, with where it was put.
          const recorded = {
            bufferBefore: fit.bufferBefore,
            tailBuffer: fit.tailBuffer,
            contingencyDays: fit.feasibility.contingencyDays,
          };
          same(told(recorded), "recorded");
          // A baseline made before that was recorded: shared out over the gates, the lead-ins are the whole of it, so it
          // can be worked out exactly. (No such baseline exists with a reserve: that rule and the record came together.)
          const older = { bufferBefore: fit.bufferBefore, tailBuffer: fit.tailBuffer };
          if (!rule) {
            expect(contingencySetAside(older, null), label).toBe(fit.feasibility.contingencyDays);
            same(told(older), "not recorded");
            if (fit.tailBuffer > 0 && Object.keys(fit.bufferBefore).length > 0) sawTail = true;
          } else if (fit.tailBuffer > 0) sawReserveTail = true;
        }
      // The two cases that were told wrongly are in here: lead-ins before the gates AND days at the end (they were added
      // up), and a reserve only partly held with days at the end (they did not add up to what was asked).
      expect(sawTail, "lead-ins before the gates and days at the end").toBe(true);
      expect(sawReserveTail, "a reserve with days at the end").toBe(true);
    });

    it(`${type}: what the plan needs, has and spares is the same under both rules, in time or not`, () => {
      for (const event of [EVENTS.far, EVENTS.near]) {
        const old = fitWith(false, event).fit.feasibility;
        const now = fitWith(true, event).fit.feasibility;
        expect(now.preparation).toEqual(old.preparation);
        for (const key of [
          "fits",
          "bareFits",
          "contingencyDays",
          "contingencyShortDays",
          "preparationLateDays",
          "spareDays",
          "slackDays",
          "shortfallDays",
          "requiredDays",
          "projectedFinish",
        ] as const)
          expect(now[key], `${key} (event ${event.start})`).toBe(old[key]);
      }
      expect(fitWith(true, EVENTS.near).fit.feasibility.fits).toBe(false);
    });
  }
});

describe("contingency before Go-Live Approval: what a person is told", () => {
  const AR = labeller("ar");
  const view = (
    bufferBefore: Record<string, number>,
    tailBuffer = 0,
    heldBeforeId: string | null = "GL"
  ) =>
    bufferView({
      pct: 10,
      preparationBasis: true,
      bufferBefore,
      tailBuffer,
      heldBeforeId,
      gateName: (id) =>
        ({ GL: "Go-Live Approval", G1: "Charter Sign-off", G2: "Plan Approval" })[id] ?? id,
      lastActivityFinish: "2027-01-11",
      projectedFinish: tailBuffer ? "2027-01-13" : "2027-01-11",
      calendar: cal,
    });

  it("the buffer line of every export says the whole contingency is before Go-Live Approval", () => {
    const b = view({ GL: 4 });
    expect(b?.heldBefore).toBe("Go-Live Approval");
    expect(b?.totalDays).toBe(4);
    expect(bufferText(b)).toBe(
      "4 working days of contingency (10% of the preparation path), all of it before Go-Live Approval."
    );
    const ar = bufferText(b, AR);
    expect(ar).toBe("4 أيام عمل من الاحتياطي (10% من مسار التحضير)، كلها قبل Go-Live Approval.");
    // one and two are words in Arabic
    expect(bufferText(view({ GL: 1 }))).toContain("1 working day of contingency");
    expect(bufferText(view({ GL: 2 }), AR)).toContain("يوما عمل من الاحتياطي");
  });

  it("it is said only when it is true of the numbers shown", () => {
    // a baseline frozen under the older rule, read for a project whose setting says "before Go-Live Approval"
    const old = view({ G1: 1, G2: 3 });
    expect(old?.heldBefore).toBeNull();
    expect(bufferText(old)).toBe(
      "4 working days of contingency (10% of the preparation path): 4 working days before approval gates (1 before Charter Sign-off, 3 before Plan Approval)."
    );
    // a project planned under the older rule that happens to have all of it before Go-Live Approval
    expect(view({ GL: 4 }, 0, null)?.heldBefore).toBeNull();
    expect(bufferText(view({ GL: 4 }, 0, null))).toMatch(
      /before approval gates \(4 before Go-Live Approval\)/
    );
    // a reserve the fixed date leaves room for only in part: what is held, and what there is no room for
    const tail = view({ GL: 2 }, 2);
    expect(tail?.heldBefore).toBeNull();
    expect(tail?.totalDays).toBe(4);
    expect(tail?.noRoomDays).toBe(2);
    expect(bufferText(tail)).toBe(
      "4 working days of contingency (10% of the preparation path): 2 working days before approval gates (2 before Go-Live Approval); 2 working days that the fixed date leaves no room for, with 2 working days carried at the end of the project, 2027-01-12 to 2027-01-13."
    );
    // no contingency
    expect(view({})).toBeNull();
  });

  it("the total is the contingency the plan asked for, not 'before the gates plus at the end'", () => {
    // Shared out over the gates, the lead-ins are the whole of it; the days at the end are some of those same days.
    expect(contingencySetAside({ bufferBefore: { G1: 1, G2: 4 }, tailBuffer: 2 }, null)).toBe(5);
    expect(contingencySetAside({ bufferBefore: { G1: 1, G2: 4 }, tailBuffer: 0 }, null)).toBe(5);
    // ... also when the project's setting says "before Go-Live Approval" but these numbers are in front of other gates
    expect(contingencySetAside({ bufferBefore: { G1: 1, G2: 4 }, tailBuffer: 2 }, "GL")).toBe(5);
    // A reserve records what is held; the end carries the rest.
    expect(contingencySetAside({ bufferBefore: { GL: 2 }, tailBuffer: 2 }, "GL")).toBe(4);
    expect(contingencySetAside({ bufferBefore: {}, tailBuffer: 4 }, "GL")).toBe(4);
    // (a gate recorded with a lead-in of nothing is not "another gate")
    expect(contingencySetAside({ bufferBefore: { G1: 0, GL: 2 }, tailBuffer: 2 }, "GL")).toBe(4);
    // The same numbers in a plan that is NOT planned with a reserve are lead-ins like any other.
    expect(contingencySetAside({ bufferBefore: { GL: 2 }, tailBuffer: 2 }, null)).toBe(2);
    // No gates: all of it at the end. A lead-in of nothing is not a lead-in.
    expect(contingencySetAside({ bufferBefore: {}, tailBuffer: 3 }, null)).toBe(3);
    expect(contingencySetAside({ bufferBefore: { G1: 0 }, tailBuffer: 3 }, null)).toBe(3);
    expect(contingencySetAside({ bufferBefore: {}, tailBuffer: 0 }, null)).toBe(0);

    // The line: five days asked for, two of them carried at the end as well. It used to say "7 working days".
    const shared = view({ G1: 1, G2: 4 }, 2, null)!;
    expect(shared.totalDays).toBe(5);
    expect(shared.tailWithinGates).toBe(true);
    expect(shared.noRoomDays).toBe(0);
    expect(bufferText(shared)).toBe(
      "5 working days of contingency (10% of the preparation path): 5 working days before approval gates (1 before Charter Sign-off, 4 before Plan Approval); with 2 working days carried at the end of the project as well, 2027-01-12 to 2027-01-13, where a lead-in did not lengthen the schedule."
    );
    expect(bufferText(shared, AR)).toContain("ويُحمل يوما عمل في نهاية المشروع أيضاً");

    // A baseline records the number: a reserve of 14 of which 2 are held and the finish allows for 10 at the end.
    const recorded = bufferView({
      pct: 10,
      preparationBasis: true,
      bufferBefore: { GL: 2 },
      tailBuffer: 10,
      contingencyDays: 14,
      heldBeforeId: "GL",
      gateName: () => "Go-Live Approval",
      lastActivityFinish: "2027-01-11",
      projectedFinish: "2027-01-25",
      calendar: cal,
      spareDays: 2,
    })!;
    expect(recorded.totalDays).toBe(14);
    expect(recorded.leftDays).toBe(2);
    expect(recorded.noRoomDays).toBe(12);
    expect(recorded.heldBefore).toBeNull();
    expect(bufferText(recorded)).toBe(
      "14 working days of contingency set aside, 2 left. Set aside as 10% of the preparation path: 2 working days before approval gates (2 before Go-Live Approval); 12 working days that the fixed date leaves no room for, with 10 working days carried at the end of the project, 2027-01-12 to 2027-01-25."
    );
    // ... and one whose reserve is all held says so, as before
    const whole = bufferView({
      pct: 10,
      preparationBasis: true,
      bufferBefore: { GL: 14 },
      tailBuffer: 0,
      contingencyDays: 14,
      heldBeforeId: "GL",
      gateName: () => "Go-Live Approval",
      lastActivityFinish: "2027-01-11",
      projectedFinish: "2027-01-11",
      calendar: cal,
    })!;
    expect(whole.heldBefore).toBe("Go-Live Approval");
    expect(whole.noRoomDays).toBe(0);
    // ... while one that is only partly held is never said to be "all of it before Go-Live Approval", even when the
    // finish has nothing at the end either
    const part = bufferView({
      pct: 10,
      preparationBasis: true,
      bufferBefore: { GL: 2 },
      tailBuffer: 0,
      contingencyDays: 14,
      heldBeforeId: "GL",
      gateName: () => "Go-Live Approval",
      lastActivityFinish: "2027-01-11",
      projectedFinish: "2027-01-11",
      calendar: cal,
    })!;
    expect(part.heldBefore).toBeNull();
    expect(bufferText(part)).toBe(
      "14 working days of contingency (10% of the preparation path): 2 working days before approval gates (2 before Go-Live Approval); 12 working days that the fixed date leaves no room for."
    );
  });

  it("what was set aside does not shrink as gates are passed (a plan with no fixed date)", () => {
    // The same plan with nothing holding it: 37 working days of work, 4 of contingency in front of its three gates.
    const input = {
      activities: plan({ rule: false }),
      calendar: cal,
      startDay: START,
      finishDay: "2027-06-30",
      bufferPct: 10,
      basis: "MOST_LIKELY" as const,
      noPreparationCount: true,
    };
    const fit = fitToWindow(input);
    expect(fit.feasibility.contingencyDays).toBe(4);
    expect(fit.bufferBefore).toEqual({ G1: 1, G2: 1, GL: 2 });
    expect(fit.tailBuffer).toBe(0);
    // The charter and its sign-off are done on their planned days: that gate's day of lead-in is now history.
    const done = (id: string) => ({
      status: "DONE" as const,
      percentComplete: 100,
      actualStart: at(fit, id).start,
      actualFinish: at(fit, id).finish,
    });
    const after = computePlanSchedule({
      ...input,
      frozenBuffer: {
        bufferBefore: fit.bufferBefore,
        tailBuffer: fit.tailBuffer,
        contingencyDays: fit.feasibility.contingencyDays,
      },
      today: at(fit, "B").start,
      progress: { A: done("A"), G1: done("G1") },
    });
    // What the remaining schedule still has in it is less ...
    expect(after.feasibility.bufferDays).toBe(3);
    // ... but what the baseline set aside is still what it set aside: the line's total, and what the next baseline records.
    expect(after.contingencyDays).toBe(4);
    // and an older baseline, which did not record it, gives the same number
    const older = computePlanSchedule({
      ...input,
      frozenBuffer: { bufferBefore: fit.bufferBefore, tailBuffer: fit.tailBuffer },
      today: at(fit, "B").start,
      progress: { A: done("A"), G1: done("G1") },
    });
    expect(older.contingencyDays).toBe(4);
  });

  it("the option that drops the contingency says where it is", () => {
    const describeRemoval = (rule: boolean) => {
      const { input, fit } = run({ rule, event: NEAR });
      return buildOptions(input, fit).find((o) => o.id === "remove_buffer")!;
    };
    const now = describeRemoval(true);
    expect(now.description).toBe(REMOVE_RESERVE_DESCRIPTION);
    expect(now.description).toBe(
      "Drop the contingency time that is held in the schedule before Go-Live Approval."
    );
    expect(now.title).toBe(OPTION_TEXT.remove_buffer.title);
    expect(now.riskNote).toBe(OPTION_TEXT.remove_buffer.riskNote);
    // the older rule keeps its words
    expect(describeRemoval(false).description).toBe(OPTION_TEXT.remove_buffer.description);
    // and the new sentence is said in Arabic on an Arabic screen
    expect(isKnownScreenText(REMOVE_RESERVE_DESCRIPTION)).toBe(true);
    const ar = screenText(REMOVE_RESERVE_DESCRIPTION, AR);
    expect(ar).toBe("أزل وقت الطوارئ المحجوز في الجدول قبل اعتماد الإطلاق.");
    // what the option would do is the same under both rules
    expect(now.preview).toEqual(describeRemoval(false).preview);
  });
});

describe("contingency before Go-Live Approval: only where an event holds the plan", () => {
  it("a plan that nothing holds (no event applied) keeps the old rule even if its gate is marked", () => {
    const fit = fitToWindow({
      activities: plan({ rule: true }),
      calendar: cal,
      startDay: START,
      finishDay: "2027-06-30",
      bufferPct: 10,
      basis: "MOST_LIKELY",
    });
    // shared out over the three gates of the work (the fourth chain element, the event day, is not held to any day)
    expect(Object.keys(fit.bufferBefore).length).toBeGreaterThan(1);
    expect(Object.keys(fit.bufferBefore)).toContain("G2");
  });
});

describe("contingency before Go-Live Approval: the reserve gives way to the event", () => {
  it("not enough room for the whole reserve: what fits is held, nothing the event holds moves", () => {
    // The event is on working day 37; the preparation needs 35: 2 days to spare for a reserve of 4.
    const { fit } = run({ rule: true, event: NEAR });
    const f = fit.feasibility;
    expect(f.bareFits).toBe(true);
    expect(f.fits).toBe(false);
    expect(f.spareDays).toBe(2);
    expect(f.contingencyDays).toBe(4);
    expect(f.contingencyShortDays).toBe(2);
    // 2 of the 4 days are held in front of the gate; the 2 that do not fit are carried at the end, as the older rule
    // carries contingency that could not lengthen the schedule.
    expect(fit.bufferBefore).toEqual({ GL: 2 });
    expect(fit.tailBuffer).toBe(2);
    expect(fit.schedule.reserve).toEqual({ gateId: "GL", asked: 4, held: 2 });
    expect(at(fit, "GL").bufferBefore).toBe(2);
    // The set-up, the gate and the event are where the event puts them, and nothing is late.
    expect(at(fit, "J").startIndex).toBe(35);
    expect(at(fit, "GL").startIndex).toBe(37);
    expect(at(fit, "D1").start).toBe(NEAR.start);
    expect(at(fit, "D1").totalFloat).toBe(0);
    expect(fit.schedule.activities.every((a) => a.totalFloat >= 0)).toBe(true);
    // The longest preparation has no float left: one more day of delay uses up more of the reserve.
    expect(at(fit, "E").totalFloat).toBe(0);
    expect(at(fit, "E").isCritical).toBe(true);
    // The older rule shows the same shortfall by pushing the event's own day two days late.
    const old = run({ rule: false, event: NEAR }).fit;
    expect(at(old, "D1").totalFloat).toBe(-2);
    // What a person is told is the same under both rules, the finish "with the whole contingency" included.
    expect(f.requiredDays).toBe(old.feasibility.requiredDays);
    expect(f.projectedFinish).toBe(old.feasibility.projectedFinish);
    expect(f.shortfallDays).toBe(old.feasibility.shortfallDays);
  });

  it("no work just before the event and not enough room: the gate is right before the event, not after it", () => {
    const { fit } = run({ rule: true, justInTime: false, event: NEAR });
    expect(fit.bufferBefore).toEqual({ GL: 2 });
    expect(at(fit, "GL").startIndex).toBe(37);
    expect(at(fit, "D1").totalFloat).toBe(0);
  });

  it("the preparation itself is late: nothing is held, and the event is late by the preparation alone", () => {
    // The event on working day 30 (Sunday 13 Dec 2026): the preparation needs 35, so it is 5 days late with or without a reserve.
    const LATE = { start: "2026-12-13", finish: "2026-12-13" };
    const { fit } = run({ rule: true, event: LATE });
    expect(fit.feasibility.bareFits).toBe(false);
    expect(fit.feasibility.preparationLateDays).toBe(5);
    expect(fit.bufferBefore).toEqual({});
    expect(fit.tailBuffer).toBe(4);
    expect(fit.schedule.reserve).toEqual({ gateId: "GL", asked: 4, held: 0 });
    // late by 5, not by 5 + 4
    expect(at(fit, "D1").totalFloat).toBe(-5);
    expect(fit.schedule.activities).toEqual(fit.bare.activities);
    const old = run({ rule: false, event: LATE }).fit.feasibility;
    expect(fit.feasibility.requiredDays).toBe(old.requiredDays);
    expect(fit.feasibility.projectedFinish).toBe(old.projectedFinish);
  });

  it("after a baseline a delay uses the reserve up: the event and the finish do not move until it is gone", () => {
    const { input, fit } = run({ rule: true }); // the event on day 50: 15 days to spare, 4 held
    const frozen = { bufferBefore: fit.bufferBefore, tailBuffer: fit.tailBuffer };
    const slip = (days: number) =>
      computePlanSchedule({
        ...input,
        activities: input.activities.map((a) =>
          a.id === "E"
            ? { ...a, durationO: 20 + days, durationM: 20 + days, durationP: 20 + days }
            : a
        ),
        frozenBuffer: frozen,
      });
    const onPlan = slip(0);
    expect(onPlan.schedule.activities).toEqual(fit.schedule.activities);
    // 11 days of float were in front of the reserve: a slip of 11 uses none of it.
    expect(slip(11).schedule.reserve?.held).toBe(4);
    expect(slip(11).schedule.byId.E.totalFloat).toBe(0);
    // A slip of 13 uses 2 days of the reserve. The event, the gate and the finish are where they were.
    const eaten = slip(13);
    expect(eaten.schedule.reserve).toEqual({ gateId: "GL", asked: 4, held: 2 });
    expect(eaten.schedule.byId.D1.totalFloat).toBe(0);
    expect(eaten.schedule.byId.GL.startIndex).toBe(50);
    expect(eaten.schedule.finishDay).toBe(onPlan.schedule.finishDay);
    expect(eaten.projectedFinish).toBe(onPlan.projectedFinish);
    expect(eaten.feasibility.bareFits).toBe(true);
    expect(eaten.feasibility.contingencyShortDays).toBe(2);
    // A slip of 15 uses all of it; still in time.
    expect(slip(15).schedule.reserve?.held).toBe(0);
    expect(slip(15).schedule.byId.D1.totalFloat).toBe(0);
    expect(slip(15).projectedFinish).toBe(onPlan.projectedFinish);
    // A slip of 18 is three days more than there was room for: the event is late by 3, not by 3 + 4.
    const late = slip(18);
    expect(late.schedule.reserve?.held).toBe(0);
    expect(late.schedule.byId.D1.totalFloat).toBe(-3);
    expect(late.feasibility.bareFits).toBe(false);
    expect(late.feasibility.preparationLateDays).toBe(3);
    // The reserve comes back when the delay does: it is the baseline's, not used up for good.
    expect(slip(0).schedule.reserve?.held).toBe(4);
  });

  it("a held reserve is never more than was set aside, and never moves an event day, for any room there is", () => {
    for (let index = 28; index <= 52; index++) {
      // the working day `index` of a Sunday-to-Thursday week that starts on Sunday 1 Nov 2026
      const date = new Date(Date.UTC(2026, 10, 1 + Math.floor(index / 5) * 7 + (index % 5)));
      const day = date.toISOString().slice(0, 10);
      const { fit } = run({ rule: true, event: { start: day, finish: day } });
      const r = fit.schedule.reserve!;
      const spare = index - 35;
      expect(r.held, day).toBe(Math.max(0, Math.min(4, spare)));
      expect(at(fit, "D1").startIndex, day).toBe(fit.bare.byId.D1.startIndex);
      expect(at(fit, "J").startIndex, day).toBe(fit.bare.byId.J.startIndex);
      expect((fit.bufferBefore.GL ?? 0) + fit.tailBuffer, day).toBe(4);
    }
  });
});

describe("after a baseline: what is left of the contingency", () => {
  const NAMES: Record<string, string> = {
    GL: "Go-Live Approval",
    G1: "Charter Sign-off",
    G2: "Plan Approval",
  };
  const lineOf = (
    o: { rule: boolean },
    s: { bufferBefore: Record<string, number>; tailBuffer: number; contingencyDays?: number },
    more: { finishDay: string; projectedFinish: string; spareDays?: number }
  ) =>
    bufferView({
      pct: 10,
      preparationBasis: true,
      bufferBefore: s.bufferBefore,
      tailBuffer: s.tailBuffer,
      contingencyDays: s.contingencyDays,
      heldBeforeId: o.rule ? "GL" : null,
      gateName: (id) => NAMES[id] ?? id,
      lastActivityFinish: more.finishDay,
      projectedFinish: more.projectedFinish,
      calendar: cal,
      spareDays: more.spareDays,
    })!;
  /** The project baselined on its plan, then the longest preparation (E) running `slip` working days over. */
  const tracked = (o: { rule: boolean; slip: number; event?: typeof FAR }) => {
    const { input, fit } = run({ rule: o.rule, event: o.event });
    const now = computePlanSchedule({
      ...input,
      activities: input.activities.map((a) =>
        a.id === "E"
          ? { ...a, durationO: 20 + o.slip, durationM: 20 + o.slip, durationP: 20 + o.slip }
          : a
      ),
      // what a baseline records: where the contingency was put, and how much was asked for
      frozenBuffer: {
        bufferBefore: fit.bufferBefore,
        tailBuffer: fit.tailBuffer,
        contingencyDays: fit.feasibility.contingencyDays,
      },
    });
    const line = lineOf(o, now, {
      finishDay: now.schedule.finishDay,
      projectedFinish: now.projectedFinish,
      spareDays: contingencySpare({ feasibility: now.feasibility, preparationOnly: true }),
    });
    return { input, fit, now, line };
  };

  it.each([
    ["before Go-Live Approval", true],
    ["before the early gates", false],
  ])("contingency %s: a delay uses the float first, then the contingency", (_n, rule) => {
    // The event is on working day 50 and the preparation needs 35: 15 to spare, 4 of them contingency.
    expect(tracked({ rule, slip: 0 }).line.leftDays).toBe(4);
    expect(tracked({ rule, slip: 11 }).line.leftDays).toBe(4);
    expect(tracked({ rule, slip: 12 }).line.leftDays).toBe(3);
    expect(tracked({ rule, slip: 13 }).line.leftDays).toBe(2);
    expect(tracked({ rule, slip: 15 }).line.leftDays).toBe(0);
    // late: nothing is left, and "left" never goes below nothing
    expect(tracked({ rule, slip: 18 }).line.leftDays).toBe(0);
    for (let slip = 0; slip <= 15; slip++) {
      const { now, line } = tracked({ rule, slip });
      // what was set aside does not change; while the preparation is in time it is what is left plus what is short
      expect(line.totalDays, String(slip)).toBe(4);
      expect(line.leftDays! + now.feasibility.contingencyShortDays, String(slip)).toBe(4);
    }
  });

  it("with the reserve before Go-Live Approval, what is left is what the schedule still holds there", () => {
    for (let slip = 0; slip <= 18; slip++) {
      const { now, line } = tracked({ rule: true, slip });
      expect(line.leftDays, String(slip)).toBe(now.schedule.reserve!.held);
    }
  });

  it("a baseline that could not fit all of it: only what fitted is left, from the first day", () => {
    // 2 working days to spare for a contingency of 4
    for (const rule of [true, false]) {
      const { line } = tracked({ rule, slip: 0, event: NEAR });
      expect(line.totalDays).toBe(4);
      expect(line.leftDays).toBe(2);
    }
    expect(bufferLeftText(tracked({ rule: true, slip: 0, event: NEAR }).line)).toBe(
      "4 working days of contingency set aside, 2 left"
    );
  });

  it("the line: what was set aside, what is left, then where it was put", () => {
    expect(bufferText(tracked({ rule: true, slip: 13 }).line)).toBe(
      "4 working days of contingency set aside, 2 left. Set aside as 10% of the preparation path, all of it before Go-Live Approval."
    );
    expect(bufferText(tracked({ rule: false, slip: 13 }).line)).toBe(
      "4 working days of contingency set aside, 2 left. Set aside as 10% of the preparation path: 4 working days before approval gates (1 before Charter Sign-off, 3 before Plan Approval)."
    );
    expect(bufferText(tracked({ rule: true, slip: 15 }).line)).toBe(
      "4 working days of contingency set aside, none left. Set aside as 10% of the preparation path, all of it before Go-Live Approval."
    );
    const AR = labeller("ar");
    expect(bufferText(tracked({ rule: true, slip: 13 }).line, AR)).toBe(
      "خُصص للاحتياطي 4 أيام عمل، والمتبقي منها 2. خُصص بنسبة 10% من مسار التحضير، كله قبل Go-Live Approval."
    );
    expect(bufferText(tracked({ rule: true, slip: 15 }).line, AR)).toContain("ولم يبقَ منها شيء");
  });

  it("before a baseline nothing has been set aside yet: the line is what it always was", () => {
    const { fit } = run({ rule: true });
    const planned = lineOf({ rule: true }, fit, {
      finishDay: fit.schedule.finishDay,
      projectedFinish: fit.feasibility.projectedFinish,
    });
    expect(planned.leftDays).toBeNull();
    expect(bufferLeftText(planned)).toBeNull();
    expect(bufferText(planned)).toBe(
      "4 working days of contingency (10% of the preparation path), all of it before Go-Live Approval."
    );
  });

  it("what is left is never more than was set aside and never less than nothing", () => {
    const { fit } = run({ rule: true });
    const withSpare = (spareDays: number) =>
      lineOf({ rule: true }, fit, {
        finishDay: fit.schedule.finishDay,
        projectedFinish: fit.feasibility.projectedFinish,
        spareDays,
      }).leftDays;
    expect(withSpare(99)).toBe(4);
    expect(withSpare(4)).toBe(4);
    expect(withSpare(3)).toBe(3);
    expect(withSpare(0)).toBe(0);
    expect(withSpare(-2)).toBe(0);
  });

  it("once the event has begun there is no preparation left to protect: nothing is left", () => {
    // The same plan with five days of closing work after the event, so that the closing work can run ahead of its plan.
    const applied = applyEvent({
      activities: plan({ rule: true }).map((a) =>
        a.id === "Z" ? { ...a, durationO: 5, durationM: 5, durationP: 5 } : a
      ),
      goLiveId: "GL",
      calendar: cal,
      startDay: START,
      basis: "MOST_LIKELY",
      event: FAR,
    });
    const input = {
      activities: applied.activities,
      calendar: cal,
      startDay: START,
      finishDay: applied.requestedFinish,
      bufferPct: 10,
      basis: "MOST_LIKELY" as const,
    };
    const fit = fitToWindow(input);
    expect(fit.bufferBefore).toEqual({ GL: 4 });
    const done = (id: string) => ({
      status: "DONE" as const,
      percentComplete: 100,
      actualStart: at(fit, id).start,
      actualFinish: at(fit, id).finish,
    });
    // The day after the event: everything up to and including the event is done, and the closing work is nearly done too.
    const today = at(fit, "Z").start;
    const now = computePlanSchedule({
      ...input,
      frozenBuffer: { bufferBefore: fit.bufferBefore, tailBuffer: fit.tailBuffer },
      today,
      progress: {
        ...Object.fromEntries(
          ["A", "G1", "B", "G2", "C", "E", "J", "GL", "D1"].map((id) => [id, done(id)])
        ),
        Z: { status: "IN_PROGRESS", percentComplete: 80, actualStart: today, actualFinish: null },
      },
    });
    // The engine counts no preparation any more ...
    expect(now.feasibility.preparation).toBeNull();
    // ... and what it does count is the closing work, four working days ahead of the finish: that is not contingency.
    expect(now.feasibility.spareDays).toBe(4);
    expect(contingencySpare({ feasibility: now.feasibility, preparationOnly: true })).toBe(0);
    const line = lineOf({ rule: true }, now, {
      finishDay: now.schedule.finishDay,
      projectedFinish: now.projectedFinish,
      spareDays: contingencySpare({ feasibility: now.feasibility, preparationOnly: true }),
    });
    expect(line.leftDays).toBe(0);
    expect(bufferLeftText(line)).toBe("4 working days of contingency set aside, none left");
    // A project with no fixed date has no preparation count at all: its spare days are what they are.
    expect(
      contingencySpare({
        feasibility: { spareDays: 3, preparation: null },
        preparationOnly: false,
      })
    ).toBe(3);
    expect(
      contingencySpare({ feasibility: { spareDays: 3, preparation: null }, preparationOnly: true })
    ).toBe(0);
  });
});
