import { describe, expect, it } from "vitest";
import {
  addCalendarDays,
  applyEvent,
  calendarDaysBetween,
  createCalendar,
  deriveEvent,
  fitToWindow,
  isWorkingDay,
  schedulePlan,
} from "@/lib/scheduler";
import {
  adoptExecutionDays,
  normalizeExecutionLinks,
  syncExecutionActivities,
} from "@/lib/plan/execution";
import { GATE_KEYS, STANDARD_KEYS, ensureStandardItems } from "@/lib/plan/standard";
import { hasErrors, validatePlan } from "@/lib/plan/ops";
import { templatePlan } from "@/lib/plan/templates";
import type { Plan, PlanActivity } from "@/lib/plan/types";
import { rng } from "../../helpers/sched";
import { schedFromPlan } from "../../helpers/sched-from-plan";

/**
 * A plan as a model writes it: set-up after Go-Live, then "Execute Day 1" ... "Execute Day N" CHAINED one after the other,
 * then tear-down. Chained by working days, a weekend between two days splits the event (Thursday, then Sunday).
 */
function chained(days: number): Plan {
  const base = ensureStandardItems(templatePlan("EVENT_CONFERENCE"));
  const goLive = base.activities.find((a) => a.standardKey === GATE_KEYS.golive)!;
  const ws = goLive.workstreamId;
  const mk = (id: string, name: string, pred: string[], durationM = 1): PlanActivity => ({
    id,
    workstreamId: ws,
    parentId: null,
    wbsCode: "",
    name,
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
    dependencies: pred.map((p) => ({ predecessorId: p, type: "FS" as const, lagDays: 0 })),
  });
  const setup = mk("setup", "Event set-up and final walkthrough", [goLive.id], 2);
  const execs = Array.from({ length: days }, (_, i) =>
    mk(`day${i + 1}`, `Execute Day ${i + 1}`, [i === 0 ? "setup" : `day${i}`])
  );
  const teardown = mk("teardown", "Event tear-down and handover", [`day${days}`], 2);
  return ensureStandardItems({
    ...base,
    activities: [...base.activities, setup, ...execs, teardown],
  });
}

const dow = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();

function place(plan: Plan, startDay: string, weekend: number[], holidays: string[] = []) {
  const cal = createCalendar({ weekendDays: weekend, holidays });
  const acts = schedFromPlan(plan);
  const goLiveId = plan.activities.find((a) => a.standardKey === GATE_KEYS.golive)!.id;
  const ev = deriveEvent({
    activities: acts,
    goLiveId,
    calendar: cal,
    startDay,
    basis: "MOST_LIKELY",
    bufferPct: 10,
  })!;
  const applied = applyEvent({
    activities: acts,
    goLiveId: plan.activities.find((a) => a.standardKey === GATE_KEYS.golive)!.id,
    calendar: cal,
    startDay,
    basis: "MOST_LIKELY",
    event: ev,
  });
  const fit = fitToWindow({
    activities: applied.activities,
    calendar: cal,
    startDay,
    finishDay: addCalendarDays(startDay, 3000),
    bufferPct: 10,
    basis: "MOST_LIKELY",
  });
  return { cal, ev, fit };
}

describe("recognising the execution days a model wrote", () => {
  const raw = chained(3);
  const named = (p: Plan, n: string) => p.activities.find((a) => a.name === n)!;

  it("marks 'Execute Day N' with its number, and nothing else", () => {
    const p = adoptExecutionDays(raw);
    expect(p.activities.filter((a) => a.eventDay).map((a) => [a.name, a.eventDay])).toEqual([
      ["Execute Day 1", 1],
      ["Execute Day 2", 2],
      ["Execute Day 3", 3],
    ]);
    expect(named(p, "Event set-up and final walkthrough").eventDay).toBeFalsy();
    expect(named(p, "Event tear-down and handover").eventDay).toBeFalsy();
  });

  it("takes a number once, ignores gates and standard items, and leaves a plan without Go-Live alone", () => {
    const twice: Plan = {
      ...raw,
      activities: [
        ...raw.activities,
        { ...named(raw, "Execute Day 2"), id: "dup", name: "Execute Day 2" },
      ],
    };
    expect(adoptExecutionDays(twice).activities.filter((a) => a.eventDay === 2)).toHaveLength(1);
    const noGoLive: Plan = {
      ...raw,
      activities: raw.activities.filter((a) => a.standardKey !== GATE_KEYS.golive),
    };
    expect(adoptExecutionDays(noGoLive)).toBe(noGoLive);
    expect(adoptExecutionDays(adoptExecutionDays(raw))).toEqual(adoptExecutionDays(raw));
  });

  it("the days stop waiting for each other: each waits for the set-up, and the tear-down waits for all of them", () => {
    const p = normalizeExecutionLinks(adoptExecutionDays(raw));
    const setup = named(p, "Event set-up and final walkthrough").id;
    for (const n of [1, 2, 3])
      expect(named(p, `Execute Day ${n}`).dependencies.map((d) => d.predecessorId)).toEqual([
        setup,
      ]);
    expect(
      named(p, "Event tear-down and handover")
        .dependencies.map((d) => d.predecessorId)
        .sort()
    ).toEqual(["day1", "day2", "day3"]);
    // The closing items wait for all of them too (they waited for the chain's last day before).
    expect(hasErrors(validatePlan(p, STANDARD_KEYS))).toBe(false);
  });

  it("is what saving a plan does: sync with no event dates recognises and rewires, adds and removes nothing", () => {
    const r = syncExecutionActivities(raw, null);
    expect(r.added).toEqual([]);
    expect(r.removed).toEqual([]);
    expect(r.plan.activities.filter((a) => a.eventDay)).toHaveLength(3);
  });
});

