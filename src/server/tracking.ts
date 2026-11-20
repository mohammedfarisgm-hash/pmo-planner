import { GATE_KEYS } from "@/lib/plan/standard";
import { topOpenRisks } from "@/lib/risks/model";
import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { writeAudit } from "@/lib/audit/audit";
import {
  assertProjectPermission,
  canTakeWork,
  ForbiddenError,
  hasProjectPermission,
  type ProjectAccessContext,
} from "@/lib/auth/permissions";
import { todayDay } from "@/lib/clock";
import { loadProjectAccess } from "@/server/projects";
import { loadContext, prepare, type Context, type Prepared } from "@/server/schedule";
import type { Actor } from "@/server/accounts";
import {
  CalendarError,
  ScheduleError,
  RescheduleError,
  computePlanSchedule,
  createCalendar,
  detectConflicts,
  diffSchedules,
  eventDays,
  isValidDay,
  previousDatesOf,
  proposeReschedule,
  type Day,
  type PlanSchedule,
  type PlanScheduleInput,
  type PreviousDates,
  type ProgressFact,
  type RescheduleChange,
  type WorkCalendar,
} from "@/lib/scheduler";
import { snapshotSchema, type BaselineSnapshot } from "@/lib/baseline/snapshot";
import {
  DUE_WINDOW_DAYS,
  dueThisWeek,
  finishVarianceDays,
  overdueActivities,
  rollupPercent,
  upcomingMilestones,
  type TrackedActivity,
} from "@/lib/progress/metrics";
import { healthOf, trackedFromRows } from "@/lib/progress/health";
import { bufferView, contingencySpare } from "@/lib/progress/buffer";
import { normalizeProgress, type ProgressStatus } from "@/lib/progress/rules";
import type {
  BaselineInfo,
  ReplanView,
  RescheduleView,
  TopRisk,
  TrackedRow,
  TrackingView,
} from "@/lib/progress/view-types";

/**
 * Tracking: progress updates, the dashboard, the re-plan diff and drag-to-reschedule.
 *
 * Rules, as everywhere else:
 *  - every id in a payload is untrusted and checked against THIS project (a foreign id is the same
 *    "not found" as a missing one);
 *  - after a baseline the wizard's `loadEditable` blocks plan edits on purpose. Tracking has its own
 *    permission path: progress needs `project:update_progress` (and, without edit rights, the activity
 *    must be assigned to the actor); rescheduling needs `project:edit`;
 *  - nothing here ever writes a baseline field. A baseline is only created in `baseline.ts`;
 *  - a re-plan or a drag is first PROPOSED (nothing saved) and applied only with the hash of the diff
 *    the user was shown; the server recomputes it, so a stale or tampered request is refused;
 *  - "today" comes from the clock helper, never from the client.
 */

export class TrackingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TrackingError";
  }
}

export const toDate = (day: Day) => new Date(`${day}T00:00:00.000Z`);
export const toDay = (d: Date): Day => d.toISOString().slice(0, 10);
const dayOrNull = (d: Date | null) => (d ? toDay(d) : null);

const TRACKING_STATUSES = ["BASELINED", "EXECUTING"];
const isTrackingStatus = (s: string) => TRACKING_STATUSES.includes(s);

const hashOf = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);

// ---------------------------------------------------------------------------------------------
// The shared loader
// ---------------------------------------------------------------------------------------------

type ActRow = Awaited<ReturnType<typeof loadActivities>>[number];

function loadActivities(projectId: string) {
  return prisma.activity.findMany({
    where: { projectId },
    orderBy: [{ order: "asc" }, { createdAt: "asc" }],
    select: {
      id: true,
      parentId: true,
      workstreamId: true,
      wbsCode: true,
      name: true,
      isMilestone: true,
      isGate: true,
      ownerRole: true,
      status: true,
      percentComplete: true,
      plannedStart: true,
      plannedFinish: true,
      baselineStart: true,
      baselineFinish: true,
      actualStart: true,
      actualFinish: true,
      isCritical: true,
      startNoEarlierThan: true,
      assigneeId: true,
      assignee: { select: { name: true } },
      approverStakeholderId: true,
      predecessors: { select: { predecessorId: true } },
    },
  });
}

export interface Core {
  c: Context;
  ctx: ProjectAccessContext;
  prep: Prepared;
  today: Day;
  status: TrackingView["projectStatus"];
  isTracking: boolean;
  acts: ActRow[];
  baselineRows: { version: number; reason: string | null; createdAt: Date; createdById: string }[];
  /** The latest baseline's snapshot. */
  baseline: { version: number; snapshot: BaselineSnapshot } | null;
  /** The input the current schedule was computed from (null when the plan cannot be scheduled). */
  scheduleInput: PlanScheduleInput | null;
  current: PlanSchedule | null;
  currentError: string | null;
  org: { ragAmberPct: number; ragRedPct: number };
  access: {
    canEdit: boolean;
    canBaseline: boolean;
    canUpdateProgress: boolean;
    canReportAll: boolean;
  };
}

