import { addCalendarDays, nextWorkingDay, type Day, type WorkCalendar } from "@/lib/scheduler";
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
 */
export interface BufferView {
  /** The buffer as a percentage of the critical path, or (fixed-date event) of the preparation path. */
  pct: number;
  /** What the percentage is of: the whole critical path, or the preparation path up to Go-Live Approval. */
  of: "critical path" | "preparation path";
  /** Working days of contingency in total. */
  totalDays: number;
  /** Contingency placed in front of approval gates (those gates are later by this much). */
  beforeGates: { name: string; days: number }[];
  /**
   * The gate the whole contingency is held in front of (Go-Live Approval), when the project is planned with that rule and
   * the contingency really is all there; null otherwise (shared out over the gates, or part of it at the end).
   */
  heldBefore: string | null;
  /** Working days carried at the very end of the project. */
  tailDays: number;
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
  /** The gate the project holds its whole contingency in front of, when it is planned with that rule; else null. */
  heldBeforeId?: string | null;
  gateName: (id: string) => string;
  lastActivityFinish: Day | null;
  projectedFinish: Day | null;
  calendar: WorkCalendar;
}): BufferView | null {
  const beforeGates = Object.entries(input.bufferBefore)
    .filter(([, days]) => days > 0)
    .map(([id, days]) => ({ name: input.gateName(id), days }));
  const tail = input.tailBuffer;
  const totalDays = beforeGates.reduce((n, g) => n + g.days, 0) + tail;
  if (totalDays === 0) return null;
  const hasTail = tail > 0 && !!input.lastActivityFinish && !!input.projectedFinish;
  // Said only when it is true of THESE numbers: a baseline frozen under the older rule has its contingency in front of
  // other gates, whatever the project's setting says now.
  const held = input.heldBeforeId ?? null;
  const allHeld =
    held !== null && tail === 0 && beforeGates.length === 1 && (input.bufferBefore[held] ?? 0) > 0;
  return {
    pct: input.pct,
    of: input.preparationBasis ? "preparation path" : "critical path",
    totalDays,
    beforeGates,
    heldBefore: allHeld ? beforeGates[0].name : null,
    tailDays: tail,
    tailStart: hasTail
      ? nextWorkingDay(input.calendar, addCalendarDays(input.lastActivityFinish!, 1))
      : null,
    tailFinish: hasTail ? input.projectedFinish : null,
    lastActivityFinish: input.lastActivityFinish,
    projectedFinish: input.projectedFinish,
  };
}

/** One plain sentence about the buffer, the same in every export. */
export function bufferText(b: BufferView | null, L: L = ENGLISH): string {
  if (!b) return L("No contingency buffer.");
  const days = (n: number) => countOf(L, n, "working day");
  if (b.heldBefore)
    return L("{total} of contingency ({pct}% of the {of}), all of it before {name}.", {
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
  if (b.tailDays > 0)
    parts.push(
      b.tailStart && b.tailFinish
        ? L("{n} at the end of the project, {start} to {finish}", {
            n: days(b.tailDays),
            start: b.tailStart,
            finish: b.tailFinish,
          })
        : L("{n} at the end of the project", { n: days(b.tailDays) })
    );
  return L("{total} of contingency ({pct}% of the {of}): {parts}.", {
    total: days(b.totalDays),
    pct: b.pct,
    of: L(b.of),
    parts: parts.join(semicolon(L)),
  });
}
