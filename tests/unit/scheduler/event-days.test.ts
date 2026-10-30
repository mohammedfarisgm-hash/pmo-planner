import { describe, expect, it } from "vitest";
import {
  addCalendarDays,
  applyEvent,
  buildOptions,
  createCalendar,
  eventDays,
  fitToWindow,
  isWorkingDay,
  latestSafeStart,
  schedulePlan,
  startEarlierChange,
  type FitInput,
  type SchedActivity,
} from "@/lib/scheduler";
import { syncExecutionActivities } from "@/lib/plan/execution";
import { GATE_KEYS, ensureStandardItems } from "@/lib/plan/standard";
import { templatePlan } from "@/lib/plan/templates";
import { schedFromPlan } from "../../helpers/sched-from-plan";

// The week is Sunday to Thursday: Friday and Saturday are the weekend. 2027-09-19 is a Sunday, made a holiday.
const HOLIDAY = "2027-09-19";
const cal = createCalendar({ weekendDays: [5, 6], holidays: [HOLIDAY] });
const START = "2027-03-07";
// Thursday to Sunday: a working day, the weekend, and a holiday.
const EVENT = { start: "2027-09-16", finish: "2027-09-19" };

const plan = syncExecutionActivities(ensureStandardItems(templatePlan("EVENT_CONFERENCE")), 4).plan;
const goLiveId = plan.activities.find((a) => a.standardKey === GATE_KEYS.golive)!.id;
const acts = schedFromPlan(plan);

function build(event = EVENT, startDay = START, bufferPct = 10) {
  const applied = applyEvent({
    activities: acts,
    goLiveId,
    calendar: cal,
    startDay,
    basis: "MOST_LIKELY",
    event,
  });
  const fit = fitToWindow({
    activities: applied.activities,
    calendar: cal,
    startDay,
    finishDay: applied.requestedFinish,
    bufferPct,
    basis: "MOST_LIKELY",
  });
  return { applied, fit };
}

describe("event days on a Friday, a Saturday or a holiday", () => {
  const { applied, fit } = build();
  const exec = plan.activities.filter((a) => a.eventDay);

  it("each execution activity is dated on ITS day of the event, whatever day of the week it is", () => {
    expect(exec).toHaveLength(4);
    for (const a of exec) {
      const want = addCalendarDays(EVENT.start, a.eventDay! - 1);
      const s = fit.schedule.byId[a.id];
      expect([s.start, s.finish, s.lateStart, s.lateFinish], a.name).toEqual([
        want,
        want,
        want,
        want,
      ]);
    }
    const dow = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();
    // Thursday, Friday, Saturday, and the holiday Sunday.
    expect(exec.map((a) => dow(fit.schedule.byId[a.id].start))).toEqual([4, 5, 6, 0]);
    expect(isWorkingDay(cal, fit.schedule.byId[exec[1].id].start)).toBe(false);
    expect(isWorkingDay(cal, fit.schedule.byId[exec[3].id].start)).toBe(false);
  });

  it("everything else still follows the working calendar: not one other date is on a non-working day", () => {
    const fixed = new Set(exec.map((a) => a.id));
    for (const x of fit.schedule.activities) {
      if (fixed.has(x.id)) continue;
      for (const d of [x.start, x.finish, x.lateStart, x.lateFinish])
        expect(isWorkingDay(cal, d), `${x.id} is on ${d}`).toBe(true);
    }
  });

  it("the closing items start the day after the event ends, on a working day", () => {
    const closer = plan.activities.find((a) => a.standardKey === "LESSONS_LEARNED")!;
    expect(fit.schedule.byId[closer.id].start).toBe("2027-09-20");
    expect(isWorkingDay(cal, "2027-09-20")).toBe(true);
  });

  it("they are pinned and fixed by the event, never by the editor", () => {
    for (const a of exec) {
      const out = applied.activities.find((x) => x.id === a.id)!;
      expect(out.eventPin).toBe(addCalendarDays(EVENT.start, a.eventDay! - 1));
      expect(out.fixedDay).toBe(out.eventPin);
    }
    // Everything else carries no fixed day.
    for (const x of applied.activities.filter((y) => !y.eventDay))
      expect(x.fixedDay ?? null).toBeNull();
  });

  it("moving the event moves the execution days with it (they are stored as numbers, not dates)", () => {
    const later = { start: "2027-10-14", finish: "2027-10-17" };
    const { fit: f2 } = build(later);
    for (const a of exec)
      expect(f2.schedule.byId[a.id].start).toBe(addCalendarDays(later.start, a.eventDay! - 1));
  });

  it("an execution activity whose day is a working day behaves exactly like a pinned task", () => {
    const one = syncExecutionActivities(
      ensureStandardItems(templatePlan("EVENT_CONFERENCE")),
      1
    ).plan;
    const sched = schedFromPlan(one);
    const ev = { start: "2027-09-16", finish: "2027-09-16" };
    const a1 = applyEvent({
      activities: sched,
      goLiveId: one.activities.find((a) => a.standardKey === GATE_KEYS.golive)!.id,
      calendar: cal,
      startDay: START,
      basis: "MOST_LIKELY",
      event: ev,
    });
    const s = schedulePlan(a1.activities, { calendar: cal, startDay: START });
    const day1 = one.activities.find((a) => a.eventDay === 1)!;
    expect(s.byId[day1.id].start).toBe("2027-09-16");
    expect(s.byId[day1.id].finish).toBe("2027-09-16");
  });

  it("the event days are listed, first to last", () => {
    expect(eventDays(EVENT)).toEqual(["2027-09-16", "2027-09-17", "2027-09-18", "2027-09-19"]);
    expect(eventDays({ start: "2027-09-16", finish: "2027-09-16" })).toEqual(["2027-09-16"]);
  });
});

