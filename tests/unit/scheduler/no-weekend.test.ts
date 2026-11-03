import { describe, expect, it } from "vitest";
import {
  ScheduleError,
  WorkAxis,
  addCalendarDays,
  createCalendar,
  dayOfWeek,
  fitToWindow,
  isWorkingDay,
  schedulePlan,
  workingDaysBetween,
  workingDaysInclusive,
  type Day,
  type DurationBasis,
  type ScheduleResult,
  type SchedActivity,
} from "@/lib/scheduler";
import { PROJECT_TYPES } from "@/lib/plan/project-types";
import { applyEvent } from "@/lib/scheduler";
import { syncExecutionActivities } from "@/lib/plan/execution";
import { GATE_KEYS } from "@/lib/plan/standard";
import { schedFromPlan } from "../../helpers/sched-from-plan";
import { templatePlan } from "@/lib/plan/templates";
import { ensureStandardItems } from "@/lib/plan/standard";
import { a, dep, gate, rng } from "../../helpers/sched";

/**
 * THE guarantee: no activity is ever scheduled on a weekend day (default Friday and Saturday),
 * a holiday or a blackout date. Every check below uses an ORACLE written independently of the
 * scheduler: plain weekday and date-set lookups on the dates the scheduler returned.
 */
interface Spec {
  weekend: number[];
  holidays: Day[];
}
const oracleWorking = (spec: Spec, day: Day) =>
  !spec.weekend.includes(new Date(`${day}T00:00:00Z`).getUTCDay()) && !spec.holidays.includes(day);

/** Every date the schedule hands out, for every activity, early and late. */
function allDates(r: ScheduleResult): Day[] {
  return r.activities.flatMap((x) => [x.start, x.finish, x.lateStart, x.lateFinish]);
}

function assertNoNonWorkingDay(r: ScheduleResult, spec: Spec, label: string) {
  for (const x of r.activities)
    for (const d of [x.start, x.finish, x.lateStart, x.lateFinish])
      expect(
        oracleWorking(spec, d),
        `${label}: ${x.id} has a date on a non-working day: ${d} (weekday ${dayOfWeek(d)})`
      ).toBe(true);
}

describe("nothing lands on Friday, Saturday or a holiday (default Sunday-to-Thursday week)", () => {
  const spec: Spec = {
    weekend: [5, 6],
    holidays: ["2027-03-09", "2027-03-14", "2027-03-24", "2027-04-04", "2027-04-05", "2027-05-03"],
  };
  const cal = createCalendar({ weekendDays: spec.weekend, holidays: spec.holidays });

  it("a long serial chain of short tasks never touches Friday, Saturday or a holiday", () => {
    const r = rng(11);
    const acts: SchedActivity[] = [];
    for (let i = 0; i < 120; i++) acts.push(a(`t${i}`, r.int(1, 4), i ? [dep(`t${i - 1}`)] : []));
    const s = schedulePlan(acts, { calendar: cal, startDay: "2027-03-07" });
    assertNoNonWorkingDay(s, spec, "serial chain");
    const weekdays = new Set(allDates(s).map(dayOfWeek));
    expect(weekdays.has(5)).toBe(false); // no Friday, anywhere
    expect(weekdays.has(6)).toBe(false); // no Saturday, anywhere
    for (const h of spec.holidays) expect(allDates(s)).not.toContain(h);
    // The chain is long enough that it must have crossed several weekends and every holiday.
    expect(s.finishDay > "2027-06-01").toBe(true);
  });

  it("a task that would end on a Friday ends on the Thursday before, and the next one starts on Sunday", () => {
    const s = schedulePlan([a("A", 5), a("B", 1, [dep("A")])], {
      calendar: createCalendar(),
      startDay: "2027-03-07",
    });
    expect(dayOfWeek(s.byId.A.finish)).toBe(4); // Thursday
    expect(dayOfWeek(s.byId.B.start)).toBe(0); // Sunday
  });

  it("a milestone on the day before a weekend is dated on Thursday, not Friday", () => {
    const s = schedulePlan([a("A", 5), gate("G", [dep("A")])], {
      calendar: createCalendar(),
      startDay: "2027-03-07",
    });
    expect(dayOfWeek(s.byId.G.start)).toBe(4);
  });

  it("a holiday in the middle of a task: the work moves past it and the task keeps its working-day length", () => {
    const s = schedulePlan([a("A", 6)], { calendar: cal, startDay: "2027-03-07" });
    expect(allDates(s)).not.toContain("2027-03-09");
    expect(workingDaysInclusive(cal, s.byId.A.start, s.byId.A.finish)).toBe(6);
  });

  it("a project that is asked to start ON a holiday starts on the next working day", () => {
    const s = schedulePlan([a("A", 1)], { calendar: cal, startDay: "2027-03-14" });
    expect(s.byId.A.start).toBe("2027-03-15");
  });

  it("consecutive holidays and a weekend in a row are all skipped", () => {
    const s = schedulePlan([a("A", 1), a("B", 1, [dep("A")])], {
      calendar: createCalendar({ holidays: ["2027-04-04", "2027-04-05"] }),
      startDay: "2027-04-01", // a Thursday: the 1st is Thursday
    });
    expect(s.byId.A.start).toBe("2027-04-01");
    expect(s.byId.B.start).toBe("2027-04-06"); // Fri, Sat (weekend), Sun 4 and Mon 5 (holidays), then Tuesday
  });

  it("fit-to-window (which adds buffer) never lands anything on a non-working day either", () => {
    const acts = [
      a("A", 7),
      gate("G1", [dep("A")]),
      a("B", 9, [dep("G1")]),
      gate("G2", [dep("B")]),
    ];
    const fit = fitToWindow({
      activities: acts,
      calendar: cal,
      startDay: "2027-03-07",
      finishDay: "2027-09-01",
      bufferPct: 25,
      basis: "MOST_LIKELY",
    });
    assertNoNonWorkingDay(fit.schedule, spec, "buffered");
    expect(oracleWorking(spec, fit.feasibility.projectedFinish)).toBe(true);
    expect(oracleWorking(spec, fit.feasibility.startDay)).toBe(true);
  });
});

