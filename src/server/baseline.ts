import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { writeAudit } from "@/lib/audit/audit";
import { assertProjectPermission, ForbiddenError } from "@/lib/auth/permissions";
import type { Actor } from "@/server/accounts";
import { suggestApprover } from "@/server/schedule";
import { loadComms, loadRaci } from "@/server/governance";
import { loadCore, replanOf, toDate, toDay, writePlanned, type Core } from "@/server/tracking";
import { STANDARD_KEYS } from "@/lib/plan/standard";
import { validatePlan } from "@/lib/plan/ops";
import { detectConflicts, type Day } from "@/lib/scheduler";
import { checkBaselineReadiness, reasonError, type Readiness } from "@/lib/baseline/readiness";
import {
  SNAPSHOT_FORMAT,
  compareBaselines,
  nextVersion,
  snapshotSchema,
  type BaselineSnapshot,
} from "@/lib/baseline/snapshot";
import type { ReadinessView } from "@/lib/progress/view-types";

/**
 * "Approve & Baseline" and re-baselining.
 *
 *  - Version 1 is set from the wizard's last step. It is refused while there are RACI violations, gates
 *    with no approver, plan errors, no schedule or a scheduling conflict, and the refusal LISTS what to
 *    fix. The one thing that may be acknowledged instead is a missed finish date, with a written reason that
 *    is saved inside the baseline and written to the audit log.
 *  - A later version (a re-baseline) needs a written reason too, and the accepted plan must have no
 *    unconfirmed re-plan changes. It is always a NEW row: no function here updates or deletes an old
 *    baseline, and the database refuses an UPDATE of one.
 *  - The baseline dates are copied onto the activities (`baselineStart/Finish`) for the Gantt bars; the
 *    original dates of every version live on in its snapshot.
 */

export class BaselineError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BaselineError";
  }
}

/** Thrown when approval is refused; carries the full list of what to fix. */
export class BaselineBlockedError extends BaselineError {
  constructor(
    message: string,
    public readonly readiness: Readiness
  ) {
    super(message);
    this.name = "BaselineBlockedError";
  }
}

async function assess(actor: Actor, core: Core, rebaseline: boolean) {
  const raci = await loadRaci(actor, core.c.project.id);
  const planIssues = validatePlan(core.c.plan, STANDARD_KEYS);
  const parents = new Set(core.acts.map((a) => a.parentId).filter((v): v is string => !!v));
  const gates = core.acts
    .filter((a) => a.isGate && !parents.has(a.id))
    .map((a) => ({
      id: a.id,
      code: a.wbsCode,
      name: a.name,
      approverStakeholderId: a.approverStakeholderId,
    }));
  const cur = core.current;
  const readiness = checkBaselineReadiness({
    planIssues,
    raciViolations: raci.violations,
    gates,
    pendingReplanChanges: rebaseline ? (replanOf(core)?.changes.length ?? 0) : 0,
    schedule: cur
      ? {
          ready: true,
          notReadyReason: null,
          conflicts: detectConflicts({
            next: cur.schedule,
            activities: cur.adjusted,
            feasibility: cur.feasibility,
            calendar: core.scheduleInput!.calendar,
          }),
          fits: cur.feasibility.fits,
          shortfallDays: cur.feasibility.shortfallDays,
          projectedFinish: cur.projectedFinish,
          requestedFinish: cur.feasibility.requestedFinish,
        }
      : {
          ready: false,
          notReadyReason: core.currentError ?? "There is no schedule yet.",
          conflicts: [],
          fits: null,
          shortfallDays: 0,
          projectedFinish: null,
          requestedFinish: null,
        },
  });
  return { readiness, raci, gates };
}

/** What the "Milestones and Gates" tab and the Approve & Baseline panel show. */
export async function loadBaselineReadiness(
  actor: Actor,
  projectId: string
): Promise<ReadinessView> {
  const core = await loadCore(actor, projectId);
  const { readiness } = await assess(actor, core, core.baseline !== null);
  const parents = new Set(core.acts.map((a) => a.parentId).filter((v): v is string => !!v));
  const byId = core.current?.schedule.byId ?? {};
  const stName = new Map(core.c.stakeholders.map((s) => [s.id, s.name]));
  const sorted = <T extends { date: Day | null; code: string }>(xs: T[]) =>
    xs.sort(
      (a, b) =>
        (a.date ?? "9999").localeCompare(b.date ?? "9999") ||
        a.code.localeCompare(b.code, undefined, { numeric: true })
    );
  return {
    blockers: readiness.blockers,
    missedFinish: readiness.missedFinish,
    canApprove: readiness.canApprove,
    needsAcknowledgement: readiness.needsAcknowledgement,
    baselined: core.baseline !== null,
    nextVersion: nextVersion(core.baselineRows),
    gates: sorted(
      core.acts
        .filter((a) => a.isGate && !parents.has(a.id))
        .map((a) => {
          const suggested = a.approverStakeholderId
            ? null
            : suggestApprover(a.ownerRole ?? "", core.c.stakeholders);
          return {
            id: a.id,
            code: a.wbsCode,
            name: a.name,
            date: byId[a.id]?.finish ?? null,
            approverStakeholderId: a.approverStakeholderId,
            approverName: a.approverStakeholderId
              ? (stName.get(a.approverStakeholderId) ?? null)
              : null,
            suggestedApproverId: suggested,
            suggestedApproverName: suggested ? (stName.get(suggested) ?? null) : null,
          };
        })
    ),
    milestones: sorted(
      core.acts
        .filter((a) => a.isMilestone && !a.isGate && !parents.has(a.id))
        .map((a) => ({
          id: a.id,
          code: a.wbsCode,
          name: a.name,
          date: byId[a.id]?.finish ?? null,
          status: a.status,
        }))
    ),
    stakeholders: core.c.stakeholders,
    canBaseline: core.access.canBaseline,
  };
}