describe("the latest safe start", () => {
  const args = (event = EVENT, startDay = START) => ({
    activities: acts,
    goLiveId,
    calendar: cal,
    startDay,
    basis: "MOST_LIKELY" as const,
    bufferPct: 10,
    event,
    finishDay: null,
  });
  const fitsFrom = (startDay: string, event = EVENT) => build(event, startDay).fit.feasibility.fits;

  it("is the last working day work can begin and still be ready: that day fits, the next working day does not", () => {
    const r = latestSafeStart(args());
    expect(r.status).toBe("ok");
    expect(isWorkingDay(cal, r.day!)).toBe(true);
    expect(fitsFrom(r.day!)).toBe(true);
    // Brute force: no later working day fits.
    let d = addCalendarDays(r.day!, 1);
    for (let i = 0; i < 40; i++, d = addCalendarDays(d, 1))
      if (isWorkingDay(cal, d)) expect(fitsFrom(d), d).toBe(false);
  });

  it("is never before the earliest start, and moves with the event", () => {
    const a = latestSafeStart(args());
    const b = latestSafeStart(args({ start: "2027-11-11", finish: "2027-11-14" }));
    expect(a.day! >= START).toBe(true);
    expect(b.day! > a.day!).toBe(true);
  });

  it("says 'late' when even the earliest start is too late", () => {
    const r = latestSafeStart(args({ start: "2027-03-14", finish: "2027-03-15" }));
    expect(r).toEqual({ status: "late", day: null });
  });

  it("for a plain finish date it is the last start that still meets it", () => {
    const base = schedFromPlan(ensureStandardItems(templatePlan("PROCESS_IMPROVEMENT")));
    const finishDay = "2027-12-30";
    const r = latestSafeStart({
      activities: base,
      goLiveId: null,
      calendar: cal,
      startDay: START,
      basis: "MOST_LIKELY",
      bufferPct: 10,
      event: null,
      finishDay,
    });
    expect(r.status).toBe("ok");
    const fits = (s: string) =>
      fitToWindow({
        activities: base,
        calendar: cal,
        startDay: s,
        finishDay,
        bufferPct: 10,
        basis: "MOST_LIKELY",
      }).feasibility.fits;
    expect(fits(r.day!)).toBe(true);
    let d = addCalendarDays(r.day!, 1);
    for (let i = 0; i < 20; i++, d = addCalendarDays(d, 1))
      if (isWorkingDay(cal, d)) expect(fits(d)).toBe(false);
  });

  it("has no answer when there is no date to meet", () => {
    expect(latestSafeStart({ ...args(), event: null, finishDay: null })).toEqual({
      status: "na",
      day: null,
    });
  });
});

describe("start earlier", () => {
  const tooSoon = () => {
    const { applied } = build({ start: "2027-04-04", finish: "2027-04-05" });
    const input: FitInput = {
      activities: applied.activities,
      calendar: cal,
      startDay: START,
      finishDay: applied.requestedFinish,
      bufferPct: 10,
      basis: "MOST_LIKELY",
    };
    return input;
  };

  it("finds the smallest number of calendar days earlier that makes the plan fit", () => {
    const input = tooSoon();
    expect(fitToWindow(input).feasibility.fits).toBe(false);
    const c = startEarlierChange(input);
    expect(c).not.toBeNull();
    expect(c!.kind).toBe("startDate");
    const to = (c as { to: string }).to;
    expect(to < START).toBe(true);
    const fitsAt = (day: string) => fitToWindow({ ...input, startDay: day }).feasibility.fits;
    expect(fitsAt(to)).toBe(true);
    // It is a working day, and the next working day does not fit: it is the smallest move.
    expect(isWorkingDay(cal, to)).toBe(true);
    let next = addCalendarDays(to, 1);
    while (!isWorkingDay(cal, next)) next = addCalendarDays(next, 1);
    expect(fitsAt(next)).toBe(false);
  });

  it("is one of the offered options, with a risk note asking you to confirm you can start earlier", () => {
    const input = tooSoon();
    const o = buildOptions(input, fitToWindow(input)).find((x) => x.id === "start_earlier")!;
    expect(o.resolves).toBe(true);
    expect(o.riskNote).toMatch(/earlier/i);
    expect(o.changes[0]).toMatchObject({ kind: "startDate" });
  });

  it("is not offered when even a year earlier does not help", () => {
    const input = { ...tooSoon(), activities: tooSoon().activities.map((a) => ({ ...a })) };
    // An activity so long that a year more does not cover it.
    const long: SchedActivity = {
      ...input.activities.find((a) => !a.isGate && !a.isMilestone && !a.parentId)!,
      durationO: 5000,
      durationM: 5000,
      durationP: 5000,
    };
    const acts2 = input.activities.map((a) => (a.id === long.id ? long : a));
    expect(startEarlierChange({ ...input, activities: acts2 })).toBeNull();
  });
});
