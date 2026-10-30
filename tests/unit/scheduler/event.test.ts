import { describe, expect, it } from "vitest";
import {
  afterGoLive,
  applyEvent,
  bufferDaysFor,
  computePlanSchedule,
  createCalendar,
  eventStatus,
  fitToWindow,
  isWorkingDay,
  type ProgressFact,
  type SchedActivity,
} from "@/lib/scheduler";
import { GATE_KEYS } from "@/lib/plan/standard";
import { templatePlan } from "@/lib/plan/templates";
import { withRealIds } from "../../helpers/export-model";

const plan = withRealIds(templatePlan("CUSTOM"));
const cal = createCalendar({ weekendDays: [5, 6], holidays: [] });
const START = "2027-03-07"; // a Sunday: the first working day

const base = (): SchedActivity[] =>
  plan.activities.map((a) => ({
    id: a.id,
    parentId: a.parentId,
    name: a.name,
    wbsCode: a.wbsCode,
    workstreamId: a.workstreamId,
    durationO: a.durationO,
    durationM: a.durationM,
    durationP: a.durationP,
    isMilestone: a.isMilestone,
    isGate: a.isGate,
    protected: !!a.standardKey,
    closing: a.processGroup === "CLOSING",
    dependencies: a.dependencies.map((d) => ({ ...d })),
  }));
/**
 * The plan as the built-in templates have it (nothing but the closing items after Go-Live), or, with
 * `delivery`, as an AI-written plan has it: "Execute Day 1" and "Execute Day 2" after Go-Live, which the closing
 * items wait for.
 */
const acts = (delivery = true): SchedActivity[] => {
  const list = base();
  if (!delivery) return list;
  const ws = list[0].workstreamId;
  const mk = (id: string, name: string, pred: string): SchedActivity => ({
    id,
    parentId: null,
    name,
    wbsCode: id,
    workstreamId: ws,
    durationO: 1,
    durationM: 1,
    durationP: 1,
    isMilestone: false,
    isGate: false,
    dependencies: [{ predecessorId: pred, type: "FS", lagDays: 0 }],
  });
  const d1 = mk("exec-1", "Execute Day 1", goLiveId);
  const d2 = mk("exec-2", "Execute Day 2", "exec-1");
  return [
    ...list.map((a) =>
      a.name === "Lessons Learned" || a.name === "Formal Closure & Handover"
        ? {
            ...a,
            dependencies: [
              ...a.dependencies,
              { predecessorId: "exec-2", type: "FS" as const, lagDays: 0 },
            ],
          }
        : a
    ),
    d1,
    d2,
  ];
};
const goLiveId = plan.activities.find((a) => a.standardKey === GATE_KEYS.golive)!.id;

function run(event: { start: string; finish: string }, bufferPct = 10, delivery = true) {
  const applied = applyEvent({
    activities: acts(delivery),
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
  const status = eventStatus({
    schedule: fit.schedule,
    goLiveId,
    calendar: cal,
    startDay: START,
    event,
  });
  return { applied, fit, status };
}

const FAR = { start: "2028-03-05", finish: "2028-03-07" };
const NEAR = { start: "2027-03-14", finish: "2027-03-15" };

describe("what comes after Go-Live", () => {
  it("is the delivery work and the closing items, never the preparation or the gate itself", () => {
    const list = acts(true);
    const after = afterGoLive(list, goLiveId);
    expect(after.has(goLiveId)).toBe(false);
    const names = list.filter((a) => after.has(a.id)).map((a) => a.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "Lessons Learned",
        "Formal Closure & Handover",
        "Execute Day 1",
        "Execute Day 2",
      ])
    );
    const charter = list.find((a) => a.name === "Project Charter")!;
    expect(after.has(charter.id)).toBe(false);
  });

  it("is empty when the plan has no Go-Live gate", () => {
    expect(afterGoLive(acts(), null).size).toBe(0);
  });

  it("the built-in templates have only the closing items after Go-Live", () => {
    const names = acts(false)
      .filter((a) => afterGoLive(acts(false), goLiveId).has(a.id))
      .map((a) => a.name);
    // Only the closing work: the standard closing items and the template's own closing tasks.
    expect(names.sort()).toEqual([
      "Closure Sign-off",
      "Formal Closure & Handover",
      "Hand over to the owning team",
      "Lessons Learned",
      "Post-delivery review",
    ]);
  });
});

