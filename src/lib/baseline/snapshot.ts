import { z } from "zod";
import type { Day } from "@/lib/scheduler";

/**
 * What a baseline stores. A baseline is a frozen picture of the plan at the moment it was approved:
 * dates, links, who does what, the risks, the meeting dates and the contingency. It is written once.
 * A new baseline is a NEW version; no function in the app updates an old one (and the database refuses).
 */

export const SNAPSHOT_FORMAT = 1;

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const snapshotSchema = z.object({
  format: z.literal(SNAPSHOT_FORMAT),
  window: z.object({
    /** The event this baseline was made for (null: none). Older baselines do not have it. */
    event: z.object({ start: z.string(), finish: z.string() }).nullable().optional(),
    start: day,
    requestedFinish: day,
    projectedFinish: day,
    workingDays: z.number().int().min(0),
  }),
  /** Contingency fixed at baseline time: working days before each gate, and at the very end. */
  buffer: z.object({
    pct: z.number(),
    bufferBefore: z.record(z.string(), z.number().int().min(0)),
    tailBuffer: z.number().int().min(0),
    /**
     * The contingency the plan asked for, in working days. It cannot always be read back from the two numbers above (they
     * overlap when it is shared out over the gates, and a reserve records only what the event left room for), so it is
     * written down. Baselines made before 19 Nov 2026 do not have it (`contingencySetAside` works it out for them).
     */
    contingencyDays: z.number().int().min(0).optional(),
  }),
  calendar: z.object({
    weekendDays: z.array(z.number().int().min(0).max(6)),
    holidays: z.array(day),
  }),
  /** Set only when the baseline was approved although the finish date is missed. */
  acknowledgement: z
    .object({
      kind: z.literal("MISSED_FINISH"),
      reason: z.string(),
      shortfallDays: z.number().int(),
      projectedFinish: day,
      requestedFinish: day,
    })
    .nullable(),
  activities: z.array(
    z.object({
      id: z.string(),
      wbsCode: z.string(),
      name: z.string(),
      parentId: z.string().nullable(),
      workstreamId: z.string().nullable(),
      isMilestone: z.boolean(),
      isGate: z.boolean(),
      isCritical: z.boolean(),
      start: day,
      finish: day,
      /** Planned working days (0 for milestones and gates). */
      duration: z.number().int().min(0),
      ownerRole: z.string(),
      assigneeId: z.string().nullable(),
      approverStakeholderId: z.string().nullable(),
      startNoEarlierThan: day.nullable(),
      dependencies: z.array(
        z.object({
          predecessorId: z.string(),
          type: z.enum(["FS", "SS", "FF", "SF"]),
          lagDays: z.number().int(),
        })
      ),
    })
  ),
  workstreams: z.array(z.object({ id: z.string(), name: z.string() })),
  stakeholders: z.array(z.object({ id: z.string(), name: z.string(), roleTitle: z.string() })),
  raci: z.array(
    z.object({
      activityId: z.string(),
      stakeholderId: z.string(),
      role: z.enum([
        "RESPONSIBLE",
        "ACCOUNTABLE",
        "ACCOUNTABLE_RESPONSIBLE",
        "CONSULTED",
        "INFORMED",
      ]),
    })
  ),
  risks: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      likelihood: z.number().int(),
      impact: z.number().int(),
      score: z.number().int(),
      status: z.string(),
    })
  ),
  meetings: z.array(
    z.object({ itemId: z.string(), label: z.string(), frequency: z.string(), dates: z.array(day) })
  ),
});
export type BaselineSnapshot = z.infer<typeof snapshotSchema>;
export type SnapshotActivity = BaselineSnapshot["activities"][number];

/** The version a new baseline gets: always one more than the highest saved. */
export function nextVersion(existing: readonly { version: number }[]): number {
  return existing.reduce((m, b) => Math.max(m, b.version), 0) + 1;
}

/** Baseline dates by activity id, for variance and the baseline bars. */
export function baselineDates(
  snapshot: BaselineSnapshot
): Record<string, { start: Day; finish: Day; duration: number }> {
  const out: Record<string, { start: Day; finish: Day; duration: number }> = {};
  for (const a of snapshot.activities)
    out[a.id] = { start: a.start, finish: a.finish, duration: a.duration };
  return out;
}

/** What changed between two baselines, for the History tab. */
export interface BaselineDelta {
  id: string;
  wbsCode: string;
  name: string;
  /** Working-day-independent: calendar days the finish moved (positive = later). */
  finishShiftCalendarDays: number;
  before: { start: Day; finish: Day } | null;
  after: { start: Day; finish: Day } | null;
}

export function compareBaselines(a: BaselineSnapshot, b: BaselineSnapshot): BaselineDelta[] {
  const before = new Map(a.activities.map((x) => [x.id, x]));
  const out: BaselineDelta[] = [];
  const ms = (d: Day) => Date.parse(`${d}T00:00:00Z`) / 86_400_000;
  for (const x of b.activities) {
    const prev = before.get(x.id);
    before.delete(x.id);
    if (!prev)
      out.push({
        id: x.id,
        wbsCode: x.wbsCode,
        name: x.name,
        finishShiftCalendarDays: 0,
        before: null,
        after: { start: x.start, finish: x.finish },
      });
    else if (prev.start !== x.start || prev.finish !== x.finish)
      out.push({
        id: x.id,
        wbsCode: x.wbsCode,
        name: x.name,
        finishShiftCalendarDays: ms(x.finish) - ms(prev.finish),
        before: { start: prev.start, finish: prev.finish },
        after: { start: x.start, finish: x.finish },
      });
  }
  for (const gone of before.values())
    out.push({
      id: gone.id,
      wbsCode: gone.wbsCode,
      name: gone.name,
      finishShiftCalendarDays: 0,
      before: { start: gone.start, finish: gone.finish },
      after: null,
    });
  return out;
}