export function progressFacts(
  acts: readonly Pick<
    ActRow,
    "id" | "parentId" | "status" | "percentComplete" | "actualStart" | "actualFinish"
  >[]
): Record<string, ProgressFact> {
  const parents = new Set(acts.map((a) => a.parentId).filter((v): v is string => !!v));
  const out: Record<string, ProgressFact> = {};
  for (const a of acts)
    if (!parents.has(a.id))
      out[a.id] = {
        status: a.status,
        percentComplete: a.percentComplete,
        actualStart: dayOrNull(a.actualStart),
        actualFinish: dayOrNull(a.actualFinish),
      };
  return out;
}

export async function loadCore(actor: Actor, projectId: string): Promise<Core> {
  const { project, ctx } = await loadProjectAccess(actor, projectId);
  assertProjectPermission(ctx, "project:view");
  const [c, acts, baselineRows, latest, org] = await Promise.all([
    loadContext(actor, projectId),
    loadActivities(project.id),
    prisma.baseline.findMany({
      where: { projectId: project.id },
      orderBy: { version: "desc" },
      select: { version: true, reason: true, createdAt: true, createdById: true },
    }),
    prisma.baseline.findFirst({
      where: { projectId: project.id },
      orderBy: { version: "desc" },
      select: { version: true, snapshot: true },
    }),
    prisma.organization.findUniqueOrThrow({
      where: { id: actor.organizationId },
      select: { ragAmberPct: true, ragRedPct: true },
    }),
  ]);
  const today = todayDay();
  const status = project.status as Core["status"];
  const isTracking = isTrackingStatus(status);
  const baseline = latest
    ? { version: latest.version, snapshot: snapshotSchema.parse(latest.snapshot) }
    : null;
  const prep = prepare(c);

  let scheduleInput: PlanScheduleInput | null = null;
  let current: PlanSchedule | null = null;
  let currentError: string | null = null;
  if (prep.ok) {
    scheduleInput = {
      ...prep.input,
      frozenBuffer:
        isTracking && baseline
          ? {
              bufferBefore: baseline.snapshot.buffer.bufferBefore,
              tailBuffer: baseline.snapshot.buffer.tailBuffer,
              contingencyDays: baseline.snapshot.buffer.contingencyDays ?? null,
            }
          : null,
      progress: isTracking ? progressFacts(acts) : undefined,
      today: isTracking ? today : undefined,
    };
    try {
      current = computePlanSchedule(scheduleInput);
    } catch (e) {
      if (e instanceof ScheduleError || e instanceof CalendarError) {
        currentError = e.message;
        scheduleInput = null;
      } else throw e;
    }
  } else currentError = prep.reason;

  const canEdit = hasProjectPermission(ctx, "project:edit") && status !== "CLOSED";
  return {
    c,
    ctx,
    prep,
    today,
    status,
    isTracking,
    acts,
    baselineRows,
    baseline,
    scheduleInput,
    current,
    currentError,
    org,
    access: {
      canEdit,
      canBaseline: hasProjectPermission(ctx, "project:baseline") && status !== "CLOSED",
      canUpdateProgress: hasProjectPermission(ctx, "project:update_progress") && isTracking,
      canReportAll: hasProjectPermission(ctx, "project:edit") && isTracking,
    },
  };
}

import { writePlanned } from "@/server/schedule-write";
export { writePlanned };

/** The accepted plan's dates, as the diff's "before". */
export function storedDates(acts: readonly ActRow[]): Record<string, PreviousDates> {
  const out: Record<string, PreviousDates> = {};
  for (const a of acts)
    if (a.plannedStart && a.plannedFinish)
      out[a.id] = {
        start: toDay(a.plannedStart),
        finish: toDay(a.plannedFinish),
        isCritical: a.isCritical,
      };
  return out;
}

// ---------------------------------------------------------------------------------------------
// The tracking view (dashboard, Gantt, progress)
// ---------------------------------------------------------------------------------------------

