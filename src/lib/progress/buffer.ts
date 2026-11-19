import {
  addCalendarDays,
  contingencySetAside,
  nextWorkingDay,
  type Day,
  type WorkCalendar,
} from "@/lib/scheduler";
import { ENGLISH, comma, countOf, semicolon, type L } from "@/lib/exports/lang";

/**
 * The project's contingency, as something a reader can see. Pure.
 *
 * The scheduler sets aside a percentage of the critical path. Part of it sits in front of the approval gates (those gates
 * simply happen later), and what the gates' float absorbs is carried at the END of the project: the projected finish is that
 * many working days after the last activity. Without a line for it, an export that ends at the last activity and one that
 * quotes the projected finish disagree by exactly those days. \`BufferView\` is that line, shown in every export.
 *
 * A project with a fixed date that is planned with "contingency before Go-Live Approval" (every project made since that
 * rule) holds the WHOLE of it in front of that one gate: `heldBefore` names it, and the sentence says so.
 *
 * Once a baseline has set the contingency aside, the line also says how much of it is LEFT (`leftDays`): the working days
 * of it that the time that remains still covers. A delay first uses the float in front of the contingency, then the
 * contingency itself; "left" is what a further delay can still use before the date that cannot move is missed. It is the
 * same number as the dashboard's "short by K" read the other way (set aside = left + short, while the work is in time).
 */
export interface BufferView {
  /** The buffer as a percentage of the critical path, or (fixed-date event) of the preparation path. */
  pct: number;
  /** What the percentage is of: the whole critical path, or the preparation path up to Go-Live Approval. */
  of: "critical path" | "preparation path";
  /** Working days of contingency in total: after a baseline, what the baseline set aside. */
  totalDays: number;
  /**
   * After a baseline: how many of those working days are left (0 to `totalDays`). Null before a baseline: nothing has
   * been set aside yet, the line only says what the plan asks for.
   */
  leftDays: number | null;
  /** Contingency placed in front of approval gates (those gates are later by this much). */
  beforeGates: { name: string; days: number }[];
  /**
   * The gate the whole contingency is held in front of (Go-Live Approval), when the project is planned with that rule and
   * the contingency really is all there; null otherwise (shared out over the gates, or part of it at the end).
   */
  heldBefore: string | null;
  /** Working days carried at the very end of the project. */
  tailDays: number;
  /**
   * True when the days at the end are PART of the days in front of the gates, not more contingency: shared out over the
   * gates, the lead-ins are the whole of it, and those that did not lengthen the schedule where they are (a gate with
   * float, an event that leaves no room) are carried at the end as well. `totalDays` then counts them once.
   */
  tailWithinGates: boolean;
  /**
   * A reserve in front of Go-Live Approval that the event does not leave room for in full: the working days of it that
   * are NOT held in front of the gate. 0 when all of it is held, and for contingency shared out over the gates.
   */
  noRoomDays: number;
  /** The days the end-of-project buffer occupies; null when there is none. */
  tailStart: Day | null;
  tailFinish: Day | null;
  /** The finish of the last activity: where the schedule ends before the end-of-project buffer. */
  lastActivityFinish: Day | null;
  /** The finish including all contingency: the date every export reports as the finish. */
  projectedFinish: Day | null;
}

export function bufferView(input: {
  pct: number;
  /** A fixed-date event: the percentage is of the preparation path. */
  preparationBasis?: boolean;
  bufferBefore: Readonly<Record<string, number>>;
  tailBuffer: number;
  /**
   * The contingency those two stand for, when it is known (`PlanSchedule.contingencyDays`, or what a baseline recorded).
   * Left out or null: worked out from them (`contingencySetAside`), which is exact for contingency shared out over gates.
   */
  contingencyDays?: number | null;
  /** The gate the project holds its whole contingency in front of, when it is planned with that rule; else null. */
  heldBeforeId?: string | null;
  /**
   * After a baseline: the working days the work that remains could slip before the date it has to meet is missed
   * (`contingencySpare`). Left out or null before a baseline.
   */
  spareDays?: number | null;
  gateName: (id: string) => string;
  lastActivityFinish: Day | null;
  projectedFinish: Day | null;
  calendar: WorkCalendar;
}): BufferView | null {
  const beforeGates = Object.entries(input.bufferBefore)
    .filter(([, days]) => days > 0)
    .map(([id, days]) => ({ name: input.gateName(id), days }));
  const tail = input.tailBuffer;
  const held = input.heldBeforeId ?? null;
  // The contingency the plan asked for. NOT simply "in front of the gates plus at the end": shared out over the gates, the
  // days at the end are some of those same days (`contingencySetAside`), and counting both made a plan of 5 days of
  // contingency read "7", and "7 set aside, 5 left" on a project that had not started.
  const totalDays = input.contingencyDays ?? contingencySetAside(input, held);
  if (totalDays === 0) return null;
  const before = beforeGates.reduce((n, g) => n + g.days, 0);
  const hasTail = tail > 0 && !!input.lastActivityFinish && !!input.projectedFinish;
  // A reserve: the project is planned with that rule AND these numbers have nothing in front of any other gate (a baseline
  // frozen under the older rule has, whatever the project's setting says now).
  const reserve =
    held !== null &&
    Object.entries(input.bufferBefore).every(([id, days]) => days <= 0 || id === held);
  const noRoomDays = reserve ? Math.max(0, totalDays - before) : 0;
  // Said only when it is true of THESE numbers.
  const allHeld = reserve && before > 0 && noRoomDays === 0 && tail === 0;
  return {
    pct: input.pct,
    of: input.preparationBasis ? "preparation path" : "critical path",
    totalDays,
    leftDays:
      input.spareDays === undefined || input.spareDays === null
        ? null
        : Math.min(totalDays, Math.max(0, input.spareDays)),
    beforeGates,
    heldBefore: allHeld ? beforeGates[0].name : null,
    tailDays: tail,
    tailWithinGates: !reserve && tail > 0 && before > 0,
    noRoomDays,
    tailStart: hasTail
      ? nextWorkingDay(input.calendar, addCalendarDays(input.lastActivityFinish!, 1))
      : null,
    tailFinish: hasTail ? input.projectedFinish : null,
    lastActivityFinish: input.lastActivityFinish,
    projectedFinish: input.projectedFinish,
  };
}