async function buildSnapshot(
  actor: Actor,
  core: Core,
  ack: BaselineSnapshot["acknowledgement"]
): Promise<BaselineSnapshot> {
  const cur = core.current!;
  const projectId = core.c.project.id;
  const raci = await loadRaci(actor, projectId);
  const comms = await loadComms(actor, projectId);
  const risks = await prisma.risk.findMany({
    where: { projectId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const holidays = core.c.holidayDays;
  const snapshot: BaselineSnapshot = {
    format: SNAPSHOT_FORMAT,
    window: {
      start: cur.feasibility.startDay,
      requestedFinish: cur.feasibility.requestedFinish,
      projectedFinish: cur.projectedFinish,
      workingDays: cur.feasibility.windowDays,
    },
    buffer: {
      pct: Number(core.c.project.bufferPct),
      bufferBefore: cur.bufferBefore,
      tailBuffer: cur.tailBuffer,
    },
    calendar: { weekendDays: core.c.calendar?.weekendDays ?? [], holidays },
    acknowledgement: ack,
    activities: core.acts.map((a) => {
      const s = cur.schedule.byId[a.id];
      const plan = core.c.plan.activities.find((p) => p.id === a.id);
      return {
        id: a.id,
        wbsCode: a.wbsCode,
        name: a.name,
        parentId: a.parentId,
        workstreamId: a.workstreamId,
        isMilestone: a.isMilestone,
        isGate: a.isGate,
        isCritical: s.isCritical,
        start: s.start,
        finish: s.finish,
        duration: s.duration,
        ownerRole: a.ownerRole ?? "",
        assigneeId: a.assigneeId,
        approverStakeholderId: a.approverStakeholderId,
        startNoEarlierThan: a.startNoEarlierThan ? toDay(a.startNoEarlierThan) : null,
        dependencies: (plan?.dependencies ?? []).map((d) => ({ ...d })),
      };
    }),
    workstreams: core.c.plan.workstreams.map((w) => ({ id: w.id, name: w.name })),
    stakeholders: core.c.stakeholders.map((s) => ({
      id: s.id,
      name: s.name,
      roleTitle: s.roleTitle,
    })),
    raci: raci.cells.map((c) => ({
      activityId: c.activityId,
      stakeholderId: c.stakeholderId,
      role: c.role,
    })),
    risks: risks.map((r) => ({
      id: r.id,
      title: r.title,
      likelihood: r.likelihood,
      impact: r.impact,
      score: r.score,
      status: r.status,
    })),
    meetings: comms.meetings.map((m) => ({
      itemId: m.itemId,
      label: m.label,
      frequency: m.frequency,
      dates: m.dates,
    })),
  };
  return snapshotSchema.parse(snapshot);
}

function acknowledgementOf(
  readiness: Readiness,
  core: Core,
  reason: unknown
): BaselineSnapshot["acknowledgement"] {
  if (!readiness.missedFinish) return null;
  const err = reasonError(reason);
  if (err)
    throw new BaselineBlockedError(`The plan misses the requested finish date. ${err}`, readiness);
  const f = core.current!.feasibility;
  return {
    kind: "MISSED_FINISH",
    reason: (reason as string).trim(),
    shortfallDays: f.shortfallDays,
    projectedFinish: core.current!.projectedFinish,
    requestedFinish: f.requestedFinish,
  };
}

function failOnBlockers(readiness: Readiness) {
  if (readiness.blockers.length === 0) return;
  throw new BaselineBlockedError(
    `The baseline cannot be set yet: ${readiness.blockers.length} thing${readiness.blockers.length === 1 ? "" : "s"} to fix.`,
    readiness
  );
}

async function save(
  actor: Actor,
  core: Core,
  snapshot: BaselineSnapshot,
  version: number,
  reason: string | null,
  firstBaseline: boolean
) {
  const projectId = core.c.project.id;
  const schedule = core.current!.schedule;
  const ids = core.acts.map((a) => a.id);
  try {
    await prisma.$transaction(async (tx) => {
      // A first baseline also saves the schedule it was built from; a re-baseline records the accepted
      // plan as it already is.
      if (firstBaseline) await writePlanned(tx, ids, schedule);
      await tx.baseline.create({
        data: {
          projectId,
          version,
          snapshot: snapshot as unknown as Prisma.InputJsonValue,
          reason,
          createdById: actor.userId,
        },
      });
      for (const id of ids) {
        const s = schedule.byId[id];
        await tx.activity.update({
          where: { id },
          data: { baselineStart: toDate(s.start), baselineFinish: toDate(s.finish) },
        });
      }
      if (firstBaseline)
        await tx.project.update({ where: { id: projectId }, data: { status: "BASELINED" } });
      await writeAudit(
        {
          organizationId: actor.organizationId,
          userId: actor.userId,
          entityType: "Baseline",
          entityId: projectId,
          action: "CREATE",
          before: firstBaseline
            ? undefined
            : {
                version: core.baseline?.version,
                finish: core.baseline?.snapshot.window.projectedFinish,
              },
          after: {
            version,
            reason,
            activities: snapshot.activities.length,
            start: snapshot.window.start,
            projectedFinish: snapshot.window.projectedFinish,
            requestedFinish: snapshot.window.requestedFinish,
          },
        },
        tx
      );
      if (snapshot.acknowledgement)
        await writeAudit(
          {
            organizationId: actor.organizationId,
            userId: actor.userId,
            entityType: "BaselineAcknowledgement",
            entityId: projectId,
            action: "CREATE",
            after: { version, ...snapshot.acknowledgement },
          },
          tx
        );
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")
      throw new BaselineError("Another baseline was just saved. Reload and review it first.");
    throw e;
  }
}

/** Sets baseline version 1 and moves the project to Execution/Tracking mode. */
export async function approveAndBaseline(
  actor: Actor,
  projectId: string,
  input: { acknowledgementReason?: string } = {}
) {
  const core = await loadCore(actor, projectId);
  assertProjectPermission(core.ctx, "project:baseline");
  if (core.status !== "DRAFT" && core.status !== "PLANNING")
    throw new BaselineError("This project already has a baseline. Use re-baseline to change it.");
  const { readiness } = await assess(actor, core, false);
  failOnBlockers(readiness);
  const ack = acknowledgementOf(readiness, core, input.acknowledgementReason);
  const snapshot = await buildSnapshot(actor, core, ack);
  await save(actor, core, snapshot, 1, null, true);
  return { version: 1 };
}

/**
 * Sets a new baseline version from the accepted plan. Needs a written reason (and, if the finish date is
 * missed, a written acknowledgement). The previous versions are never changed.
 */
export async function rebaseline(
  actor: Actor,
  projectId: string,
  input: { reason: string; acknowledgementReason?: string }
) {
  const core = await loadCore(actor, projectId);
  assertProjectPermission(core.ctx, "project:baseline");
  if (core.status === "CLOSED") throw new ForbiddenError("This project is closed.");
  if (!core.isTracking || !core.baseline)
    throw new BaselineError("Set the first baseline before re-baselining.");
  const err = reasonError(input.reason);
  if (err) throw new BaselineError(`A re-baseline needs a reason. ${err}`);
  const { readiness } = await assess(actor, core, true);
  failOnBlockers(readiness);
  const ack = acknowledgementOf(readiness, core, input.acknowledgementReason);
  const snapshot = await buildSnapshot(actor, core, ack);
  const version = nextVersion(core.baselineRows);
  await save(actor, core, snapshot, version, input.reason.trim(), false);
  return { version };
}

/** One saved baseline, for the History tab. */
export async function loadBaselineVersion(actor: Actor, projectId: string, version: number) {
  const core = await loadCore(actor, projectId);
  const row = await prisma.baseline.findFirst({
    where: { projectId: core.c.project.id, version },
  });
  if (!row) throw new ForbiddenError("Baseline not found");
  return {
    version: row.version,
    reason: row.reason,
    createdAt: row.createdAt.toISOString(),
    snapshot: snapshotSchema.parse(row.snapshot),
  };
}

/** How version `to` differs from version `from`. */
export async function compareBaselineVersions(
  actor: Actor,
  projectId: string,
  from: number,
  to: number
) {
  const [a, b] = await Promise.all([
    loadBaselineVersion(actor, projectId, from),
    loadBaselineVersion(actor, projectId, to),
  ]);
  return compareBaselines(a.snapshot, b.snapshot);
}