export function replanOf(core: Core): ReplanView | null {
  if (!core.isTracking || !core.current || !core.scheduleInput) return null;
  const previous = storedDates(core.acts);
  if (Object.keys(previous).length === 0) return null;
  const { schedule, adjusted, feasibility } = core.current;
  const calendar = core.scheduleInput.calendar;
  const changes = diffSchedules({ previous, next: schedule, activities: adjusted, calendar });
  const conflicts = detectConflicts({
    next: schedule,
    activities: adjusted,
    feasibility,
    calendar,
    previous,
  });
  return {
    changes,
    conflicts,
    feasibility,
    hash: hashOf({
      changes: changes.map((x) => [x.id, x.before, x.after, x.kinds]),
      conflicts: conflicts.map((x) => [x.kind, x.message]),
    }),
  };
}

function kindOf(a: ActRow, hasKids: boolean): TrackedRow["kind"] {
  return hasKids ? "summary" : a.isGate ? "gate" : a.isMilestone ? "milestone" : "task";
}

function baselineInfo(
  row: Core["baselineRows"][number],
  snapshot: BaselineSnapshot | null,
  names: Map<string, string>
): BaselineInfo {
  return {
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    createdByName: names.get(row.createdById) ?? null,
    reason: row.reason,
    acknowledgement: snapshot?.acknowledgement
      ? {
          reason: snapshot.acknowledgement.reason,
          shortfallDays: snapshot.acknowledgement.shortfallDays,
        }
      : null,
    projectedFinish: snapshot?.window.projectedFinish ?? "",
    requestedFinish: snapshot?.window.requestedFinish ?? "",
    event: snapshot?.window.event ?? null,
    activityCount: snapshot?.activities.length ?? 0,
  };
}

