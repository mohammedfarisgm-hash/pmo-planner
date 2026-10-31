import { z } from "zod";
import {
  workingDaysBetween,
  type Day,
  type ScheduleChange,
  type ScheduleConflict,
  type ScheduleResult,
  type WorkCalendar,
} from "@/lib/scheduler";
import type { Blocker } from "@/lib/baseline/readiness";

/**
 * What a change request would do, in plain numbers. Pure: the server computes the two schedules and
 * hands them over; this only compares them. The result is stored on the request and shown to the
 * approver; the server recomputes it at approval and refuses an impact that has moved.
 */

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const span = z.object({ start: day, finish: day });

export const changeImpactSchema = z.object({
  summary: z.array(z.string()),
  droppedLinks: z.array(z.string()),
  /** What approval will fill in by itself (gate approvers, RACI), in plain language. */
  repairs: z.array(z.string()),
  finish: z.object({
    before: day,
    after: day,
    /** Signed working days the forecast finish moves (positive = later). */
    shiftWorkingDays: z.number().int(),
    baseline: day,
    requested: day.nullable(),
    fitsBefore: z.boolean(),
    fitsAfter: z.boolean(),
    shortfallDaysAfter: z.number().int(),
  }),
  /**
   * The fixed event the plan is measured against (null: none). With an event there is no finish target, so the
   * screen shows these dates instead of `finish.requested`. Impacts stored before this field read as null.
   */
  event: z.object({ start: day, finish: day }).nullable().default(null),
  criticalPath: z.object({
    before: z.number().int(),
    after: z.number().int(),
    joined: z.array(z.string()),
    left: z.array(z.string()),
  }),
  activities: z.object({
    before: z.number().int(),
    after: z.number().int(),
    added: z.number().int(),
    removed: z.number().int(),
  }),
  /** Stakeholders and RACI: what the request changes outside the plan. */
  governance: z
    .object({
      stakeholdersAdded: z.number().int(),
      stakeholdersEdited: z.number().int(),
      stakeholdersRemoved: z.number().int(),
      raciChanges: z.number().int(),
      /** Communication-plan rows that lose their linked stakeholder. */
      commRowsUnlinked: z.number().int(),
      sponsorChanged: z.boolean(),
    })
    .default({
      stakeholdersAdded: 0,
      stakeholdersEdited: 0,
      stakeholdersRemoved: 0,
      raciChanges: 0,
      commRowsUnlinked: 0,
      sponsorChanged: false,
    }),
  changes: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      wbsCode: z.string(),
      kinds: z.array(z.string()),
      before: span.nullable(),
      after: span.nullable(),
      startShiftDays: z.number().int().nullable(),
      finishShiftDays: z.number().int().nullable(),
    })
  ),
  conflicts: z.array(
    z.object({ kind: z.string(), severity: z.enum(["error", "warning"]), message: z.string() })
  ),
  /** What would stop approval right now. A missed finish is listed apart: it needs an acknowledgement. */
  blockers: z.array(z.object({ kind: z.string(), message: z.string() })),
  missedFinish: z.string().nullable(),
});
export type ChangeImpact = z.infer<typeof changeImpactSchema>;

export const MAX_IMPACT_CHANGES = 300;

interface Leafish {
  id: string;
  wbsCode: string;
  name: string;
  parentId: string | null;
}

export interface ImpactInput {
  calendar: WorkCalendar;
  summary: string[];
  droppedLinks: string[];
  repairs: string[];
  /** The activities before and after (for names and group detection). */
  beforeActivities: readonly Leafish[];
  afterActivities: readonly Leafish[];
  before: { schedule: ScheduleResult; projectedFinish: Day; fits: boolean };
  after: { schedule: ScheduleResult; projectedFinish: Day; fits: boolean; shortfallDays: number };
  baselineFinish: Day;
  requestedFinish: Day | null;
  /** The fixed event (both dates set), or null. */
  event?: { start: Day; finish: Day } | null;
  changes: readonly ScheduleChange[];
  conflicts: readonly ScheduleConflict[];
  blockers: readonly Blocker[];
  missedFinish: Blocker | null;
  addedCount: number;
  removedCount: number;
  governance: ChangeImpact["governance"];
}

