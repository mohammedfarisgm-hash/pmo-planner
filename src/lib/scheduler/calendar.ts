/**
 * Working-day calendar. Pure, no I/O, no AI.
 *
 * A "day" is a calendar date string `YYYY-MM-DD`. Dates are never converted through
 * local time: every operation works on whole days counted from the Unix epoch in UTC,
 * so a server in any time zone, and a daylight-saving change, cannot move a date.
 *
 * A day is a WORKING day unless its weekday is a weekend day (default Friday and
 * Saturday: a Sunday to Thursday week) or the date is a holiday or blackout.
 */

export type Day = string;

/** 0 = Sunday ... 6 = Saturday, as in JavaScript's `getUTCDay`. */
export const DEFAULT_WEEKEND: readonly number[] = [5, 6];

/** Never search further than this many days for a working day (about 27 years). */
const MAX_SCAN_DAYS = 10_000;

export class CalendarError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CalendarError";
  }
}

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MS_PER_DAY = 86_400_000;

/** Days since 1970-01-01 (UTC) for a `YYYY-MM-DD` string. Throws on anything that is not a real date. */
export function parseDay(day: Day): number {
  if (typeof day !== "string" || !DAY_PATTERN.test(day))
    throw new CalendarError(`"${String(day)}" is not a date in YYYY-MM-DD form`);
  const ms = Date.parse(`${day}T00:00:00.000Z`);
  const n = ms / MS_PER_DAY;
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== day)
    throw new CalendarError(`"${day}" is not a real calendar date`);
  return n;
}

/** The inverse of `parseDay`. */
export function formatDay(n: number): Day {
  if (!Number.isInteger(n)) throw new CalendarError(`Day number ${n} is not a whole number`);
  return new Date(n * MS_PER_DAY).toISOString().slice(0, 10);
}

export const isValidDay = (day: unknown): day is Day => {
  try {
    parseDay(day as Day);
    return true;
  } catch {
    return false;
  }
};

/** Weekday of a day: 0 = Sunday ... 6 = Saturday. */
export function dayOfWeek(day: Day): number {
  return new Date(parseDay(day) * MS_PER_DAY).getUTCDay();
}

/** Adds (or subtracts) calendar days, ignoring the calendar. */
export function addCalendarDays(day: Day, n: number): Day {
  return formatDay(parseDay(day) + n);
}

/** Whole calendar days from `a` to `b` (negative when `b` is earlier). */
export function calendarDaysBetween(a: Day, b: Day): number {
  return parseDay(b) - parseDay(a);
}

export interface CalendarSpec {
  /** Weekdays that are never worked, 0 = Sunday. Default Friday and Saturday. */
  weekendDays?: readonly number[];
  /** Public holidays and blackout dates, `YYYY-MM-DD`. */
  holidays?: readonly Day[];
}

export interface WorkCalendar {
  readonly weekend: ReadonlySet<number>;
  /** Holidays and blackouts as day numbers. */
  readonly nonWorking: ReadonlySet<number>;
}

/** Validates and builds a calendar. A calendar with no working weekday at all is rejected. */
export function createCalendar(spec: CalendarSpec = {}): WorkCalendar {
  const weekendDays = spec.weekendDays ?? DEFAULT_WEEKEND;
  for (const d of weekendDays)
    if (!Number.isInteger(d) || d < 0 || d > 6)
      throw new CalendarError(
        `Weekend day ${String(d)} must be a whole number from 0 (Sunday) to 6 (Saturday)`
      );
  const weekend = new Set(weekendDays);
  if (weekend.size >= 7)
    throw new CalendarError("A calendar needs at least one working day in the week");
  const nonWorking = new Set<number>();
  for (const h of spec.holidays ?? []) nonWorking.add(parseDay(h));
  return { weekend, nonWorking };
}

function isWorkingNumber(cal: WorkCalendar, n: number): boolean {
  const weekday = new Date(n * MS_PER_DAY).getUTCDay();
  return !cal.weekend.has(weekday) && !cal.nonWorking.has(n);
}

export function isWorkingDay(cal: WorkCalendar, day: Day): boolean {
  return isWorkingNumber(cal, parseDay(day));
}

function scanNumber(cal: WorkCalendar, from: number, step: 1 | -1): number {
  let n = from;
  for (let i = 0; i < MAX_SCAN_DAYS; i++, n += step) if (isWorkingNumber(cal, n)) return n;
  throw new CalendarError(
    `No working day within ${MAX_SCAN_DAYS} days of ${formatDay(from)}: check the weekend days and holidays`
  );
}