export async function loadTracking(actor: Actor, projectId: string): Promise<TrackingView> {
  const core = await loadCore(actor, projectId);
  const { c, acts, today } = core;
  const cal: WorkCalendar = core.scheduleInput?.calendar ?? createCalendar();
  const hasKids = new Set(acts.map((a) => a.parentId).filter((v): v is string => !!v));
  const wsName = new Map(c.plan.workstreams.map((w) => [w.id, w.name]));
  const stName = new Map(c.stakeholders.map((s) => [s.id, s.name]));
  const sched = core.current?.schedule.byId ?? {};

  const rows: TrackedRow[] = acts.map((a) => {
    const f = sched[a.id];
    return {
      id: a.id,
      parentId: a.parentId,
      workstreamId: a.workstreamId ?? "",
      workstreamName: wsName.get(a.workstreamId ?? "") ?? "",
      code: a.wbsCode,
      name: a.name,
      kind: kindOf(a, hasKids.has(a.id)),
      isLeaf: !hasKids.has(a.id),
      status: a.status,
      percentComplete: a.percentComplete,
      plannedStart: dayOrNull(a.plannedStart) ?? f?.start ?? null,
      plannedFinish: dayOrNull(a.plannedFinish) ?? f?.finish ?? null,
      forecastStart: f?.start ?? null,
      forecastFinish: f?.finish ?? null,
      baselineStart: dayOrNull(a.baselineStart),
      baselineFinish: dayOrNull(a.baselineFinish),
      actualStart: dayOrNull(a.actualStart),
      actualFinish: dayOrNull(a.actualFinish),
      isCritical: f?.isCritical ?? a.isCritical,
      atRisk: f ? f.totalFloat < 0 : false,
      dependsOn: a.predecessors.map((p) => p.predecessorId),
      startNoEarlierThan: dayOrNull(a.startNoEarlierThan),
      assigneeId: a.assigneeId,
      assigneeName: a.assignee?.name ?? null,
      ownerRole: a.ownerRole ?? "",
      approverName: a.approverStakeholderId ? (stName.get(a.approverStakeholderId) ?? null) : null,
    };
  });
  // The same activities, and the same SPI and RAG calculation, as the projects list (project-health.ts).
  const tracked: TrackedActivity[] = trackedFromRows(
    acts.map((a) => ({
      id: a.id,
      wbsCode: a.wbsCode,
      name: a.name,
      parentId: a.parentId,
      workstreamId: a.workstreamId,
      isMilestone: a.isMilestone,
      isGate: a.isGate,
      status: a.status,
      percentComplete: a.percentComplete,
      plannedStart: dayOrNull(a.plannedStart),
      plannedFinish: dayOrNull(a.plannedFinish),
      baselineStart: dayOrNull(a.baselineStart),
      baselineFinish: dayOrNull(a.baselineFinish),
      assigneeId: a.assigneeId,
    })),
    sched
  );
  const rollup = rollupPercent(tracked, cal);
  const snapshot = core.baseline?.snapshot ?? null;
  const forecastFinish = core.current?.projectedFinish ?? null;
  const baselineFinish = snapshot?.window.projectedFinish ?? null;
  // A fixed event has no finish target: its finish is only calculated, so nothing is compared against one.
  const fixedDate = !!c.project.eventStartDate && !!c.project.eventFinishDate;
  // A fixed date planned with "contingency before Go-Live Approval": the gate the whole of it is held in front of.
  const heldBeforeId =
    fixedDate && c.project.contingencyBeforeGoLive
      ? (c.plan.activities.find((a) => a.standardKey === GATE_KEYS.golive)?.id ?? null)
      : null;
  const requestedFinish = fixedDate
    ? null
    : (core.current?.feasibility.requestedFinish ??
      (c.project.finishDate ? toDay(c.project.finishDate) : null));
  // A fixed event whose preparation cannot finish before its first day is at risk, whatever else is true.
  const feas = core.current?.feasibility ?? null;
  const eventAtRiskDays = fixedDate && feas ? feas.preparationLateDays : 0;
  const contingencyShort =
    fixedDate && feas && feas.bareFits && !feas.fits
      ? {
          spareDays: feas.spareDays,
          neededDays: feas.contingencyDays,
          shortDays: feas.contingencyShortDays,
        }
      : null;
  // After a baseline the buffer line says what is left of the contingency. The contingency of a fixed date belongs to the
  // preparation (see `contingencySpare`).
  const spareForBuffer =
    core.baseline && feas
      ? contingencySpare({
          feasibility: feas,
          preparationOnly: fixedDate && c.plan.activities.some((a) => a.eventDay != null),
        })
      : null;
  const health = healthOf({
    tracked,
    calendar: cal,
    today,
    forecastFinish,
    baselineFinish,
    requestedFinish,
    amberPct: core.org.ragAmberPct,
    redPct: core.org.ragRedPct,
    eventAtRiskDays,
    contingencyShort,
    fixedEvent: fixedDate,
  });
  const ev = health.ev;
  const rag = core.isTracking && snapshot ? health.rag : null;
  const byId = new Map(rows.map((r) => [r.id, r]));
  const pick = (list: TrackedActivity[]) => list.map((t) => byId.get(t.id)!);

  const [risks, riskCount, members, who] = await Promise.all([
    prisma.risk.findMany({
      where: { projectId: c.project.id, status: { in: ["OPEN", "MITIGATING", "OCCURRED"] } },
      orderBy: [{ score: "desc" }, { createdAt: "asc" }],
      take: 30, // a few extra: a register may repeat a title, and the top list shows each title once
    }),
    // Every risk in the register: "no open risks" and "the register is empty" are different things to say.
    prisma.risk.count({ where: { projectId: c.project.id } }),
    workTakers(c.project.id, c.project.ownerId, actor.organizationId),
    prisma.user.findMany({
      where: { id: { in: core.baselineRows.map((b) => b.createdById) } },
      select: { id: true, name: true },
    }),
  ]);
  const names = new Map(who.map((u) => [u.id, u.name]));

  const snapshots = new Map<number, BaselineSnapshot>();
  if (core.baseline) snapshots.set(core.baseline.version, core.baseline.snapshot);
  const older = core.baselineRows.filter((b) => !snapshots.has(b.version));
  if (older.length) {
    const full = await prisma.baseline.findMany({
      where: { projectId: c.project.id, version: { in: older.map((b) => b.version) } },
      select: { version: true, snapshot: true },
    });
    for (const f of full) snapshots.set(f.version, snapshotSchema.parse(f.snapshot));
  }
  const infos = core.baselineRows.map((b) =>
    baselineInfo(b, snapshots.get(b.version) ?? null, names)
  );

  const topRisks: TopRisk[] = topOpenRisks(risks, 5).map((r) => ({
    id: r.id,
    title: r.title,
    score: r.score,
    likelihood: r.likelihood,
    impact: r.impact,
    status: r.status,
    ownerRole: r.ownerRole ?? "",
  }));

  return {
    projectId: c.project.id,
    projectName: c.project.name,
    projectStatus: core.status,
    today,
    startDay: feas?.startDay ?? null,
    ready: !!core.current,
    notReadyReason: core.currentError,
    weekendDays: c.calendar?.weekendDays ?? [],
    holidayDates: c.holidayDays,
    // The event as scheduled: its dates, or (when none were given) the block the execution days fall in.
    eventDays: core.prep.ok && core.prep.event ? eventDays(core.prep.event) : [],
    baseline: infos[0] ?? null,
    baselines: infos,
    rows,
    workstreams: c.plan.workstreams.map((w) => {
      const own = rows.filter((r) => r.workstreamId === w.id && r.isLeaf);
      const starts = own
        .map((r) => r.plannedStart)
        .filter((d): d is Day => !!d)
        .sort();
      const ends = own
        .map((r) => r.plannedFinish)
        .filter((d): d is Day => !!d)
        .sort();
      return {
        id: w.id,
        name: w.name,
        percentComplete: rollup.byWorkstream[w.id] ?? 0,
        start: starts[0] ?? null,
        finish: ends[ends.length - 1] ?? null,
      };
    }),
    metrics: {
      overallPercent: rollup.overall,
      spi: ev.spi,
      plannedValue: ev.pv,
      earnedValue: ev.ev,
      rag: rag?.rag ?? null,
      ragReasons: rag?.reasons ?? [],
      ragInput: rag ? health.ragInput : null,
      forecastFinish,
      baselineFinish,
      requestedFinish,
      finishVarianceDays:
        core.isTracking && baselineFinish && forecastFinish
          ? finishVarianceDays(cal, baselineFinish, forecastFinish)
          : null,
      forecastFits: core.current?.feasibility.fits ?? null,
      fixedDate,
      contingencyShort,
      eventAtRiskDays,
      preparation: fixedDate && feas ? feas.preparation : null,
      buffer: core.current
        ? bufferView({
            pct: Number(c.project.bufferPct),
            preparationBasis: fixedDate,
            bufferBefore: core.current.bufferBefore,
            tailBuffer: core.current.tailBuffer,
            contingencyDays: core.current.contingencyDays,
            heldBeforeId,
            spareDays: spareForBuffer,
            gateName: (id) => c.plan.activities.find((a) => a.id === id)?.name ?? "a gate",
            lastActivityFinish: core.current.schedule.finishDay,
            projectedFinish: core.current.projectedFinish,
            calendar: cal,
          })
        : null,
      baselineBuffer: core.baseline
        ? bufferView({
            pct: core.baseline.snapshot.buffer.pct,
            preparationBasis: fixedDate,
            bufferBefore: core.baseline.snapshot.buffer.bufferBefore,
            tailBuffer: core.baseline.snapshot.buffer.tailBuffer,
            contingencyDays: core.baseline.snapshot.buffer.contingencyDays ?? null,
            heldBeforeId,
            gateName: (id) =>
              core.baseline!.snapshot.activities.find((a) => a.id === id)?.name ?? "a gate",
            lastActivityFinish:
              core.baseline.snapshot.activities
                .map((a) => a.finish)
                .sort()
                .at(-1) ?? null,
            projectedFinish: core.baseline.snapshot.window.projectedFinish,
            calendar: createCalendar(core.baseline.snapshot.calendar),
          })
        : null,
    },
    upcomingMilestones: pick(upcomingMilestones(tracked, today)),
    overdue: pick(overdueActivities(tracked, today)),
    dueThisWeek: pick(dueThisWeek(tracked, today)),
    topRisks,
    riskCount,
    replan: replanOf(core),
    members: members.sort((a, b) => a.name.localeCompare(b.name)),
    canEdit: core.access.canEdit,
    canBaseline: core.access.canBaseline,
    canUpdateProgress: core.access.canUpdateProgress,
    canReportAll: core.access.canReportAll,
    userId: actor.userId,
  };
}