const labelOf = (a: Pick<Leafish, "wbsCode" | "name">) => `${a.wbsCode} ${a.name}`.trim();

function criticalLeaves(schedule: ScheduleResult, acts: readonly Leafish[]) {
  const parents = new Set(acts.map((a) => a.parentId).filter((v): v is string => !!v));
  return new Map(
    acts
      .filter((a) => !parents.has(a.id) && schedule.byId[a.id]?.isCritical)
      .map((a) => [a.id, labelOf(a)] as const)
  );
}

export function buildImpact(i: ImpactInput): ChangeImpact {
  const critBefore = criticalLeaves(i.before.schedule, i.beforeActivities);
  const critAfter = criticalLeaves(i.after.schedule, i.afterActivities);
  const joined = [...critAfter].filter(([id]) => !critBefore.has(id)).map(([, l]) => l);
  const left = [...critBefore].filter(([id]) => !critAfter.has(id)).map(([, l]) => l);
  const oldNames = new Map(i.beforeActivities.map((a) => [a.id, a]));
  const changes = i.changes.slice(0, MAX_IMPACT_CHANGES).map((c) => {
    // The diff names a removed activity by its id; give it the name it had.
    const old = c.kinds.includes("removed") ? oldNames.get(c.id) : undefined;
    return {
      id: c.id,
      name: old?.name ?? c.name,
      wbsCode: old?.wbsCode ?? c.wbsCode,
      kinds: [...c.kinds],
      before: c.before,
      after: c.after,
      startShiftDays: c.startShiftDays,
      finishShiftDays: c.finishShiftDays,
    };
  });
  return {
    summary: [...i.summary],
    droppedLinks: [...i.droppedLinks],
    repairs: [...i.repairs],
    finish: {
      before: i.before.projectedFinish,
      after: i.after.projectedFinish,
      shiftWorkingDays: workingDaysBetween(
        i.calendar,
        i.before.projectedFinish,
        i.after.projectedFinish
      ),
      baseline: i.baselineFinish,
      requested: i.requestedFinish,
      fitsBefore: i.before.fits,
      fitsAfter: i.after.fits,
      shortfallDaysAfter: i.after.shortfallDays,
    },
    event: i.event ?? null,
    criticalPath: { before: critBefore.size, after: critAfter.size, joined, left },
    activities: {
      before: i.beforeActivities.length,
      after: i.afterActivities.length,
      added: i.addedCount,
      removed: i.removedCount,
    },
    governance: i.governance,
    changes,
    conflicts: i.conflicts.map((c) => ({ kind: c.kind, severity: c.severity, message: c.message })),
    blockers: i.blockers.map((b) => ({ kind: b.kind, message: b.message })),
    missedFinish: i.missedFinish?.message ?? null,
  };
}

/**
 * The part of an impact that has to match when a request is approved, as a string to hash. It names an
 * added activity by its code and name (never its id, which is only chosen at approval), so the numbers
 * the approver was shown compare equal to the ones recomputed on the server.
 */
export function impactFingerprint(impact: ChangeImpact): string {
  return JSON.stringify({
    summary: impact.summary,
    repairs: impact.repairs,
    finish: impact.finish,
    criticalPath: impact.criticalPath,
    activities: impact.activities,
    governance: impact.governance,
    changes: impact.changes.map((c) => [
      c.kinds.includes("added") ? `+${c.wbsCode}|${c.name}` : c.id,
      c.kinds,
      c.before,
      c.after,
    ]),
    conflicts: impact.conflicts,
    blockers: impact.blockers,
    missedFinish: impact.missedFinish,
  });
}
