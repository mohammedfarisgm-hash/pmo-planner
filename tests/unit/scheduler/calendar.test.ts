import { describe, expect, it } from "vitest";
import {
  CalendarError,
  DEFAULT_WEEKEND,
  WorkAxis,
  addCalendarDays,
  addWorkingDays,
  calendarDaysBetween,
  createCalendar,
  dayOfWeek,
  formatDay,
  isValidDay,
  isWorkingDay,
  nextWorkingDay,
  parseDay,
  prevWorkingDay,
  workingDaysBetween,
  workingDaysInclusive,
} from "@/lib/scheduler";
import { rng } from "../../helpers/sched";

// 2027-03-07 is a Sunday: the first day of an ordinary Sunday-to-Thursday working week.
const SUN = "2027-03-07";
const MON = "2027-03-08";
const THU = "2027-03-11";
const FRI = "2027-03-12";
const SAT = "2027-03-13";
const NEXT_SUN = "2027-03-14";

const sunThu = createCalendar();

describe("day parsing and formatting", () => {
  it("round-trips every day over several years (no drift, leap years included)", () => {
    const start = parseDay("2024-01-01");
    for (let n = start; n < start + 365 * 6; n++) expect(parseDay(formatDay(n))).toBe(n);
  });
  it("accepts real dates, including 29 February in a leap year", () => {
    expect(isValidDay("2028-02-29")).toBe(true);
    expect(isValidDay("2027-12-31")).toBe(true);
  });
  it("rejects anything that is not a real calendar date", () => {
    for (const bad of [
      "2027-02-29",
      "2027-02-30",
      "2027-13-01",
      "2027-00-10",
      "27-1-1",
      "2027/03/07",
      "",
      "tomorrow",
      "2027-03-07T00:00:00Z",
    ])
      expect(isValidDay(bad), bad).toBe(false);
    expect(() => parseDay("2027-02-30")).toThrow(CalendarError);
  });
  it("knows the weekday of a date", () => {
    expect(dayOfWeek(SUN)).toBe(0);
    expect(dayOfWeek(THU)).toBe(4);
    expect(dayOfWeek(FRI)).toBe(5);
    expect(dayOfWeek(SAT)).toBe(6);
    expect(dayOfWeek("1970-01-01")).toBe(4);
  });
  it("adds and counts calendar days across months and years", () => {
    expect(addCalendarDays("2027-12-31", 1)).toBe("2028-01-01");
    expect(addCalendarDays("2028-03-01", -1)).toBe("2028-02-29");
    expect(calendarDaysBetween(SUN, NEXT_SUN)).toBe(7);
    expect(calendarDaysBetween(NEXT_SUN, SUN)).toBe(-7);
  });
  it("formatDay rejects fractions", () => {
    expect(() => formatDay(1.5)).toThrow(CalendarError);
  });
});

describe("working days (default: Friday and Saturday are the weekend)", () => {
  it("the default weekend is Friday and Saturday", () => {
    expect([...DEFAULT_WEEKEND]).toEqual([5, 6]);
  });
  it("Sunday to Thursday are working days, Friday and Saturday are not", () => {
    expect([SUN, MON, "2027-03-09", "2027-03-10", THU].map((d) => isWorkingDay(sunThu, d))).toEqual(
      [true, true, true, true, true]
    );
    expect(isWorkingDay(sunThu, FRI)).toBe(false);
    expect(isWorkingDay(sunThu, SAT)).toBe(false);
  });
  it("the weekend is configurable (Saturday and Sunday)", () => {
    const monFri = createCalendar({ weekendDays: [0, 6] });
    expect(isWorkingDay(monFri, FRI)).toBe(true);
    expect(isWorkingDay(monFri, SAT)).toBe(false);
    expect(isWorkingDay(monFri, SUN)).toBe(false);
  });
  it("holidays and blackout dates are not working days, on any weekday", () => {
    const cal = createCalendar({ holidays: [MON, "2027-03-09"] });
    expect(isWorkingDay(cal, MON)).toBe(false);
    expect(isWorkingDay(cal, "2027-03-09")).toBe(false);
    expect(isWorkingDay(cal, "2027-03-10")).toBe(true);
  });
  it("a holiday that falls on a weekend changes nothing, and duplicates are harmless", () => {
    const cal = createCalendar({ holidays: [FRI, FRI, SAT] });
    expect(nextWorkingDay(cal, FRI)).toBe(NEXT_SUN);
  });
  it("can be a six-day week or a week with no weekend at all", () => {
    expect(isWorkingDay(createCalendar({ weekendDays: [5] }), SAT)).toBe(true);
    expect(isWorkingDay(createCalendar({ weekendDays: [] }), FRI)).toBe(true);
  });
  it("rejects calendars that cannot work: no working weekday, bad weekdays, bad holidays", () => {
    expect(() => createCalendar({ weekendDays: [0, 1, 2, 3, 4, 5, 6] })).toThrow(
      /at least one working day/
    );
    expect(() => createCalendar({ weekendDays: [7] })).toThrow(CalendarError);
    expect(() => createCalendar({ weekendDays: [-1] })).toThrow(CalendarError);
    expect(() => createCalendar({ weekendDays: [1.5] })).toThrow(CalendarError);
    expect(() => createCalendar({ holidays: ["2027-02-30"] })).toThrow(CalendarError);
  });
});