// ---------------------------------------------------------------------------------------------
// Progress
// ---------------------------------------------------------------------------------------------

const dayField = z.string().refine(isValidDay, "Use a real date (YYYY-MM-DD)");

export const progressInputSchema = z.object({
  status: z.enum(["NOT_STARTED", "IN_PROGRESS", "BLOCKED", "DONE"]),
  percentComplete: z.number().int().min(0).max(100),
  actualStart: dayField.nullable().optional(),
  actualFinish: dayField.nullable().optional(),
  comment: z.string().trim().max(2000).optional(),
});
export type ProgressInput = z.infer<typeof progressInputSchema>;

/**
 * Reports progress on one activity. Needs `project:update_progress` and a baselined project; without
 * edit rights the activity must be assigned to the actor. Writes a `ProgressUpdate` row (history) and
 * an audit entry; the first update moves the project from BASELINED to EXECUTING.
 */
export async function updateProgress(
  actor: Actor,
  projectId: string,
  activityId: string,
  input: unknown
) {
  const { project, ctx } = await loadProjectAccess(actor, projectId);
  assertProjectPermission(ctx, "project:update_progress");
  if (!isTrackingStatus(project.status))
    throw new ForbiddenError("Progress can be reported once the plan has a baseline.");
  const parsed = progressInputSchema.safeParse(input);
  if (!parsed.success)
    throw new TrackingError(parsed.error.issues[0]?.message ?? "Invalid progress update");
  const act = await prisma.activity.findFirst({
    where: { id: activityId, projectId: project.id },
    select: {
      id: true,
      name: true,
      wbsCode: true,
      isMilestone: true,
      isGate: true,
      status: true,
      percentComplete: true,
      actualStart: true,
      actualFinish: true,
      assigneeId: true,
      _count: { select: { children: true } },
    },
  });
  if (!act) throw new ForbiddenError("Activity not found"); // missing and foreign look the same
  if (act._count.children > 0)
    throw new TrackingError("Report progress on the individual activities inside this group.");
  if (!hasProjectPermission(ctx, "project:edit") && act.assigneeId !== actor.userId)
    throw new ForbiddenError("You can only update activities assigned to you.");

  const p = parsed.data;
  const result = normalizeProgress(p, {
    today: todayDay(),
    isEvent: act.isMilestone || act.isGate,
    current: {
      status: act.status,
      percentComplete: act.percentComplete,
      actualStart: dayOrNull(act.actualStart),
      actualFinish: dayOrNull(act.actualFinish),
    },
  });
  if (!result.ok) throw new TrackingError(result.error);
  const v = result.value;
  await prisma.$transaction(async (tx) => {
    await tx.activity.update({
      where: { id: act.id },
      data: {
        status: v.status,
        percentComplete: v.percentComplete,
        actualStart: v.actualStart ? toDate(v.actualStart) : null,
        actualFinish: v.actualFinish ? toDate(v.actualFinish) : null,
      },
    });
    await tx.progressUpdate.create({
      data: {
        projectId: project.id,
        activityId: act.id,
        userId: actor.userId,
        percentComplete: v.percentComplete,
        status: v.status,
        actualStart: v.actualStart ? toDate(v.actualStart) : null,
        actualFinish: v.actualFinish ? toDate(v.actualFinish) : null,
        comment: p.comment || null,
      },
    });
    if (project.status === "BASELINED" && v.status !== "NOT_STARTED")
      await tx.project.update({ where: { id: project.id }, data: { status: "EXECUTING" } });
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "Progress",
        entityId: act.id,
        action: "UPDATE",
        before: {
          status: act.status,
          percentComplete: act.percentComplete,
          actualStart: dayOrNull(act.actualStart),
          actualFinish: dayOrNull(act.actualFinish),
        },
        after: { activity: `${act.wbsCode} ${act.name}`, ...v, comment: p.comment || undefined },
      },
      tx
    );
  });
  return { value: v, adjustments: result.adjustments };
}