/**
 * After a baseline, the working days the work that remains could slip before the date it has to meet is missed: what the
 * contingency is measured against (`BufferView.leftDays` is this, capped at what was set aside).
 *
 * The contingency of a project with a fixed date belongs to its PREPARATION. Once the event has begun there is no
 * preparation left to protect (the engine no longer counts one: `preparation` is null), so nothing of it is left, whatever
 * float the closing work has.
 */
export function contingencySpare(input: {
  feasibility: { spareDays: number; preparation: unknown | null };
  /** A fixed date, in a plan that has event days: the contingency is the preparation's. */
  preparationOnly: boolean;
}): number {
  if (input.preparationOnly && !input.feasibility.preparation) return 0;
  return Math.max(0, input.feasibility.spareDays);
}

/**
 * After a baseline: "6 working days of contingency set aside, 4 left". The same words on the dashboard and in every
 * export. Null before a baseline.
 */
export function bufferLeftText(b: BufferView | null, L: L = ENGLISH): string | null {
  if (!b || b.leftDays === null) return null;
  const total = countOf(L, b.totalDays, "working day");
  return b.leftDays === 0
    ? L("{total} of contingency set aside, none left", { total })
    : L("{total} of contingency set aside, {left} left", { total, left: b.leftDays });
}

/** One plain sentence about the buffer, the same on the dashboard and in every export. */
export function bufferText(b: BufferView | null, L: L = ENGLISH): string {
  if (!b) return L("No contingency buffer.");
  const days = (n: number) => countOf(L, n, "working day");
  // After a baseline the line leads with what was set aside and what is left; where it was put follows.
  const lead = bufferLeftText(b, L);
  if (b.heldBefore)
    return lead
      ? L("{lead}. Set aside as {pct}% of the {of}, all of it before {name}.", {
          lead,
          pct: b.pct,
          of: L(b.of),
          name: b.heldBefore,
        })
      : L("{total} of contingency ({pct}% of the {of}), all of it before {name}.", {
          total: days(b.totalDays),
          pct: b.pct,
          of: L(b.of),
          name: b.heldBefore,
        });
  const parts: string[] = [];
  const before = b.beforeGates.reduce((n, g) => n + g.days, 0);
  if (before > 0)
    parts.push(
      L("{n} before approval gates ({list})", {
        n: days(before),
        list: b.beforeGates
          .map((g) => L("{days} before {name}", { days: g.days, name: g.name }))
          .join(comma(L)),
      })
    );
  if (b.noRoomDays > 0) {
    // A reserve the fixed date does not leave room for in full. What the finish allows for at the end is part of that
    // remainder (it can be less than all of it), never more contingency.
    const n = days(b.noRoomDays);
    if (b.tailDays > 0 && b.tailStart && b.tailFinish)
      parts.push(
        L(
          "{n} that the fixed date leaves no room for, with {tail} carried at the end of the project, {start} to {finish}",
          { n, tail: days(b.tailDays), start: b.tailStart, finish: b.tailFinish }
        )
      );
    else if (b.tailDays > 0)
      parts.push(
        L(
          "{n} that the fixed date leaves no room for, with {tail} carried at the end of the project",
          { n, tail: days(b.tailDays) }
        )
      );
    else parts.push(L("{n} that the fixed date leaves no room for", { n }));
  } else if (b.tailDays > 0 && b.tailWithinGates)
    // Some of the days just listed, not more of them: said so, or a reader adds the two up.
    parts.push(
      b.tailStart && b.tailFinish
        ? L(
            "with {n} carried at the end of the project as well, {start} to {finish}, where a lead-in did not lengthen the schedule",
            { n: days(b.tailDays), start: b.tailStart, finish: b.tailFinish }
          )
        : L(
            "with {n} carried at the end of the project as well, where a lead-in did not lengthen the schedule",
            { n: days(b.tailDays) }
          )
    );
  else if (b.tailDays > 0)
    parts.push(
      b.tailStart && b.tailFinish
        ? L("{n} at the end of the project, {start} to {finish}", {
            n: days(b.tailDays),
            start: b.tailStart,
            finish: b.tailFinish,
          })
        : L("{n} at the end of the project", { n: days(b.tailDays) })
    );
  if (lead)
    return L("{lead}. Set aside as {pct}% of the {of}: {parts}.", {
      lead,
      pct: b.pct,
      of: L(b.of),
      parts: parts.join(semicolon(L)),
    });
  return L("{total} of contingency ({pct}% of the {of}): {parts}.", {
    total: days(b.totalDays),
    pct: b.pct,
    of: L(b.of),
    parts: parts.join(semicolon(L)),
  });
}