describe("applyEvent", () => {
  it("holds the delivery work at the event's first day and the closing items until after its last", () => {
    const { applied } = run(FAR);
    const after = afterGoLive(acts(), goLiveId);
    const pinned = applied.activities.filter((a) => a.eventPin);
    expect(pinned.map((a) => a.name).sort()).toEqual([
      "Execute Day 1",
      "Execute Day 2",
      "Formal Closure & Handover",
      "Hand over to the owning team",
      "Lessons Learned",
      "Post-delivery review",
    ]);
    expect(pinned.length).toBe(applied.pinned);
    expect(pinned.length).toBeGreaterThan(0);
    for (const a of pinned) {
      expect(after.has(a.id)).toBe(true);
      expect(a.isGate).toBe(false);
      expect(a.eventPin).toBe(a.protected || a.closing ? "2028-03-08" : "2028-03-05");
    }
    // Nothing before Go-Live is held, and no gate is.
    for (const a of applied.activities.filter((x) => !after.has(x.id)))
      expect(a.eventPin).toBeNull();
    expect(applied.activities.filter((a) => a.isGate).every((a) => !a.eventPin)).toBe(true);
  });

  it("works out the finish from the event and the plan: nobody types it in", () => {
    const { applied, fit } = run(FAR);
    // The delivery starts at the event, so the finish is some days after the event's last day.
    expect(applied.requestedFinish >= FAR.finish).toBe(true);
    expect(fit.feasibility.requestedFinish).toBe(applied.requestedFinish);
    expect(fit.feasibility.projectedFinish).toBe(applied.requestedFinish);
  });

  it("a template plan (no delivery activities) still anchors the closing items after the event", () => {
    const { applied, fit, status } = run(FAR, 10, false);
    // The two closing items and the template's own closing tasks: all of it after the event's last day.
    expect(applied.pinned).toBe(4);
    for (const a of applied.activities.filter((x) => x.eventPin))
      expect(a.eventPin).toBe("2028-03-08");
    expect(fit.feasibility.fits).toBe(true);
    expect(status.ready).toBe(true);
    const lessons = applied.activities.find((a) => a.name === "Lessons Learned")!;
    expect(fit.schedule.byId[lessons.id].start >= "2028-03-08").toBe(true);
  });

  it("with no Go-Live gate there is nothing to hold: the event's last day is the finish", () => {
    const r = applyEvent({
      activities: acts(),
      goLiveId: null,
      calendar: cal,
      startDay: START,
      basis: "MOST_LIKELY",
      event: FAR,
    });
    expect(r.pinned).toBe(0);
    expect(r.requestedFinish).toBe(FAR.finish);
  });
});

describe("the preparation fits before the event, or it does not", () => {
  it("fits when the event is far enough away, with working days to spare", () => {
    const { fit, status } = run(FAR);
    expect(fit.feasibility.fits).toBe(true);
    expect(fit.feasibility.shortfallDays).toBe(0);
    expect(status.ready).toBe(true);
    expect(status.spareDays!).toBeGreaterThan(20);
    expect(status.goLiveDate! < FAR.start).toBe(true);
  });

  it("the delivery work starts on the event's first working day and nothing starts early", () => {
    const { fit } = run(FAR);
    const after = afterGoLive(acts(), goLiveId);
    const delivery = acts().filter((a) => after.has(a.id) && !a.isGate && !a.protected);
    for (const a of delivery)
      expect(
        fit.schedule.byId[a.id].start >= "2028-03-05",
        `${a.name} starts ${fit.schedule.byId[a.id].start}`
      ).toBe(true);
    const first = delivery.map((a) => fit.schedule.byId[a.id].start).sort()[0];
    expect(first).toBe("2028-03-05"); // a Sunday: a working day here
  });

  it("does not fit when the event is too soon, and says by how many working days Go-Live is late", () => {
    const { fit, status } = run(NEAR);
    expect(fit.feasibility.fits).toBe(false);
    expect(fit.feasibility.shortfallDays).toBeGreaterThan(0);
    expect(status.ready).toBe(false);
    expect(status.spareDays!).toBeLessThan(0);
    // The plan overruns its finish by how late Go-Live is, plus any contingency that sat in float and is carried
    // at the end (the rule every plan follows): never less than the lateness, and close to it.
    expect(fit.feasibility.shortfallDays).toBeGreaterThanOrEqual(-status.spareDays!);
    expect(fit.feasibility.shortfallDays).toBeLessThan(-status.spareDays! + 15);
  });

  it("sizes the contingency on the work, not on the time spent waiting for the event", () => {
    const near = run({ start: "2027-09-05", finish: "2027-09-06" });
    const far = run({ start: "2030-09-05", finish: "2030-09-06" });
    // The same plan: the same critical path and the same buffer, however far away the event is.
    expect(far.fit.feasibility.criticalPathDays).toBe(near.fit.feasibility.criticalPathDays);
    expect(far.fit.feasibility.bufferDays).toBe(near.fit.feasibility.bufferDays);
    expect(far.fit.feasibility.bufferDays).toBe(
      bufferDaysFor(far.fit.feasibility.criticalPathDays, 10)
    );
    expect(far.fit.feasibility.requiredDays).toBeGreaterThan(
      far.fit.feasibility.criticalPathDays * 5
    );
  });

  it("a bigger buffer eats into the spare days before the event", () => {
    const none = run(FAR, 0).status.spareDays!;
    const ten = run(FAR, 10).status.spareDays!;
    expect(ten).toBeLessThanOrEqual(none);
  });
});