/** The progress history of one activity, newest first. */
export async function loadProgressHistory(actor: Actor, projectId: string, activityId: string) {
  const { project, ctx } = await loadProjectAccess(actor, projectId);
  assertProjectPermission(ctx, "project:view");
  const rows = await prisma.progressUpdate.findMany({
    where: { projectId: project.id, activityId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 50,
    include: { user: { select: { name: true } } },
  });
  return rows.map((r) => ({
    id: r.id,
    at: r.createdAt.toISOString(),
    by: r.user.name,
    status: r.status as ProgressStatus,
    percentComplete: r.percentComplete,
    comment: r.comment,
  }));
}

/**
 * The people work on a project can be given to: the owner and the members who can report progress on it (`canTakeWork`),
 * never a Viewer. The "Assigned to" list offers exactly these, and `assignActivity` accepts no one else.
 */
async function workTakers(
  projectId: string,
  ownerId: string,
  organizationId: string
): Promise<{ id: string; name: string }[]> {
  const [members, owner] = await Promise.all([
    prisma.projectMember.findMany({
      where: { projectId },
      select: {
        role: true,
        user: {
          select: {
            id: true,
            name: true,
            memberships: { where: { organizationId }, select: { role: true } },
          },
        },
      },
    }),
    prisma.user.findUnique({
      where: { id: ownerId },
      select: {
        id: true,
        name: true,
        memberships: { where: { organizationId }, select: { role: true } },
      },
    }),
  ]);
  const out = new Map<string, string>();
  for (const m of members) {
    const orgRole = m.user.memberships[0]?.role;
    if (orgRole && canTakeWork({ orgRole, projectRole: m.role, isOwner: m.user.id === ownerId }))
      out.set(m.user.id, m.user.name);
  }
  const ownerRole = owner?.memberships[0]?.role;
  if (owner && ownerRole && canTakeWork({ orgRole: ownerRole, isOwner: true }))
    out.set(owner.id, owner.name);
  return [...out].map(([id, name]) => ({ id, name }));
}

/** Assigns an activity to a person on the project (or clears it). */
export async function assignActivity(
  actor: Actor,
  projectId: string,
  activityId: string,
  userId: string | null
) {
  const { project, ctx } = await loadProjectAccess(actor, projectId);
  assertProjectPermission(ctx, "project:edit");
  if (project.status === "CLOSED") throw new ForbiddenError("This project is closed.");
  const act = await prisma.activity.findFirst({
    where: { id: activityId, projectId: project.id },
    select: { id: true, name: true, assigneeId: true, _count: { select: { children: true } } },
  });
  if (!act) throw new ForbiddenError("Activity not found");
  if (act._count.children > 0)
    throw new TrackingError("Assign the individual activities inside this group.");
  if (userId !== null) {
    const onProject =
      userId === project.ownerId ||
      !!(await prisma.projectMember.findFirst({
        where: { projectId: project.id, userId },
        select: { id: true },
      }));
    if (!onProject) throw new ForbiddenError("Person not found"); // not on this project
    const takers = await workTakers(project.id, project.ownerId, actor.organizationId);
    if (!takers.some((t) => t.id === userId))
      throw new TrackingError(
        "Only someone who can report progress on this project can be given work."
      );
  }
  await prisma.$transaction(async (tx) => {
    await tx.activity.update({ where: { id: act.id }, data: { assigneeId: userId } });
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "ActivityAssignee",
        entityId: act.id,
        action: "UPDATE",
        before: { assigneeId: act.assigneeId },
        after: { activity: act.name, assigneeId: userId },
      },
      tx
    );
  });
}