/** `day` itself if it is a working day, otherwise the next one. */
export function nextWorkingDay(cal: WorkCalendar, day: Day): Day {
  return formatDay(scanNumber(cal, parseDay(day), 1));
}

/** `day` itself if it is a working day, otherwise the previous one. */
export function prevWorkingDay(cal: WorkCalendar, day: Day): Day {
  return formatDay(scanNumber(cal, parseDay(day), -1));
}

/**
 * The working day closest to `day`: `day` itself if it works, otherwise whichever working day is
 * fewer calendar days away. A tie goes to the LATER day, so a drop between two non-working days
 * never makes work start earlier than the user pointed.
 */
export function nearestWorkingDay(cal: WorkCalendar, day: Day): Day {
  const n = parseDay(day);
  if (isWorkingNumber(cal, n)) return formatDay(n);
  const next = scanNumber(cal, n, 1);
  const prev = scanNumber(cal, n, -1);
  return formatDay(next - n <= n - prev ? next : prev);
}

/**
 * Moves `n` working days from `day` (negative `n` moves back). Only working days are
 * counted; the starting day is not counted. `n = 0` returns `day` unchanged. The result
 * of a non-zero move is always a working day.
 */
export function addWorkingDays(cal: WorkCalendar, day: Day, n: number): Day {
  if (!Number.isInteger(n))
    throw new CalendarError(`Working days to add (${n}) must be a whole number`);
  let cur = parseDay(day);
  if (n === 0) return formatDay(cur);
  const step = n > 0 ? 1 : -1;
  for (let left = Math.abs(n); left > 0; left--) cur = scanNumber(cal, cur + step, step);
  return formatDay(cur);
}

/**
 * Number of working days in the half-open range [from, to), counting from `from` up to
 * but not including `to`. Negative when `to` is before `from`. For a working day `from`,
 * `addWorkingDays(from, n)` is the working day `d` with `workingDaysBetween(from, d) === n`.
 */
export function workingDaysBetween(cal: WorkCalendar, from: Day, to: Day): number {
  const a = parseDay(from);
  const b = parseDay(to);
  if (a === b) return 0;
  const [lo, hi, sign] = a < b ? [a, b, 1] : [b, a, -1];
  let count = 0;
  for (let n = lo; n < hi; n++) if (isWorkingNumber(cal, n)) count++;
  return sign * count;
}

/** Working days in the closed range [from, to] (both ends included). 0 when `to` is before `from`. */
export function workingDaysInclusive(cal: WorkCalendar, from: Day, to: Day): number {
  if (parseDay(to) < parseDay(from)) return 0;
  return workingDaysBetween(cal, from, addCalendarDays(to, 1));
}

/**
 * Working days of a project, numbered from 0: index `i` is the (i+1)-th working day on or
 * after the start. The scheduler works entirely in these indices (whole working days), and
 * only turns an index back into a date at the very end, through this axis. Growing lazily
 * keeps long plans cheap and makes every result a working day by construction.
 */
export class WorkAxis {
  readonly first: Day;
  private readonly cal: WorkCalendar;
  private readonly days: number[] = [];
  private cursor: number;

  constructor(cal: WorkCalendar, startDay: Day) {
    this.cal = cal;
    this.cursor = scanNumber(cal, parseDay(startDay), 1);
    this.first = formatDay(this.cursor);
  }

  /** The working day with index `i` (0 is the first working day on or after the start). */
  dayAt(i: number): Day {
    if (!Number.isInteger(i) || i < 0)
      throw new CalendarError(`Working-day index ${i} is out of range`);
    while (this.days.length <= i) {
      this.cursor = scanNumber(this.cal, this.cursor, 1);
      this.days.push(this.cursor);
      this.cursor += 1;
    }
    return formatDay(this.days[i]);
  }

  /**
   * How many working days lie in [first, day] (both included): the index just AFTER `day`
   * on this axis. 0 when `day` is before the first working day.
   */
  countThrough(day: Day): number {
    return workingDaysInclusive(this.cal, this.first, day);
  }

  /**
   * The boundary at which work "no earlier than `day`" may begin: the index of the first working
   * day on or after `day`. 0 when that is the axis's first day or earlier.
   */
  indexOnOrAfter(day: Day): number {
    const d = nextWorkingDay(this.cal, day);
    return parseDay(d) <= parseDay(this.first) ? 0 : workingDaysBetween(this.cal, this.first, d);
  }
}