describe("the same guarantee for other weekends and many random plans", () => {
  it("holds for a Saturday-Sunday weekend, no weekend, and a six-day week", () => {
    for (const weekend of [[0, 6], [], [5], [1, 2, 3, 4, 5, 6]]) {
      const spec: Spec = { weekend, holidays: ["2027-03-10", "2027-03-22"] };
      const cal = createCalendar({ weekendDays: weekend, holidays: spec.holidays });
      const acts = [
        a("A", 4),
        a("B", 6, [dep("A")]),
        a("C", 3, [dep("A", "SS", 1)]),
        gate("G", [dep("B"), dep("C")]),
        a("D", 5, [dep("G")]),
      ];
      assertNoNonWorkingDay(
        schedulePlan(acts, { calendar: cal, startDay: "2027-03-07" }),
        spec,
        `weekend ${weekend}`
      );
    }
  });

  it("holds, and every constraint is met, across 500 random plans, calendars, holidays and link types", () => {
    const r = rng(20270307);
    let scheduled = 0;
    let rejected = 0;
    for (let trial = 0; trial < 500; trial++) {
      // --- a random calendar
      const weekend = [0, 1, 2, 3, 4, 5, 6].filter(() => r.chance(0.28)).slice(0, 5);
      const start = addCalendarDays("2027-01-01", r.int(0, 400));
      const holidays = Array.from({ length: r.int(0, 40) }, () =>
        addCalendarDays(start, r.int(-5, 260))
      );
      const spec: Spec = { weekend, holidays };
      const cal = createCalendar({ weekendDays: weekend, holidays });

      // --- a random plan: groups, milestones, gates, all four link types, lags and leads.
      // Built in two phases. Phase 1: the hierarchy. Phase 2: links, allowed only when EVERY leaf of
      // the predecessor comes before EVERY leaf of the successor (by index), which makes the plan
      // acyclic by construction even when links go to or from groups.
      const n = r.int(3, 45);
      const kind = Array.from({ length: n }, () => {
        const isGate = r.chance(0.07);
        return { isGate, isMilestone: !isGate && r.chance(0.07) };
      });
      const parent: (number | null)[] = [];
      for (let i = 0; i < n; i++) {
        const candidates = Array.from({ length: i }, (_, j) => j).filter(
          (j) => !kind[j].isGate && !kind[j].isMilestone
        );
        parent.push(candidates.length && r.chance(0.25) ? r.pick(candidates) : null);
      }
      const kids = (p: number) => parent.map((q, i) => (q === p ? i : -1)).filter((i) => i >= 0);
      const leafIdx = (i: number): number[] => {
        const k = kids(i);
        return k.length ? k.flatMap(leafIdx) : [i];
      };
      const acts: SchedActivity[] = [];
      for (let i = 0; i < n; i++) {
        const o = r.int(0, 4);
        const m = o + r.int(0, 6);
        const p = m + r.int(0, 8);
        const deps: SchedActivity["dependencies"] = [];
        const myMin = Math.min(...leafIdx(i));
        for (let k = r.int(0, 3); k > 0; k--) {
          const j = r.int(0, n - 1);
          if (j === i || Math.max(...leafIdx(j)) >= myMin) continue;
          if (deps.some((d) => d.predecessorId === `t${j}`)) continue;
          deps.push(
            dep(`t${j}`, r.pick(["FS", "FS", "FS", "SS", "FF", "SF"] as const), r.int(-2, 4))
          );
        }
        acts.push(
          a(`t${i}`, m, deps, {
            durationO: o,
            durationM: m,
            durationP: p,
            ...kind[i],
            parentId: parent[i] === null ? null : `t${parent[i]}`,
          })
        );
      }
      const basis: DurationBasis = r.chance(0.5) ? "PERT" : "MOST_LIKELY";
      const gates = acts.filter((x) => x.isGate);
      const bufferBefore = Object.fromEntries(
        gates.filter(() => r.chance(0.6)).map((g) => [g.id, r.int(0, 3)])
      );

      let s: ScheduleResult;
      try {
        s = schedulePlan(acts, { calendar: cal, startDay: start, basis, bufferBefore });
      } catch (e) {
        // Not expected for these plans (acyclic by construction), but a rejection must always be a ScheduleError.
        expect(e).toBeInstanceOf(ScheduleError);
        rejected++;
        continue;
      }
      scheduled++;

      // 1. nothing on a weekend day or a holiday (oracle)
      assertNoNonWorkingDay(s, spec, `trial ${trial}`);

      const parents = new Set(acts.map((x) => x.parentId).filter((v): v is string => !!v));
      const leaves = acts.filter((x) => !parents.has(x.id));
      const axis = new WorkAxis(cal, start);

      for (const x of leaves) {
        const sx = s.byId[x.id];
        // 2. the work occupies exactly `duration` working days, from a working start to a working finish
        if (sx.duration > 0) {
          expect(sx.start <= sx.finish).toBe(true);
          expect(workingDaysInclusive(cal, sx.start, sx.finish), `trial ${trial} ${x.id}`).toBe(
            sx.duration
          );
          expect(workingDaysBetween(cal, axis.first, sx.start)).toBe(sx.startIndex);
          expect(isWorkingDay(cal, sx.start) && isWorkingDay(cal, sx.finish)).toBe(true);
        } else {
          expect(sx.start).toBe(sx.finish);
        }
        // 3. float is never negative without a deadline
        expect(sx.totalFloat).toBeGreaterThanOrEqual(0);
        expect(sx.lateStartIndex).toBeGreaterThanOrEqual(sx.startIndex);
      }

      // 4. every dependency between two single activities is honoured, buffer included
      for (const x of leaves)
        for (const d of x.dependencies) {
          const p = s.byId[d.predecessorId];
          if (p.isSummary) continue;
          const sx = s.byId[x.id];
          const b = bufferBefore[x.id] ?? 0;
          const dx = sx.finishIndex - sx.startIndex;
          const rhs = d.type === "FS" || d.type === "FF" ? p.finishIndex : p.startIndex;
          const need =
            d.type === "FS" || d.type === "SS" ? rhs + d.lagDays + b : rhs + d.lagDays + b - dx;
          expect(
            sx.startIndex,
            `trial ${trial}: ${d.type} ${d.predecessorId}->${x.id}`
          ).toBeGreaterThanOrEqual(need);
        }

      // 5. the project length is the latest finish, and a critical activity ends the project
      expect(s.finishIndex).toBe(Math.max(...leaves.map((x) => s.byId[x.id].finishIndex)));
      expect(s.criticalPath.some((id) => s.byId[id].finishIndex === s.finishIndex)).toBe(true);

      // 6. a repeat run gives exactly the same answer
      if (trial % 25 === 0)
        expect(schedulePlan(acts, { calendar: cal, startDay: start, basis, bufferBefore })).toEqual(
          s
        );
    }
    // Most random plans are schedulable; the test would be vacuous if nearly all were rejected.
    expect(scheduled).toBeGreaterThan(480);
    expect(scheduled + rejected).toBe(500);
  }, 60_000);
});