// ---------------------------------------------------------------------------------------------
// Re-plan: accept what the facts imply
// ---------------------------------------------------------------------------------------------

/**
 * Accepts the schedule the facts now imply as the current plan. The caller sends the hash of the diff
 * it was shown; if the diff has changed since, nothing is applied. The baseline is not touched.
 */
export async function confirmReplan(actor: Actor, projectId: string, hash: string) {
  const core = await loadCore(actor, projectId);
  assertProjectPermission(core.ctx, "project:edit");
  if (!core.isTracking)
    throw new ForbiddenError("Re-planning starts once the plan has a baseline.");
  const view = replanOf(core);
  if (!view || !core.current) throw new TrackingError("There is nothing to re-plan yet.");
  if (view.hash !== hash)
    throw new TrackingError("The plan changed since you looked at it. Review the changes again.");
  if (view.changes.length === 0) throw new TrackingError("Nothing has changed.");
  const ids = core.acts.map((a) => a.id);
  await prisma.$transaction(async (tx) => {
    await writePlanned(tx, ids, core.current!.schedule);
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "Replan",
        entityId: projectId,
        action: "UPDATE",
        before: { finish: core.baseline?.snapshot.window.projectedFinish ?? null },
        after: {
          changed: view.changes.length,
          forecastFinish: core.current!.projectedFinish,
          conflicts: view.conflicts.map((x) => x.kind),
        },
      },
      tx
    );
  });
}

// ---------------------------------------------------------------------------------------------
// Drag to reschedule
// ---------------------------------------------------------------------------------------------

const activityIdField = z.string().min(1).max(100);
export const rescheduleChangeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("move"), activityId: activityIdField, start: dayField }),
  z.object({
    kind: z.literal("resize"),
    activityId: activityIdField,
    start: dayField,
    end: dayField,
  }),
  z.object({
    kind: z.literal("constraint"),
    activityId: activityIdField,
    startNoEarlierThan: dayField.nullable(),
  }),
]);

async function rescheduleContext(actor: Actor, projectId: string, change: unknown) {
  const parsed = rescheduleChangeSchema.safeParse(change);
  if (!parsed.success) throw new TrackingError(parsed.error.issues[0]?.message ?? "Invalid change");
  const core = await loadCore(actor, projectId);
  assertProjectPermission(core.ctx, "project:edit");
  if (core.status === "CLOSED") throw new ForbiddenError("This project is closed.");
  if (!core.scheduleInput)
    throw new TrackingError(core.currentError ?? "There is no schedule yet.");
  const target = core.acts.find((a) => a.id === parsed.data.activityId);
  if (!target) throw new ForbiddenError("Activity not found");
  const stored = storedDates(core.acts);
  let proposal;
  try {
    proposal = proposeReschedule(
      core.scheduleInput,
      Object.keys(stored).length ? stored : undefined,
      parsed.data as RescheduleChange
    );
  } catch (e) {
    if (e instanceof RescheduleError) throw new TrackingError(e.message);
    throw e;
  }
  const view: RescheduleView = {
    change: proposal.change,
    patch: proposal.patch,
    snapped: proposal.snapped,
    changes: proposal.changes,
    conflicts: proposal.conflicts,
    blocked: proposal.blocked,
    applicable: proposal.applicable,
    before: {
      finish: proposal.before.projectedFinish,
      fits: proposal.before.feasibility.fits,
    },
    after: {
      finish: proposal.after.projectedFinish,
      fits: proposal.after.feasibility.fits,
      shortfallDays: proposal.after.feasibility.shortfallDays,
      fixedEvent: proposal.after.feasibility.preparation !== null,
    },
    hash: hashOf({
      patch: proposal.patch,
      changes: proposal.changes.map((x) => [x.id, x.before, x.after, x.kinds]),
      conflicts: proposal.conflicts.map((x) => [x.kind, x.message]),
    }),
  };
  return { core, proposal, view, target };
}

