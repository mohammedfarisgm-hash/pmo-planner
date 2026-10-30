import { describe, expect, it } from "vitest";
import {
  computePlanSchedule,
  createCalendar,
  fitToWindow,
  isWorkingDay,
  schedulePlan,
  type ProgressFact,
  type SchedActivity,
} from "@/lib/scheduler";
import { GATE_KEYS, ensureStandardItems } from "@/lib/plan/standard";
import { PROJECT_TYPES } from "@/lib/plan/project-types";
import { templatePlan } from "@/lib/plan/templates";
import { schedFromPlan } from "../../helpers/sched-from-plan";

const cal = createCalendar({ weekendDays: [5, 6], holidays: ["2027-03-24", "2027-04-08"] });
const START = "2027-03-07";

const plan = ensureStandardItems(templatePlan("EVENT_CONFERENCE"));
const byKey = (k: string) => plan.activities.find((a) => a.standardKey === k)!;
const withSpan = schedFromPlan(plan);
const withoutSpan: SchedActivity[] = withSpan.map((a) => ({ ...a, spanTo: null }));

describe("Change Control and Status Reporting run until the closure gate", () => {
  const s = fitToWindow({
    activities: withSpan,
    calendar: cal,
    startDay: START,
    finishDay: "2029-12-30",
    bufferPct: 10,
    basis: "MOST_LIKELY",
  });
  const closure = s.schedule.byId[byKey(GATE_KEYS.closure).id];

  it("each starts after Plan Approval and ends on the day the closure gate is reached", () => {
    for (const key of ["CHANGE_CONTROL", "STATUS_REPORTING"]) {
      const r = s.schedule.byId[byKey(key).id];
      expect(r.start > s.schedule.byId[byKey(GATE_KEYS.plan).id].start, key).toBe(true);
      expect(r.finish, key).toBe(closure.start);
      expect(r.finishIndex, key).toBe(closure.startIndex);
    }
  });

  it("they never delay the project: the finish and every other date are the same as without them", () => {
    const base = fitToWindow({
      activities: withoutSpan,
      calendar: cal,
      startDay: START,
      finishDay: "2029-12-30",
      bufferPct: 10,
      basis: "MOST_LIKELY",
    });
    expect(s.feasibility.projectedFinish).toBe(base.feasibility.projectedFinish);
    expect(s.feasibility.criticalPathDays).toBe(base.feasibility.criticalPathDays);
    for (const a of plan.activities) {
      if (a.standardKey === "CHANGE_CONTROL" || a.standardKey === "STATUS_REPORTING") continue;
      expect(s.schedule.byId[a.id].finish, a.name).toBe(base.schedule.byId[a.id].finish);
    }
  });

  it("they are not on the critical path", () => {
    for (const key of ["CHANGE_CONTROL", "STATUS_REPORTING"]) {
      const r = s.schedule.byId[byKey(key).id];
      expect(r.isCritical).toBe(false);
      expect(s.schedule.criticalPath).not.toContain(byKey(key).id);
    }
  });

  it("a control activity ending exactly where the project ends has no float, and is still not critical", () => {
    const mk = (
      id: string,
      durationM: number,
      deps: SchedActivity["dependencies"],
      over = {}
    ): SchedActivity => ({
      id,
      parentId: null,
      name: id,
      wbsCode: id,
      workstreamId: "w",
      durationO: durationM,
      durationM,
      durationP: durationM,
      isMilestone: false,
      isGate: false,
      dependencies: deps,
      ...over,
    });
    const acts = [
      mk("work", 5, []),
      mk("closure", 0, [{ predecessorId: "work", type: "FS", lagDays: 0 }], { isGate: true }),
      mk("control", 1, [], { spanTo: "closure" }),
    ];
    const r = schedulePlan(acts, { calendar: cal, startDay: START });
    // It runs the whole project and ends where the project ends: float 0, which would make an ordinary activity critical.
    expect(r.byId.control.finishIndex).toBe(r.finishIndex);
    expect(r.byId.control.totalFloat).toBe(0);
    expect(r.byId.control.isCritical).toBe(false);
    expect(r.criticalPath).not.toContain("control");
    // Without the span it is an ordinary one-day activity with float.
    const plain = schedulePlan(
      acts.map((a) => ({ ...a, spanTo: null })),
      { calendar: cal, startDay: START }
    );
    expect(plain.byId.control.finishIndex).toBe(1);
  });

  it("their dates are working days", () => {
    for (const key of ["CHANGE_CONTROL", "STATUS_REPORTING"]) {
      const r = s.schedule.byId[byKey(key).id];
      for (const d of [r.start, r.finish, r.lateStart, r.lateFinish])
        expect(isWorkingDay(cal, d), `${key} ${d}`).toBe(true);
    }
  });

  it("holds for every template", () => {
    for (const type of PROJECT_TYPES) {
      const p = ensureStandardItems(templatePlan(type));
      const find = (k: string) => p.activities.find((a) => a.standardKey === k)!;
      const sc = schedulePlan(schedFromPlan(p), { calendar: cal, startDay: START });
      const end = sc.byId[find(GATE_KEYS.closure).id];
      for (const k of ["CHANGE_CONTROL", "STATUS_REPORTING"])
        expect(sc.byId[find(k).id].finish, `${type} ${k}`).toBe(end.start);
    }
  });

  it("a plan whose closure gate waits for them is left as it was (no loop)", () => {
    const acts = schedFromPlan(plan).map((a) =>
      a.id === byKey(GATE_KEYS.closure).id
        ? {
            ...a,
            dependencies: [
              ...a.dependencies,
              { predecessorId: byKey("CHANGE_CONTROL").id, type: "FS" as const, lagDays: 0 },
            ],
          }
        : a
    );
    const sc = schedulePlan(acts, { calendar: cal, startDay: START });
    const cc = sc.byId[byKey("CHANGE_CONTROL").id];
    const base = schedulePlan(
      acts.map((a) => ({ ...a, spanTo: null })),
      { calendar: cal, startDay: START }
    );
    expect(cc.finishIndex).toBe(base.byId[byKey("CHANGE_CONTROL").id].finishIndex);
  });

  it("once done, an activity stays where it happened (it no longer runs on to the closure gate)", () => {
    const cc = byKey("CHANGE_CONTROL");
    const progress: Record<string, ProgressFact> = {
      [cc.id]: {
        status: "DONE",
        percentComplete: 100,
        actualStart: "2027-05-02",
        actualFinish: "2027-05-09",
      },
    };
    const out = computePlanSchedule({
      activities: withSpan,
      calendar: cal,
      startDay: START,
      finishDay: "2029-12-30",
      bufferPct: 10,
      basis: "MOST_LIKELY",
      progress,
      today: "2027-05-12",
      frozenBuffer: { bufferBefore: {}, tailBuffer: 0 },
    });
    const r = out.schedule.byId[cc.id];
    expect(r.finish).toBe("2027-05-09");
  });
});