describe("the real templates: all 13 project types", () => {
  const holidays = [
    "2027-03-09",
    "2027-03-24",
    "2027-04-05",
    "2027-05-03",
    "2027-05-04",
    "2027-06-16",
    "2027-09-23",
  ];
  const calendars: [string, number[]][] = [
    ["Sun-Thu (Friday and Saturday off)", [5, 6]],
    ["Mon-Fri (Saturday and Sunday off)", [0, 6]],
  ];
  for (const type of PROJECT_TYPES)
    for (const [name, weekend] of calendars)
      it(`${type}, ${name}: schedules, and nothing is on a weekend day or a holiday`, () => {
        const plan = ensureStandardItems(templatePlan(type));
        const spec: Spec = { weekend, holidays };
        const cal = createCalendar({ weekendDays: weekend, holidays });
        const s = schedulePlan(plan.activities, {
          calendar: cal,
          startDay: "2027-03-07",
          basis: "PERT",
        });
        assertNoNonWorkingDay(s, spec, type);
        expect(s.finishIndex).toBeGreaterThan(10);
        // Every gate is placed, and the last one (Closure Sign-off) is at or after the end of all the work it covers.
        const gates = plan.activities.filter((x) => x.isGate);
        expect(gates).toHaveLength(4);
        for (const g of gates) expect(s.byId[g.id].start).toBeTruthy();
        // Gates happen in order: charter, plan, go-live, closure.
        const byKey = (k: string) => s.byId[plan.activities.find((x) => x.standardKey === k)!.id];
        expect(byKey("GATE_CHARTER").startIndex).toBeLessThanOrEqual(byKey("GATE_PLAN").startIndex);
        expect(byKey("GATE_PLAN").startIndex).toBeLessThanOrEqual(byKey("GATE_GOLIVE").startIndex);
        expect(byKey("GATE_GOLIVE").startIndex).toBeLessThanOrEqual(
          byKey("GATE_CLOSURE").startIndex
        );
      });
});