/** What a drag (or the constraint editor) would change. Saves nothing. */
export async function proposeScheduleChange(
  actor: Actor,
  projectId: string,
  change: unknown
): Promise<RescheduleView> {
  return (await rescheduleContext(actor, projectId, change)).view;
}

/**
 * Applies a proposed change: stores the constraint or the new length, then saves the dates the engine
 * computes. The caller must send the hash of the proposal it was shown; the server recomputes the
 * proposal, so a stale or altered request is refused. A drop the links do not allow is not applicable.
 */
export async function applyScheduleChange(
  actor: Actor,
  projectId: string,
  change: unknown,
  hash: string
): Promise<void> {
  const { core, proposal, view, target } = await rescheduleContext(actor, projectId, change);
  if (view.hash !== hash)
    throw new TrackingError("The plan changed since you looked at it. Review the change again.");
  if (!proposal.applicable) throw new TrackingError("Nothing would change.");
  const { patch } = proposal;
  const ids = core.acts.map((a) => a.id);
  await prisma.$transaction(async (tx) => {
    const data: Prisma.ActivityUpdateInput = {};
    if (patch.startNoEarlierThan !== undefined)
      data.startNoEarlierThan = patch.startNoEarlierThan ? toDate(patch.startNoEarlierThan) : null;
    if (patch.duration !== undefined) {
      data.durationO = patch.duration;
      data.durationM = patch.duration;
      data.durationP = patch.duration;
    }
    if (Object.keys(data).length) await tx.activity.update({ where: { id: target.id }, data });
    await writePlanned(tx, ids, proposal.after.schedule);
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "Reschedule",
        entityId: target.id,
        action: "UPDATE",
        before: {
          activity: `${target.wbsCode} ${target.name}`,
          startNoEarlierThan: dayOrNull(target.startNoEarlierThan),
          start: dayOrNull(target.plannedStart),
          finish: dayOrNull(target.plannedFinish),
        },
        after: {
          change: proposal.change,
          patch,
          changed: proposal.changes.length,
          conflicts: proposal.conflicts.map((x) => x.kind),
        },
      },
      tx
    );
  });
}

// ---------------------------------------------------------------------------------------------
// My tasks
// ---------------------------------------------------------------------------------------------

export interface MyTask {
  id: string;
  projectId: string;
  projectName: string;
  code: string;
  name: string;
  status: ProgressStatus;
  percentComplete: number;
  plannedFinish: Day | null;
  isMilestone: boolean;
}

/** Open activities assigned to the actor on baselined projects of their organization. */
export async function loadMyTasks(actor: Actor) {
  const today = todayDay();
  const rows = await prisma.activity.findMany({
    where: {
      assigneeId: actor.userId,
      status: { not: "DONE" },
      project: {
        organizationId: actor.organizationId,
        status: { in: ["BASELINED", "EXECUTING"] },
      },
    },
    orderBy: [{ plannedFinish: "asc" }, { wbsCode: "asc" }],
    select: {
      id: true,
      projectId: true,
      wbsCode: true,
      name: true,
      status: true,
      percentComplete: true,
      plannedFinish: true,
      isMilestone: true,
      isGate: true,
      project: { select: { name: true } },
      _count: { select: { children: true } },
    },
  });
  const tasks: MyTask[] = rows
    .filter((r) => r._count.children === 0)
    .map((r) => ({
      id: r.id,
      projectId: r.projectId,
      projectName: r.project.name,
      code: r.wbsCode,
      name: r.name,
      status: r.status,
      percentComplete: r.percentComplete,
      plannedFinish: dayOrNull(r.plannedFinish),
      isMilestone: r.isMilestone || r.isGate,
    }));
  const weekEnd = toDay(
    new Date(Date.parse(`${today}T00:00:00Z`) + (DUE_WINDOW_DAYS - 1) * 86_400_000)
  );
  return {
    today,
    overdue: tasks.filter((t) => t.plannedFinish && t.plannedFinish < today),
    dueThisWeek: tasks.filter(
      (t) => t.plannedFinish && t.plannedFinish >= today && t.plannedFinish <= weekEnd
    ),
    later: tasks.filter((t) => !t.plannedFinish || t.plannedFinish > weekEnd),
  };
}

export { previousDatesOf };
