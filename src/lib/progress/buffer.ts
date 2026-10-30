import { addCalendarDays, nextWorkingDay, type Day, type WorkCalendar } from "@/lib/scheduler";

/**
 * The project's contingency, as something a reader can see. Pure.
 *
 * The scheduler sets aside a percentage of the critical path. Part of it sits in front of the approval gates (those gates
 * simply happen later), and what the gates' float absorbs is carried at the END of the project: the projected finish is that
 * many working days after the last activity. Without a line for it, an export that ends at the last activity and one that
 * quotes the projected finish disagree by exactly those days. \`BufferView\` is that line, shown in every export.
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
  return {
    pct: input.pct,
    of: input.preparationBasis ? "preparation path" : "critical path",
    totalDays,
    beforeGates,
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
export function bufferText(b: BufferView | null): string {
  if (!b) return "No contingency buffer.";
  const days = (n: number) => `${n} working day${n === 1 ? "" : "s"}`;
  const parts: string[] = [];
  const before = b.beforeGates.reduce((n, g) => n + g.days, 0);
  if (before > 0)
    parts.push(
      `${days(before)} before approval gates (${b.beforeGates.map((g) => `${g.days} before ${g.name}`).join(", ")})`
    );
  if (b.tailDays > 0)
    parts.push(
      `${days(b.tailDays)} at the end of the project${b.tailStart && b.tailFinish ? `, ${b.tailStart} to ${b.tailFinish}` : ""}`
    );
  return `${days(b.totalDays)} of contingency (${b.pct}% of the ${b.of}): ${parts.join("; ")}.`;
}