describe("nextWorkingDay and prevWorkingDay", () => {
  it("return the day itself when it works", () => {
    expect(nextWorkingDay(sunThu, SUN)).toBe(SUN);
    expect(prevWorkingDay(sunThu, THU)).toBe(THU);
  });
  it("skip the weekend", () => {
    expect(nextWorkingDay(sunThu, FRI)).toBe(NEXT_SUN);
    expect(nextWorkingDay(sunThu, SAT)).toBe(NEXT_SUN);
    expect(prevWorkingDay(sunThu, SAT)).toBe(THU);
    expect(prevWorkingDay(sunThu, FRI)).toBe(THU);
  });
  it("skip holidays and run on across month and year ends", () => {
    const cal = createCalendar({ holidays: ["2027-12-30", "2027-12-31"] });
    // 2027-12-30 is a Thursday, 31 a Friday; the next working day is Sunday 2 January 2028? 2028-01-01 is a Saturday.
    expect(nextWorkingDay(cal, "2027-12-30")).toBe("2028-01-02");
  });
  it("give up with a clear error when no working day exists for ten thousand days", () => {
    const wednesdays: string[] = [];
    let d = "2027-03-10"; // a Wednesday
    for (let i = 0; i < 1600; i++, d = addCalendarDays(d, 7)) wednesdays.push(d);
    const cal = createCalendar({ weekendDays: [0, 1, 2, 4, 5, 6], holidays: wednesdays });
    expect(() => nextWorkingDay(cal, "2027-03-10")).toThrow(/No working day/);
  });
});

describe("addWorkingDays", () => {
  it("zero returns the day unchanged, even when it is not a working day", () => {
    expect(addWorkingDays(sunThu, FRI, 0)).toBe(FRI);
  });
  it("counts only working days: Thursday + 1 is the following Sunday, + 2 is Monday", () => {
    expect(addWorkingDays(sunThu, THU, 1)).toBe(NEXT_SUN);
    expect(addWorkingDays(sunThu, THU, 2)).toBe("2027-03-15");
    expect(addWorkingDays(sunThu, SUN, 5)).toBe(NEXT_SUN);
  });
  it("moves backwards too", () => {
    expect(addWorkingDays(sunThu, NEXT_SUN, -1)).toBe(THU);
    expect(addWorkingDays(sunThu, SUN, -1)).toBe("2027-03-04");
  });
  it("starting on a weekend day counts from the next working day", () => {
    expect(addWorkingDays(sunThu, FRI, 1)).toBe(NEXT_SUN);
    expect(addWorkingDays(sunThu, SAT, 1)).toBe(NEXT_SUN);
  });
  it("skips holidays", () => {
    const cal = createCalendar({ holidays: [NEXT_SUN] });
    expect(addWorkingDays(cal, THU, 1)).toBe("2027-03-15");
  });
  it("long moves land on a working day and cross years", () => {
    const end = addWorkingDays(sunThu, SUN, 260);
    expect(isWorkingDay(sunThu, end)).toBe(true);
    expect(end > "2028-01-01").toBe(true);
  });
  it("rejects fractions", () => {
    expect(() => addWorkingDays(sunThu, SUN, 1.5)).toThrow(CalendarError);
  });
});