describe("with no event dates the execution days are one consecutive block", () => {
  const weekends: [string, number[]][] = [
    ["Friday and Saturday", [5, 6]],
    ["Saturday and Sunday", [0, 6]],
    ["Sunday only", [0]],
  ];

  for (const [label, weekend] of weekends)
    it(`${label}: for every earliest start, every event length from 1 to 6 days (some starts fall across a weekend)`, () => {
      let crossedAWeekend = 0;
      for (let days = 1; days <= 6; days++) {
        const plan = syncExecutionActivities(chained(days), null).plan;
        for (let offset = 0; offset < 21; offset++) {
          const start = addCalendarDays("2027-03-07", offset);
          const { cal, ev, fit } = place(plan, start, weekend);
          const dates = plan.activities
            .filter((a) => a.eventDay)
            .sort((a, b) => a.eventDay! - b.eventDay!)
            .map((a) => fit.schedule.byId[a.id].start);
          // Day n is the nth day of the block: consecutive, never split.
          dates.forEach((d, i) =>
            expect(d, `${days} days from ${start}`).toBe(addCalendarDays(dates[0], i))
          );
          expect(dates[0]).toBe(ev.start);
          expect(dates.at(-1)).toBe(ev.finish);
          if (dates.some((d) => !isWorkingDay(cal, d))) crossedAWeekend++;
          // The block starts on a working day, once the set-up is done.
          expect(isWorkingDay(cal, dates[0])).toBe(true);
          const setup = fit.schedule.byId["setup"];
          expect(setup.finish < dates[0]).toBe(true);
          // Everything after the event follows the working calendar, after the last day.
          const tear = fit.schedule.byId["teardown"];
          expect(tear.start > dates.at(-1)!).toBe(true);
          expect(isWorkingDay(cal, tear.start)).toBe(true);
          expect(isWorkingDay(cal, tear.finish)).toBe(true);
        }
      }
      // The point of the test: some of those blocks really do contain non-working days.
      if (weekend.length > 1 || weekend[0] === 0) expect(crossedAWeekend).toBeGreaterThan(10);
    });

  it("the chained plan WOULD split: Thursday, then Sunday (what was wrong)", () => {
    const cal = createCalendar({ weekendDays: [5, 6] });
    // The same plan, execution days chained, with no pins at all.
    const plan = chained(2);
    const s = schedulePlan(schedFromPlan(plan), { calendar: cal, startDay: "2027-03-07" });
    const d1 = s.byId["day1"].start;
    const d2 = s.byId["day2"].start;
    // Consecutive working days: if Day 1 is a Thursday, Day 2 is the Sunday after.
    const gap = calendarDaysBetween(d1, d2);
    expect(gap === 1 || dow(d1) === 4).toBe(true);
    // Sweep starts until Day 1 lands on a Thursday: the split appears.
    let split = false;
    for (let off = 0; off < 14 && !split; off++) {
      const s2 = schedulePlan(schedFromPlan(plan), {
        calendar: cal,
        startDay: addCalendarDays("2027-03-07", off),
      });
      if (calendarDaysBetween(s2.byId["day1"].start, s2.byId["day2"].start) > 1) split = true;
    }
    expect(split).toBe(true);
  });

  it("randomised: plans with random set-up lengths, holidays and weekends keep the block consecutive", () => {
    const r = rng(5150);
    for (let trial = 0; trial < 150; trial++) {
      const days = r.int(1, 5);
      const weekend = [[5, 6], [0, 6], [0], [], [5]][r.int(0, 4)];
      const holidays = Array.from({ length: r.int(0, 12) }, () =>
        addCalendarDays("2027-03-07", r.int(0, 200))
      );
      const plan = syncExecutionActivities(chained(days), null).plan;
      const { fit } = place(plan, addCalendarDays("2027-03-07", r.int(0, 60)), weekend, holidays);
      const dates = plan.activities
        .filter((a) => a.eventDay)
        .sort((a, b) => a.eventDay! - b.eventDay!)
        .map((a) => fit.schedule.byId[a.id].start);
      dates.forEach((d, i) => expect(d).toBe(addCalendarDays(dates[0], i)));
    }
  });

  it("a plan with no execution days has no event to derive", () => {
    const plan = ensureStandardItems(templatePlan("EVENT_CONFERENCE"));
    const cal = createCalendar();
    expect(
      deriveEvent({
        activities: schedFromPlan(plan),
        goLiveId: null,
        calendar: cal,
        startDay: "2027-03-07",
        basis: "MOST_LIKELY",
        bufferPct: 10,
      })
    ).toBeNull();
  });
});