describe("calendar: nothing lands on a weekend or holiday", () => {
  it("an event that starts on a non-working day holds the delivery to the next working day", () => {
    // 2028-03-10 is a Friday: a weekend day with Friday and Saturday off.
    const ev = { start: "2028-03-10", finish: "2028-03-11" };
    const { fit, status } = run(ev);
    expect(isWorkingDay(cal, ev.start)).toBe(false);
    expect(status.deliveryDay).toBe("2028-03-12");
    for (const a of fit.schedule.activities) {
      expect(isWorkingDay(cal, a.start), a.id).toBe(true);
      expect(isWorkingDay(cal, a.finish), a.id).toBe(true);
    }
  });

  it("a holiday on the event's first day moves the delivery on too", () => {
    const hol = createCalendar({ weekendDays: [5, 6], holidays: ["2028-03-05"] });
    const applied = applyEvent({
      activities: acts(),
      goLiveId,
      calendar: hol,
      startDay: START,
      basis: "MOST_LIKELY",
      event: FAR,
    });
    const fit = fitToWindow({
      activities: applied.activities,
      calendar: hol,
      startDay: START,
      finishDay: applied.requestedFinish,
      bufferPct: 10,
      basis: "MOST_LIKELY",
    });
    const st = eventStatus({
      schedule: fit.schedule,
      goLiveId,
      calendar: hol,
      startDay: START,
      event: FAR,
    });
    expect(st.deliveryDay).toBe("2028-03-06");
    expect(fit.feasibility.fits).toBe(true);
  });
});

describe("facts win over the event", () => {
  it("delivery work that is already done keeps its real dates (the pin is dropped)", () => {
    const { applied } = run(FAR);
    const after = afterGoLive(acts(), goLiveId);
    const task = applied.activities.find((a) => after.has(a.id) && !a.isGate && !a.protected)!;
    const progress: Record<string, ProgressFact> = Object.fromEntries(
      applied.activities
        .filter((a) => !applied.activities.some((c) => c.parentId === a.id))
        .map((a) => [
          a.id,
          {
            status: "NOT_STARTED" as const,
            percentComplete: 0,
            actualStart: null,
            actualFinish: null,
          },
        ])
    );
    progress[task.id] = {
      status: "DONE",
      percentComplete: 100,
      actualStart: "2027-04-05",
      actualFinish: "2027-04-06",
    };
    const plan2 = computePlanSchedule({
      activities: applied.activities,
      calendar: cal,
      startDay: START,
      finishDay: applied.requestedFinish,
      bufferPct: 10,
      basis: "MOST_LIKELY",
      progress,
      today: "2027-04-20",
    });
    expect(plan2.schedule.byId[task.id].start).toBe("2027-04-05");
    expect(plan2.schedule.byId[task.id].finish).toBe("2027-04-06");
  });
});