describe("the one exception: pinned event-day activities (Execute Day N, and a tear-down held to the last day) sit on their own day of the event", () => {
  const base = syncExecutionActivities(ensureStandardItems(templatePlan("CUSTOM")), 7).plan;
  // The generic template's last closing activity is held to the last day of the event, like a tear-down.
  const heldName = "Post-delivery review";
  const plan = {
    ...base,
    activities: base.activities.map((x) =>
      x.name === heldName ? { ...x, heldToLastEventDay: true } : x
    ),
  };
  const goLive = plan.activities.find((x) => x.standardKey === GATE_KEYS.golive)!.id;
  const exec = new Map(plan.activities.filter((x) => x.eventDay).map((x) => [x.id, x.eventDay!]));
  const held = new Set(plan.activities.filter((x) => x.heldToLastEventDay).map((x) => x.id));

  /**
   * The ORACLE: only a pinned event-day activity may be on a non-working day, and then exactly on its day: an execution
   * day on its own day of the event, a held activity on the last day.
   */
  function assertOnlyPinnedEventDaysAreOffCalendar(
    r: ScheduleResult,
    spec: Spec,
    eventStart: Day,
    eventFinish: Day
  ) {
    expect(held.size).toBe(1);
    for (const x of r.activities) {
      const n = exec.get(x.id);
      for (const d of [x.start, x.finish, x.lateStart, x.lateFinish]) {
        if (held.has(x.id)) expect(d, "the held activity").toBe(eventFinish);
        else if (n === undefined)
          expect(oracleWorking(spec, d), `${x.id} is off the calendar on ${d}`).toBe(true);
        else expect(d, `execution day ${n}`).toBe(addCalendarDays(eventStart, n - 1));
      }
    }
  }

  const weekends: [string, number[]][] = [
    ["Friday and Saturday", [5, 6]],
    ["Saturday and Sunday", [0, 6]],
    ["no weekend", []],
    ["a six-day weekend", [1, 2, 3, 4, 5, 6]],
  ];
  for (const [name, weekend] of weekends)
    it(`${name}: a seven-day event covers every day of the week, and only the execution days are off the calendar`, () => {
      const holidays = ["2027-10-21", "2027-10-26"];
      const spec: Spec = { weekend, holidays };
      const cal = createCalendar({ weekendDays: weekend, holidays });
      const event = { start: "2027-10-20", finish: "2027-10-26" };
      const applied = applyEvent({
        activities: schedFromPlan(plan),
        goLiveId: goLive,
        calendar: cal,
        startDay: "2027-03-07",
        basis: "MOST_LIKELY",
        event,
      });
      const fit = fitToWindow({
        activities: applied.activities,
        calendar: cal,
        startDay: "2027-03-07",
        finishDay: applied.requestedFinish,
        bufferPct: 10,
        basis: "MOST_LIKELY",
      });
      assertOnlyPinnedEventDaysAreOffCalendar(fit.schedule, spec, event.start, event.finish);
      // The closing items still follow the working calendar, after the event.
      const closer = plan.activities.find((x) => x.standardKey === "FORMAL_CLOSURE")!;
      expect(fit.schedule.byId[closer.id].start > event.finish).toBe(true);
    });

  it("without the exception the same schedule WOULD break the rule: the check can fail", () => {
    const spec: Spec = { weekend: [5, 6], holidays: [] };
    const cal = createCalendar({ weekendDays: [5, 6] });
    const applied = applyEvent({
      activities: schedFromPlan(plan),
      goLiveId: goLive,
      calendar: cal,
      startDay: "2027-03-07",
      basis: "MOST_LIKELY",
      event: { start: "2027-10-20", finish: "2027-10-26" },
    });
    const s = schedulePlan(applied.activities, { calendar: cal, startDay: "2027-03-07" });
    expect(() => assertNoNonWorkingDay(s, spec, "event")).toThrow();
  });
});