describe("workingDaysBetween and workingDaysInclusive", () => {
  it("counts [from, to): a full Sunday-to-Thursday week is 5", () => {
    expect(workingDaysBetween(sunThu, SUN, NEXT_SUN)).toBe(5);
    expect(workingDaysBetween(sunThu, SUN, FRI)).toBe(5);
    expect(workingDaysBetween(sunThu, SUN, THU)).toBe(4);
  });
  it("is zero for the same day and negative when reversed", () => {
    expect(workingDaysBetween(sunThu, SUN, SUN)).toBe(0);
    expect(workingDaysBetween(sunThu, NEXT_SUN, SUN)).toBe(-5);
  });
  it("leaves out holidays", () => {
    const cal = createCalendar({ holidays: [MON, "2027-03-09"] });
    expect(workingDaysBetween(cal, SUN, NEXT_SUN)).toBe(3);
  });
  it("is the inverse of addWorkingDays, for random starts, lengths, weekends and holidays", () => {
    const r = rng(7);
    for (let i = 0; i < 300; i++) {
      const weekend = [0, 1, 2, 3, 4, 5, 6].filter(() => r.chance(0.3)).slice(0, 5);
      const holidays = Array.from({ length: r.int(0, 20) }, () =>
        addCalendarDays("2027-01-01", r.int(0, 200))
      );
      const cal = createCalendar({ weekendDays: weekend, holidays });
      const from = nextWorkingDay(cal, addCalendarDays("2027-01-01", r.int(0, 150)));
      const n = r.int(1, 120);
      const to = addWorkingDays(cal, from, n);
      expect(isWorkingDay(cal, to)).toBe(true);
      expect(workingDaysBetween(cal, from, to)).toBe(n);
      expect(addWorkingDays(cal, to, -n)).toBe(from);
    }
  });
  it("inclusive counts both ends and is 0 when the end is before the start", () => {
    expect(workingDaysInclusive(sunThu, SUN, THU)).toBe(5);
    expect(workingDaysInclusive(sunThu, SUN, SUN)).toBe(1);
    expect(workingDaysInclusive(sunThu, FRI, SAT)).toBe(0);
    expect(workingDaysInclusive(sunThu, THU, SUN)).toBe(0);
  });
});

describe("WorkAxis (numbered working days)", () => {
  it("starts on the first working day on or after the requested start", () => {
    expect(new WorkAxis(sunThu, FRI).first).toBe(NEXT_SUN);
    expect(new WorkAxis(sunThu, SUN).first).toBe(SUN);
  });
  it("numbers working days in order and never yields a non-working day", () => {
    const cal = createCalendar({ holidays: [MON, "2027-04-01"] });
    const axis = new WorkAxis(cal, SUN);
    let prev = "";
    for (let i = 0; i < 400; i++) {
      const d = axis.dayAt(i);
      expect(isWorkingDay(cal, d)).toBe(true);
      expect(d > prev).toBe(true);
      prev = d;
    }
    expect(axis.dayAt(0)).toBe(SUN);
    expect(axis.dayAt(1)).toBe("2027-03-09"); // Monday is a holiday
  });
  it("can be asked out of order", () => {
    const axis = new WorkAxis(sunThu, SUN);
    expect(axis.dayAt(10)).toBe("2027-03-21");
    expect(axis.dayAt(9)).toBe("2027-03-18");
    expect(axis.dayAt(0)).toBe(SUN);
  });
  it("countThrough is the index just after a day, agreeing with workingDaysInclusive", () => {
    const axis = new WorkAxis(sunThu, SUN);
    expect(axis.countThrough(THU)).toBe(5);
    expect(axis.countThrough(FRI)).toBe(5);
    expect(axis.countThrough("2027-03-06")).toBe(0);
    expect(axis.dayAt(axis.countThrough(THU) - 1)).toBe(THU);
  });
  it("rejects negative or fractional indices", () => {
    const axis = new WorkAxis(sunThu, SUN);
    expect(() => axis.dayAt(-1)).toThrow(CalendarError);
    expect(() => axis.dayAt(0.5)).toThrow(CalendarError);
  });
});
