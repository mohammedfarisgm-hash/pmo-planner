import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { writeAudit } from "@/lib/audit/audit";
import {
  assertProjectPermission,
  ForbiddenError,
  hasProjectPermission,
} from "@/lib/auth/permissions";
import type { Actor } from "@/server/accounts";
import { suggestApprover } from "@/server/schedule";
import { addMember } from "@/server/team";
import { loadComms, loadRaci } from "@/server/governance";
import { loadCore, storedDates, toDay, writePlanned, type Core } from "@/server/tracking";
import {
  BaselineBlockedError,
  BaselineError,
  acknowledgementFrom,
  assembleSnapshot,
  failOnBlockers,
  recordBaseline,
} from "@/server/baseline";
import { STANDARD_KEYS } from "@/lib/plan/standard";
import { isEventProjectType } from "@/lib/plan/project-types";
import { executeDayName, goLiveDayName, syncExecutionActivities } from "@/lib/plan/execution";
import { descendantIds, isNewId, validatePlan } from "@/lib/plan/ops";
import { applyGovernanceOps } from "@/lib/change/governance";
import { quadrantFor, withQuadrant, type StakeholderRowInput } from "@/lib/stakeholders/model";
import type { Plan } from "@/lib/plan/types";
import { roleKey } from "@/lib/stakeholders/model";
import { completeRaci, validateRaci, type RaciCell, type RaciWorkItem } from "@/lib/raci/model";
import {
  CalendarError,
  ScheduleError,
  computePlanSchedule,
  eventDays,
  detectConflicts,
  diffSchedules,
  type Day,
  type PlanSchedule,
  type PlanScheduleInput,
  type ProgressFact,
} from "@/lib/scheduler";
import {
  checkBaselineReadiness,
  fixedDateOf,
  reasonError,
  type Readiness,
} from "@/lib/baseline/readiness";
import { nextVersion } from "@/lib/baseline/snapshot";
import { prepare } from "@/server/schedule";
import { ChangeOpError, applyChangeOps, parseChangeOps, type ChangeOp } from "@/lib/change/ops";
import {
  buildImpact,
  changeImpactSchema,
  impactFingerprint,
  type ChangeImpact,
} from "@/lib/change/impact";
import type {
  ChangeControlView,
  ChangeFormActivity,
  ChangeRequestView,
} from "@/lib/change/view-types";

/**
 * Change control after a baseline.
 *
 * A baselined project's scope is frozen: the wizard no longer edits it. A change request is how scope
 * changes afterwards: adding or removing activities, or changing links.
 *
 *  - Who raises: a person who can edit the project (`project:edit`). Team members and viewers cannot.
 *  - Who decides: the user linked to the project's "Project Sponsor" stakeholder, or an Org Admin. Whoever
 *    raised a request cannot decide it, unless the organization turned on "Allow self-approval of change
 *    requests"; the approver then has to write a justification, which is saved on the request and audited.
 *    A raiser who changes their mind withdraws the request instead of rejecting it.
 *  - What is shown: the re-plan diff, the new finish date and the critical path change, computed by the
 *    scheduler (the AI never touches dates). The impact is stored on the request.
 *  - Approval re-runs the baseline readiness checks on the CHANGED plan. Gate approvers and the RACI of
 *    activities the request adds are filled from the deterministic defaults; anything that is still wrong
 *    blocks approval and is listed. A missed finish needs a written acknowledgement, as at baseline.
 *  - Approval applies the change and writes a new baseline version, with the request as the reason, in ONE
 *    transaction. Earlier baselines are untouched.
 *  - When one request is approved every other pending request is marked "Needs refresh": the raiser
 *    recomputes it with one click, and it cannot be approved until then. A request whose numbers moved for
 *    another reason (progress, a new day) is marked the same way when someone tries to approve it.
 *  - A decided request is a record: the database refuses to update it, and nothing here deletes one.
 */

export class ChangeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ChangeError";
  }
}

/** The request is out of date: its raiser must refresh it before it can be approved. */
export class ChangeNeedsRefreshError extends ChangeError {
  constructor(message: string) {
    super(message);
    this.name = "ChangeNeedsRefreshError";
  }
}

const SPONSOR = "Project Sponsor";

const titleSchema = z.string().trim().min(3, "Give the request a title").max(160);

const hashOf = (baseVersion: number, impact: ChangeImpact) =>
  createHash("sha256")
    .update(`${baseVersion}|${impactFingerprint(impact)}`)
    .digest("hex")
    .slice(0, 16);

// ---------------------------------------------------------------------------------------------
// Who may do what
// ---------------------------------------------------------------------------------------------

async function sponsorUsers(projectId: string) {
  const rows = await prisma.stakeholder.findMany({
    where: { projectId, linkedUserId: { not: null } },
    select: { name: true, linkedUserId: true },
  });
  return rows.filter((s) => roleKey(s.name) === roleKey(SPONSOR));
}

interface Decider {
  allowed: boolean;
  reason: string | null;
  needsJustification: boolean;
}

function deciderRule(
  actor: Actor,
  raisedById: string,
  isSponsor: boolean,
  allowSelfApproval: boolean
): Decider {
  if (actor.role !== "ORG_ADMIN" && !isSponsor)
    return {
      allowed: false,
      reason: "Only the project sponsor or an Org Admin can decide a change request.",
      needsJustification: false,
    };
  if (raisedById === actor.userId) {
    if (!allowSelfApproval)
      return {
        allowed: false,
        reason: "You raised this request, so someone else has to approve it.",
        needsJustification: false,
      };
    return { allowed: true, reason: null, needsJustification: true };
  }
  return { allowed: true, reason: null, needsJustification: false };
}

// ---------------------------------------------------------------------------------------------
// Evaluating a set of operations against the current plan
// ---------------------------------------------------------------------------------------------

interface Evaluation {
  plan: Plan;
  added: { key: string; id: string; name: string }[];
  removedIds: string[];
  approvers: Map<string, string | null>;
  raciCells: RaciCell[];
  threshold: number;
  /** The register after the request (rows the request adds carry their real ids at approval). */
  stakeholders: StakeholderRowInput[];
  govAdded: { key: string; id: string; name: string }[];
  govUpdated: { id: string; name: string }[];
  govRemoved: { id: string; name: string }[];
  after: PlanSchedule;
  readiness: Readiness;
  impact: ChangeImpact;
  /** The event as the request leaves it, when the request moves it. */
  event: { start: Day; finish: Day } | null;
}

const dayOrNull = (d: Date | null) => (d ? toDay(d) : null);

async function evaluate(
  actor: Actor,
  core: Core,
  ops: readonly ChangeOp[],
  idFor?: (key: string) => string
): Promise<Evaluation> {
  const baseline = core.baseline;
  if (!core.isTracking || !baseline)
    throw new ChangeError("Change control starts once the project has a baseline.");
  if (core.status === "CLOSED") throw new ForbiddenError("This project is closed.");
  if (!core.current || !core.scheduleInput)
    throw new ChangeError(core.currentError ?? "There is no schedule yet.");
  const projectId = core.c.project.id;
  const calendar = core.scheduleInput.calendar;

  const parentsBefore = new Set(core.acts.map((a) => a.parentId).filter((v): v is string => !!v));
  const startedIds = new Set(
    core.acts
      .filter(
        (a) =>
          !parentsBefore.has(a.id) &&
          (a.status !== "NOT_STARTED" || a.percentComplete > 0 || a.actualStart || a.actualFinish)
      )
      .map((a) => a.id)
  );
  // Moving the event: it must exist, and cannot start before the earliest start.
  const eventOp = ops.find((o) => o.op === "SET_EVENT_DATES");
  const project = core.c.project;
  if (eventOp) {
    if (!project.eventStartDate || !project.eventFinishDate)
      throw new ChangeOpError("This project has no event dates to move.");
    if (project.startDate && eventOp.eventStartDate < toDay(project.startDate))
      throw new ChangeOpError("The event cannot start before the earliest day work can start.");
  }
  const applied = applyChangeOps(core.c.plan, ops, {
    idFor,
    startedIds,
    stakeholderIds: new Set([
      ...core.c.stakeholders.map((s) => s.id),
      ...ops.flatMap((o) => (o.op === "ADD_STAKEHOLDER" ? [o.id] : [])),
    ]),
    requiredStandardKeys: STANDARD_KEYS,
  });
  let plan = applied.plan;
  if (eventOp) {
    // One "Execute Day N" activity per event day: a longer event adds days, a shorter one drops the last ones.
    const days = eventDays({
      start: eventOp.eventStartDate,
      finish: eventOp.eventFinishDate,
    }).length;
    const synced = syncExecutionActivities(
      plan,
      days,
      days === 1 && !isEventProjectType(project.type) ? goLiveDayName : executeDayName
    );
    if (synced.plan.workstreams.length !== plan.workstreams.length)
      throw new ChangeOpError(
        "The plan has no execution activities yet. Open the timeline step once, then raise the request again."
      );
    const gone = plan.activities.filter((a) => !synced.plan.activities.some((b) => b.id === a.id));
    const locked = gone.find((a) => startedIds.has(a.id));
    if (locked)
      throw new ChangeOpError(
        `${locked.wbsCode} ${locked.name} has progress recorded and cannot be removed: keep the event at least that long.`
      );
    // New activities get their real ids here, and everything that waits for them is re-pointed.
    const real = new Map<string, string>();
    for (const a of synced.plan.activities)
      if (isNewId(a.id) && !plan.activities.some((b) => b.id === a.id))
        real.set(a.id, (idFor ?? ((k: string) => k))(a.id));
    const mapId = (id: string) => real.get(id) ?? id;
    plan = {
      ...synced.plan,
      activities: synced.plan.activities.map((a) => ({
        ...a,
        id: mapId(a.id),
        dependencies: a.dependencies.map((d) => ({ ...d, predecessorId: mapId(d.predecessorId) })),
      })),
    };
    for (const a of synced.plan.activities)
      if (real.has(a.id)) applied.added.push({ key: a.id, id: real.get(a.id)!, name: a.name });
    for (const a of gone) applied.removed.push({ id: a.id, wbsCode: a.wbsCode, name: a.name });
    if (synced.added.length || synced.removed.length)
      applied.summary.push(
        `Execution activities: ${synced.added.length ? `add ${synced.added.join(", ")}` : ""}${
          synced.added.length && synced.removed.length ? "; " : ""
        }${synced.removed.length ? `remove ${synced.removed.join(", ")}` : ""}`
      );
    applied.summary.unshift(
      `Move the event from ${toDay(project.eventStartDate!)} - ${toDay(project.eventFinishDate!)} to ${eventOp.eventStartDate} - ${eventOp.eventFinishDate}`
    );
  }
  const parentsAfter = new Set(
    plan.activities.map((a) => a.parentId).filter((v): v is string => !!v)
  );
  const leaves = plan.activities.filter((a) => !parentsAfter.has(a.id));
  const label = (a: { wbsCode: string; name: string }) => `${a.wbsCode} ${a.name}`.trim();
  const repairs: string[] = [];

  // Stakeholders, RACI and gate approvers: the request's operations first, then the readiness repairs.
  const key = idFor ?? ((k: string) => k);
  const removed = new Set(applied.removed.map((r) => r.id));
  const approvers0 = new Map<string, string | null>(
    core.acts.filter((a) => !removed.has(a.id)).map((a) => [a.id, a.approverStakeholderId])
  );
  for (const op of ops)
    if (op.op === "ADD_ACTIVITY")
      approvers0.set(
        key(op.id),
        op.isGate && op.approverStakeholderId
          ? isNewId(op.approverStakeholderId)
            ? key(op.approverStakeholderId)
            : op.approverStakeholderId
          : null
      );
  const [stakeholderRows, org, raci] = await Promise.all([
    prisma.stakeholder.findMany({
      where: { projectId },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
    prisma.organization.findUniqueOrThrow({
      where: { id: actor.organizationId },
      select: { quadrantThreshold: true },
    }),
    loadRaci(actor, projectId),
  ]);
  const live = new Set(plan.activities.map((a) => a.id));
  const gov = applyGovernanceOps(
    ops,
    {
      plan,
      stakeholders: stakeholderRows.map((r) => ({
        id: r.id,
        name: r.name,
        roleTitle: r.roleTitle,
        isExternal: r.isExternal,
        power: r.power,
        interest: r.interest,
        attitude: r.attitude,
        concerns: r.concerns ?? "",
        engagementStrategy: r.engagementStrategy ?? "",
        linkedUserId: r.linkedUserId,
        contactEmail: r.contactEmail,
      })),
      cells: raci.cells.filter((c) => live.has(c.activityId)),
      approvers: approvers0,
    },
    { idFor, addedActivities: applied.added }
  );
  // A linked person must be in the actor's organization (a foreign id looks like a missing one).
  const wanted = [
    ...new Set(gov.stakeholders.map((s) => s.linkedUserId).filter((v): v is string => !!v)),
  ];
  if (wanted.length) {
    const found = await prisma.user.findMany({
      where: { id: { in: wanted }, organizationId: actor.organizationId },
      select: { id: true },
    });
    if (found.length !== wanted.length)
      throw new ChangeOpError("A stakeholder is linked to a user that does not exist.");
  }
  const commRowsUnlinked = gov.removed.length
    ? await prisma.commPlanItem.count({
        where: { projectId, stakeholderId: { in: gov.removed.map((r) => r.id) } },
      })
    : 0;
  const approvers = gov.approvers;
  const stName = new Map(gov.stakeholders.map((s) => [s.id, s.name]));
  const raciStakeholders = gov.stakeholders.map((s) => ({
    id: s.id,
    name: s.name,
    quadrant: quadrantFor(s.power, s.interest, org.quadrantThreshold),
  }));
  for (const a of leaves) {
    if (!a.isGate || approvers.get(a.id)) continue;
    const pick = suggestApprover(a.ownerRole, gov.stakeholders);
    if (pick) {
      approvers.set(a.id, pick);
      repairs.push(`${label(a)}: approver set to ${stName.get(pick)} (the suggested approver).`);
    }
  }

  // RACI: keep what is valid, fill in what the added (or newly childless) activities lack.
  const items: RaciWorkItem[] = leaves.map((a) => ({
    id: a.id,
    wbsCode: a.wbsCode,
    name: a.name,
    ownerRole: a.ownerRole,
    isGate: a.isGate,
    standardKey: a.standardKey,
    approverStakeholderId: approvers.get(a.id) ?? null,
    eventDay: a.eventDay ?? null,
  }));
  const cells0 = gov.cells;
  const filled = completeRaci(items, raciStakeholders, cells0);
  const had = new Set(cells0.map((c) => `${c.activityId}|${c.stakeholderId}|${c.role}`));
  for (const it of items) {
    const mine = filled.cells.filter((c) => c.activityId === it.id);
    if (mine.every((c) => had.has(`${c.activityId}|${c.stakeholderId}|${c.role}`))) continue;
    const who = (role: RaciCell["role"]) =>
      mine
        .filter((c) => c.role === role)
        .map((c) => stName.get(c.stakeholderId) ?? "?")
        .join(", ");
    repairs.push(
      `${label(it)}: Responsible ${[who("RESPONSIBLE"), who("ACCOUNTABLE_RESPONSIBLE")].filter(Boolean).join(", ") || "nobody"}, Accountable ${[who("ACCOUNTABLE"), who("ACCOUNTABLE_RESPONSIBLE")].filter(Boolean).join(", ") || "nobody"} (filled in from the default RACI).`
    );
  }
  const violations = validateRaci(items, filled.cells);

  // The schedule with the change, on the same footing as today's: progress counted, contingency frozen.
  // A moved event is worked out afresh (the finish is NOT the frozen one: it follows the new event).
  const prep = prepare({
    ...core.c,
    // The plan has progress: its start stays as it was (work that began is pinned to when it did).
    keepStart: true,
    plan,
    project: eventOp
      ? {
          ...core.c.project,
          status: "PLANNING",
          eventStartDate: new Date(`${eventOp.eventStartDate}T00:00:00.000Z`),
          eventFinishDate: new Date(`${eventOp.eventFinishDate}T00:00:00.000Z`),
        }
      : core.c.project,
  });
  if (!prep.ok) throw new ChangeError(prep.reason);
  const rows = new Map(core.acts.map((a) => [a.id, a]));
  const progress: Record<string, ProgressFact> = {};
  for (const a of leaves) {
    const r = rows.get(a.id);
    progress[a.id] = r
      ? {
          status: r.status,
          percentComplete: r.percentComplete,
          actualStart: dayOrNull(r.actualStart),
          actualFinish: dayOrNull(r.actualFinish),
        }
      : { status: "NOT_STARTED", percentComplete: 0, actualStart: null, actualFinish: null };
  }
  const input: PlanScheduleInput = {
    ...prep.input,
    frozenBuffer: {
      bufferBefore: baseline.snapshot.buffer.bufferBefore,
      tailBuffer: baseline.snapshot.buffer.tailBuffer,
      contingencyDays: baseline.snapshot.buffer.contingencyDays ?? null,
    },
    progress,
    today: core.today,
  };
  let after: PlanSchedule;
  try {
    after = computePlanSchedule(input);
  } catch (e) {
    if (e instanceof ScheduleError || e instanceof CalendarError) throw new ChangeError(e.message);
    throw e;
  }
  const conflicts = detectConflicts({
    next: after.schedule,
    activities: after.adjusted,
    feasibility: after.feasibility,
    calendar,
  });
  const readiness = checkBaselineReadiness({
    planIssues: validatePlan(plan, STANDARD_KEYS),
    raciViolations: violations,
    gates: leaves
      .filter((a) => a.isGate)
      .map((a) => ({
        id: a.id,
        code: a.wbsCode,
        name: a.name,
        approverStakeholderId: approvers.get(a.id) ?? null,
      })),
    pendingReplanChanges: 0,
    schedule: {
      ready: true,
      notReadyReason: null,
      conflicts,
      fits: after.feasibility.fits,
      shortfallDays: after.feasibility.shortfallDays,
      projectedFinish: after.projectedFinish,
      requestedFinish: after.feasibility.requestedFinish,
      fixedDate:
        core.c.project.eventStartDate && core.c.project.eventFinishDate
          ? fixedDateOf(after.feasibility)
          : null,
    },
  });
  // The diff is against the ACCEPTED plan, so approving also accepts any drift that is waiting.
  const changes = diffSchedules({
    previous: storedDates(core.acts),
    next: after.schedule,
    activities: after.adjusted,
    calendar,
  });
  const cur = core.current;
  const impact = buildImpact({
    calendar,
    summary: [...applied.summary, ...gov.summary],
    droppedLinks: applied.droppedLinks,
    repairs,
    beforeActivities: core.acts,
    afterActivities: plan.activities,
    before: {
      schedule: cur.schedule,
      projectedFinish: cur.projectedFinish,
      fits: cur.feasibility.fits,
    },
    after: {
      schedule: after.schedule,
      projectedFinish: after.projectedFinish,
      fits: after.feasibility.fits,
      shortfallDays: after.feasibility.shortfallDays,
    },
    baselineFinish: baseline.snapshot.window.projectedFinish,
    requestedFinish: cur.feasibility.requestedFinish,
    event: eventOp
      ? { start: eventOp.eventStartDate, finish: eventOp.eventFinishDate }
      : core.c.project.eventStartDate && core.c.project.eventFinishDate
        ? {
            start: core.c.project.eventStartDate.toISOString().slice(0, 10),
            finish: core.c.project.eventFinishDate.toISOString().slice(0, 10),
          }
        : null,
    changes,
    conflicts,
    blockers: readiness.blockers,
    missedFinish: readiness.missedFinish,
    addedCount: applied.added.length,
    removedCount: applied.removed.length,
    governance: {
      stakeholdersAdded: gov.added.length,
      stakeholdersEdited: gov.updated.length,
      stakeholdersRemoved: gov.removed.length,
      raciChanges: gov.raciChanges,
      commRowsUnlinked,
      sponsorChanged: gov.sponsorChanged,
    },
  });
  return {
    plan,
    added: applied.added,
    removedIds: applied.removed.map((r) => r.id),
    approvers,
    raciCells: filled.cells,
    threshold: org.quadrantThreshold,
    stakeholders: gov.stakeholders,
    govAdded: gov.added,
    govUpdated: gov.updated,
    govRemoved: gov.removed,
    after,
    readiness,
    impact,
    event: eventOp ? { start: eventOp.eventStartDate, finish: eventOp.eventFinishDate } : null,
  };
}

/** Runs `evaluate`, turning an operation that cannot apply into a `ChangeError`. */
async function evaluateOrExplain(
  actor: Actor,
  core: Core,
  ops: readonly ChangeOp[],
  idFor?: (key: string) => string
) {
  try {
    return await evaluate(actor, core, ops, idFor);
  } catch (e) {
    if (e instanceof ChangeOpError) throw new ChangeError(e.message);
    throw e;
  }
}

// ---------------------------------------------------------------------------------------------
// Raise, preview, refresh, withdraw
// ---------------------------------------------------------------------------------------------

async function raiseCore(actor: Actor, projectId: string) {
  const core = await loadCore(actor, projectId);
  assertProjectPermission(core.ctx, "project:edit");
  return core;
}

/** What a set of changes would do. Saves nothing. */
export async function previewChange(actor: Actor, projectId: string, operations: unknown) {
  const core = await raiseCore(actor, projectId);
  const ops = parseOrExplain(operations);
  const ev = await evaluateOrExplain(actor, core, ops);
  return { impact: ev.impact, canApproveNow: ev.readiness.blockers.length === 0 };
}

function parseOrExplain(operations: unknown): ChangeOp[] {
  try {
    return parseChangeOps(operations);
  } catch (e) {
    if (e instanceof ChangeOpError) throw new ChangeError(e.message);
    throw e;
  }
}

export async function raiseChangeRequest(
  actor: Actor,
  projectId: string,
  input: { title: string; reason: string; operations: unknown }
) {
  const core = await raiseCore(actor, projectId);
  const title = titleSchema.safeParse(input.title);
  if (!title.success) throw new ChangeError(title.error.issues[0]?.message ?? "Invalid title");
  const err = reasonError(input.reason);
  if (err) throw new ChangeError(`A change request needs a reason. ${err}`);
  const ops = parseOrExplain(input.operations);
  const ev = await evaluateOrExplain(actor, core, ops);
  const baseVersion = core.baseline!.version;
  const impactHash = hashOf(baseVersion, ev.impact);
  const projectKey = core.c.project.id;
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(async (tx) => {
        const last = await tx.changeRequest.aggregate({
          where: { projectId: projectKey },
          _max: { number: true },
        });
        const number = (last._max.number ?? 0) + 1;
        const row = await tx.changeRequest.create({
          data: {
            projectId: projectKey,
            number,
            title: title.data,
            reason: input.reason.trim(),
            operations: ops as unknown as Prisma.InputJsonValue,
            impact: ev.impact as unknown as Prisma.InputJsonValue,
            impactHash,
            baseVersion,
            raisedById: actor.userId,
          },
        });
        await writeAudit(
          {
            organizationId: actor.organizationId,
            userId: actor.userId,
            entityType: "ChangeRequest",
            entityId: row.id,
            action: "CREATE",
            after: {
              project: projectKey,
              number,
              title: row.title,
              changes: ops.length,
              finishShiftWorkingDays: ev.impact.finish.shiftWorkingDays,
              newFinish: ev.impact.finish.after,
            },
          },
          tx
        );
        return { id: row.id, number };
      });
    } catch (e) {
      // Two requests raised at the same moment: take the next number.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002" && attempt < 3)
        continue;
      throw e;
    }
  }
}

async function findRequest(projectId: string, requestId: string) {
  const row = await prisma.changeRequest.findFirst({ where: { id: requestId, projectId } });
  // A foreign and a missing request look the same.
  if (!row) throw new ForbiddenError("Change request not found");
  return row;
}

function assertPending(status: string) {
  if (status !== "PENDING") throw new ChangeError("This request has already been decided.");
}

/** Raiser or Org Admin (project edit rights are still required for a refresh). */
function ownsRequest(actor: Actor, raisedById: string) {
  return actor.role === "ORG_ADMIN" || raisedById === actor.userId;
}

/**
 * Recomputes a pending request's impact against the plan as it is now and clears "Needs refresh". If the
 * changes can no longer be applied (an activity they touch was removed, or started) it stays marked and the
 * message says what to do.
 */
export async function refreshChangeRequest(actor: Actor, projectId: string, requestId: string) {
  const core = await raiseCore(actor, projectId);
  const req = await findRequest(core.c.project.id, requestId);
  assertPending(req.status);
  if (!ownsRequest(actor, req.raisedById))
    throw new ForbiddenError("Only the person who raised a request can refresh it.");
  const ops = parseOrExplain(req.operations);
  let ev: Evaluation;
  try {
    ev = await evaluate(actor, core, ops);
  } catch (e) {
    if (e instanceof ChangeOpError)
      throw new ChangeError(
        `${e.message} The request can no longer be applied as written: withdraw it and raise a new one.`
      );
    throw e;
  }
  const baseVersion = core.baseline!.version;
  await prisma.$transaction(async (tx) => {
    const done = await tx.changeRequest.updateMany({
      where: { id: req.id, status: "PENDING" },
      data: {
        impact: ev.impact as unknown as Prisma.InputJsonValue,
        impactHash: hashOf(baseVersion, ev.impact),
        baseVersion,
        needsRefresh: false,
        refreshedAt: new Date(),
      },
    });
    if (done.count !== 1) throw new ChangeError("This request has already been decided.");
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "ChangeRequest",
        entityId: req.id,
        action: "UPDATE",
        before: { baseVersion: req.baseVersion, needsRefresh: req.needsRefresh },
        after: {
          refreshed: true,
          baseVersion,
          newFinish: ev.impact.finish.after,
          finishShiftWorkingDays: ev.impact.finish.shiftWorkingDays,
        },
      },
      tx
    );
  });
}

export async function withdrawChangeRequest(actor: Actor, projectId: string, requestId: string) {
  const core = await loadCore(actor, projectId);
  const req = await findRequest(core.c.project.id, requestId);
  assertPending(req.status);
  if (!ownsRequest(actor, req.raisedById))
    throw new ForbiddenError("Only the person who raised a request can withdraw it.");
  await prisma.$transaction(async (tx) => {
    const done = await tx.changeRequest.updateMany({
      where: { id: req.id, status: "PENDING" },
      data: { status: "WITHDRAWN", decidedById: actor.userId, decidedAt: new Date() },
    });
    if (done.count !== 1) throw new ChangeError("This request has already been decided.");
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "ChangeRequest",
        entityId: req.id,
        action: "UPDATE",
        before: { status: "PENDING" },
        after: { status: "WITHDRAWN", number: req.number },
      },
      tx
    );
  });
}

// ---------------------------------------------------------------------------------------------
// Decide
// ---------------------------------------------------------------------------------------------

async function deciderOf(actor: Actor, core: Core, raisedById: string) {
  const [org, sponsors] = await Promise.all([
    prisma.organization.findUniqueOrThrow({
      where: { id: actor.organizationId },
      select: { allowChangeSelfApproval: true },
    }),
    sponsorUsers(core.c.project.id),
  ]);
  const isSponsor = sponsors.some((s) => s.linkedUserId === actor.userId);
  return deciderRule(actor, raisedById, isSponsor, org.allowChangeSelfApproval);
}

export async function rejectChangeRequest(
  actor: Actor,
  projectId: string,
  requestId: string,
  input: { comment: string }
) {
  const core = await loadCore(actor, projectId);
  const req = await findRequest(core.c.project.id, requestId);
  assertPending(req.status);
  // Rejecting your own request is withdrawing it, so the self-approval setting does not apply here.
  const rule = deciderRule(
    actor,
    req.raisedById,
    (await sponsorUsers(core.c.project.id)).some((s) => s.linkedUserId === actor.userId),
    false
  );
  if (!rule.allowed)
    throw new ForbiddenError(
      req.raisedById === actor.userId
        ? "You raised this request: withdraw it instead of rejecting it."
        : (rule.reason ?? "Not allowed")
    );
  const err = reasonError(input.comment);
  if (err) throw new ChangeError(`Say why the request is rejected. ${err}`);
  await prisma.$transaction(async (tx) => {
    const done = await tx.changeRequest.updateMany({
      where: { id: req.id, status: "PENDING" },
      data: {
        status: "REJECTED",
        decidedById: actor.userId,
        decidedAt: new Date(),
        decisionComment: input.comment.trim(),
      },
    });
    if (done.count !== 1) throw new ChangeError("This request has already been decided.");
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "ChangeRequest",
        entityId: req.id,
        action: "UPDATE",
        before: { status: "PENDING" },
        after: { status: "REJECTED", number: req.number, comment: input.comment.trim() },
      },
      tx
    );
  });
}

const newActivityId = () => `c${randomBytes(12).toString("hex")}`;

export async function approveChangeRequest(
  actor: Actor,
  projectId: string,
  requestId: string,
  input: {
    /** The hash of the impact the approver was shown. */
    impactHash: string;
    comment?: string;
    /** Required when the actor raised the request and the organization allows self-approval. */
    selfApprovalReason?: string;
    /** Required when the changed plan misses the requested finish date. */
    acknowledgementReason?: string;
  }
) {
  const core = await loadCore(actor, projectId);
  const req = await findRequest(core.c.project.id, requestId);
  assertPending(req.status);
  const rule = await deciderOf(actor, core, req.raisedById);
  if (!rule.allowed) throw new ForbiddenError(rule.reason ?? "Not allowed");
  if (req.needsRefresh)
    throw new ChangeNeedsRefreshError(
      "This request needs a refresh before it can be approved: ask the person who raised it to refresh it."
    );
  if (input.impactHash !== req.impactHash)
    throw new ChangeError("The request changed since you opened it. Review it again.");
  let justification: string | null = null;
  if (rule.needsJustification) {
    const err = reasonError(input.selfApprovalReason);
    if (err)
      throw new ChangeError(
        `You raised this request. Write why you are approving it yourself. ${err}`
      );
    justification = (input.selfApprovalReason as string).trim();
  }

  const markStale = () =>
    prisma.changeRequest.updateMany({
      where: { id: req.id, status: "PENDING" },
      data: { needsRefresh: true },
    });

  // Recompute everything on the server, with the real ids the new activities will get.
  const ids = new Map<string, string>();
  const idFor = (key: string) => {
    let v = ids.get(key);
    if (!v) ids.set(key, (v = newActivityId()));
    return v;
  };
  const ops = parseOrExplain(req.operations);
  let ev: Evaluation;
  try {
    ev = await evaluate(actor, core, ops, idFor);
  } catch (e) {
    if (e instanceof ChangeOpError) {
      await markStale();
      throw new ChangeNeedsRefreshError(
        `${e.message} The plan changed since this request was raised: refresh it, or withdraw it and raise a new one.`
      );
    }
    throw e;
  }
  if (
    core.baseline!.version !== req.baseVersion ||
    hashOf(req.baseVersion, ev.impact) !== req.impactHash
  ) {
    await markStale();
    throw new ChangeNeedsRefreshError(
      "The plan moved since this request was raised (another change, progress, or a new day). Ask the person who raised it to refresh it."
    );
  }

  failOnBlockersOf(ev.readiness);
  const ack = acknowledgementFrom(ev.readiness, ev.after, input.acknowledgementReason);

  // Everything the new baseline records, built from the changed plan before anything is written.
  const [risks, comms] = await Promise.all([
    prisma.risk.findMany({
      where: { projectId: core.c.project.id },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
    loadComms(actor, projectId),
  ]);
  const rowOf = new Map(core.acts.map((a) => [a.id, a]));
  const planActs = ev.plan.activities;
  const snapshot = assembleSnapshot({
    cur: ev.after,
    event:
      ev.event ??
      (core.c.project.eventStartDate && core.c.project.eventFinishDate
        ? {
            start: toDay(core.c.project.eventStartDate),
            finish: toDay(core.c.project.eventFinishDate),
          }
        : null),
    bufferPct: Number(core.c.project.bufferPct),
    weekendDays: core.c.calendar?.weekendDays ?? [],
    holidays: core.c.holidayDays,
    ack,
    acts: planActs.map((a) => ({
      id: a.id,
      wbsCode: a.wbsCode,
      name: a.name,
      parentId: a.parentId,
      workstreamId: a.workstreamId,
      isMilestone: a.isMilestone,
      isGate: a.isGate,
      ownerRole: a.ownerRole,
      assigneeId: rowOf.get(a.id)?.assigneeId ?? null,
      approverStakeholderId: ev.approvers.get(a.id) ?? null,
      startNoEarlierThan: a.startNoEarlierThan ?? null,
    })),
    plan: ev.plan,
    stakeholders: ev.stakeholders.map((s) => ({ id: s.id, name: s.name, roleTitle: s.roleTitle })),
    raci: ev.raciCells,
    risks,
    meetings: comms.meetings.map((m) => ({
      itemId: m.itemId,
      label: m.label,
      frequency: m.frequency,
      dates: m.dates,
    })),
  });
  const version = nextVersion(core.baselineRows);
  const reason = `Change request #${req.number}: ${req.title}`;
  const allIds = planActs.map((a) => a.id);
  const projectKey = core.c.project.id;
  const selfApproved = req.raisedById === actor.userId;

  try {
    await prisma.$transaction(async (tx) => {
      // Claim the request first: a concurrent approval, or a refresh flag set meanwhile, makes this fail.
      const claimed = await tx.changeRequest.updateMany({
        where: { id: req.id, projectId: projectKey, status: "PENDING", needsRefresh: false },
        data: {
          status: "APPROVED",
          decidedById: actor.userId,
          decidedAt: new Date(),
          decisionComment: input.comment?.trim() || null,
          selfApproved,
          selfApprovalReason: justification,
          acknowledgementReason: ack?.reason ?? null,
          resultingVersion: version,
        },
      });
      if (claimed.count !== 1)
        throw new ChangeNeedsRefreshError(
          "This request was decided or changed while you were approving it. Reload it."
        );

      const raciBefore = await tx.raciAssignment.count({ where: { projectId: projectKey } });
      // 0. The stakeholder register comes first: the activities, gate approvers and RACI refer to it.
      const g = ev.impact.governance;
      if (g.stakeholdersAdded + g.stakeholdersEdited + g.stakeholdersRemoved > 0) {
        const goneIds = ev.govRemoved.map((r) => r.id);
        if (goneIds.length)
          await tx.stakeholder.deleteMany({
            where: { projectId: projectKey, id: { in: goneIds } },
          });
        const isNew = new Set(ev.govAdded.map((a) => a.id));
        const isEdited = new Set(ev.govUpdated.map((u) => u.id));
        const base = Date.now();
        for (const [i, r] of ev.stakeholders.entries()) {
          if (!isNew.has(r.id) && !isEdited.has(r.id)) continue;
          // `quadrant` is derived here, as in the register's own save.
          const data = {
            name: r.name,
            roleTitle: r.roleTitle,
            isExternal: r.isExternal,
            power: r.power,
            interest: r.interest,
            attitude: r.attitude,
            concerns: r.concerns || null,
            engagementStrategy: r.engagementStrategy || null,
            quadrant: withQuadrant(r, ev.threshold).quadrant,
            linkedUserId: r.linkedUserId,
            contactEmail: r.contactEmail,
          };
          if (isNew.has(r.id))
            // Explicit, increasing timestamps keep the register's order.
            await tx.stakeholder.create({
              data: { ...data, id: r.id, projectId: projectKey, createdAt: new Date(base + i) },
            });
          else await tx.stakeholder.update({ where: { id: r.id }, data });
        }
        await writeAudit(
          {
            organizationId: actor.organizationId,
            userId: actor.userId,
            entityType: "StakeholderRegister",
            entityId: projectKey,
            action: "UPDATE",
            before: {
              count: core.c.stakeholders.length,
              names: core.c.stakeholders.map((s) => s.name),
            },
            after: {
              count: ev.stakeholders.length,
              names: ev.stakeholders.map((s) => s.name),
              via: `change request #${req.number}`,
              added: ev.govAdded.map((a) => a.name),
              edited: ev.govUpdated.map((u) => u.name),
              removed: ev.govRemoved.map((r) => r.name),
            },
          },
          tx
        );
      }

      // 1. Scope: remove, add, renumber, relink.
      if (ev.removedIds.length) {
        await tx.activity.updateMany({
          where: { projectId: projectKey, id: { in: ev.removedIds } },
          data: { parentId: null },
        });
        await tx.activity.deleteMany({
          where: { projectId: projectKey, id: { in: ev.removedIds } },
        });
      }
      for (const [i, a] of planActs.entries()) {
        const approver = ev.approvers.get(a.id) ?? null;
        if (rowOf.has(a.id))
          await tx.activity.update({
            where: { id: a.id },
            data: { wbsCode: a.wbsCode, order: i, approverStakeholderId: approver },
          });
        else
          await tx.activity.create({
            data: {
              id: a.id,
              projectId: projectKey,
              workstreamId: a.workstreamId,
              wbsCode: a.wbsCode,
              name: a.name,
              description: a.description || null,
              deliverable: a.deliverable || null,
              processGroup: a.processGroup,
              durationO: a.durationO,
              durationM: a.durationM,
              durationP: a.durationP,
              effortHours: a.effortHours,
              ownerRole: a.ownerRole || null,
              isMilestone: a.isMilestone,
              isGate: a.isGate,
              order: i,
              standardKey: null,
              approverStakeholderId: approver,
              eventDay: a.eventDay ?? null,
              finishBeforeEvent: !!a.finishBeforeEvent,
              heldToLastEventDay: !!a.heldToLastEventDay,
            },
          });
      }
      for (const a of planActs)
        if (a.parentId && !rowOf.has(a.id))
          await tx.activity.update({ where: { id: a.id }, data: { parentId: a.parentId } });
      await tx.dependency.deleteMany({ where: { projectId: projectKey } });
      const deps = planActs.flatMap((a) =>
        a.dependencies.map((d) => ({
          projectId: projectKey,
          successorId: a.id,
          predecessorId: d.predecessorId,
          type: d.type,
          lagDays: d.lagDays,
        }))
      );
      if (deps.length) await tx.dependency.createMany({ data: deps });

      // 2. The RACI, completed for what the request added.
      await tx.raciAssignment.deleteMany({ where: { projectId: projectKey } });
      if (ev.raciCells.length)
        await tx.raciAssignment.createMany({
          data: ev.raciCells.map((c) => ({ ...c, projectId: projectKey })),
        });
      if (g.raciChanges > 0 || g.stakeholdersRemoved > 0 || ev.impact.repairs.length > 0)
        await writeAudit(
          {
            organizationId: actor.organizationId,
            userId: actor.userId,
            entityType: "RaciMatrix",
            entityId: projectKey,
            action: "UPDATE",
            before: { assignments: raciBefore },
            after: {
              assignments: ev.raciCells.length,
              via: `change request #${req.number}`,
              changedByRequest: g.raciChanges,
            },
          },
          tx
        );

      // 2b. A moved event: the new dates, and the finish the plan is now measured against.
      if (ev.event) {
        await tx.project.update({
          where: { id: projectKey },
          data: {
            eventStartDate: new Date(`${ev.event.start}T00:00:00.000Z`),
            eventFinishDate: new Date(`${ev.event.finish}T00:00:00.000Z`),
            finishDate: new Date(`${ev.after.feasibility.requestedFinish}T00:00:00.000Z`),
          },
        });
        await writeAudit(
          {
            organizationId: actor.organizationId,
            userId: actor.userId,
            entityType: "ProjectTimeline",
            entityId: projectKey,
            action: "UPDATE",
            before: {
              eventStartDate: core.c.project.eventStartDate
                ? toDay(core.c.project.eventStartDate)
                : null,
              eventFinishDate: core.c.project.eventFinishDate
                ? toDay(core.c.project.eventFinishDate)
                : null,
            },
            after: {
              eventStartDate: ev.event.start,
              eventFinishDate: ev.event.finish,
              via: `change request #${req.number}`,
            },
          },
          tx
        );
      }

      // 3. The accepted plan's dates, then the new baseline version.
      await writePlanned(tx, allIds, ev.after.schedule);
      await recordBaseline(tx, {
        actor,
        projectId: projectKey,
        ids: allIds,
        schedule: ev.after.schedule,
        snapshot,
        version,
        reason,
        firstBaseline: false,
        previous: {
          version: core.baseline!.version,
          finish: core.baseline!.snapshot.window.projectedFinish,
        },
      });

      // 4. Everything else still waiting was computed against the plan as it was.
      const stale = await tx.changeRequest.updateMany({
        where: { projectId: projectKey, status: "PENDING", id: { not: req.id } },
        data: { needsRefresh: true },
      });

      await writeAudit(
        {
          organizationId: actor.organizationId,
          userId: actor.userId,
          entityType: "ChangeRequest",
          entityId: req.id,
          action: "UPDATE",
          before: { status: "PENDING" },
          after: {
            status: "APPROVED",
            number: req.number,
            baselineVersion: version,
            raisedBy: req.raisedById,
            activitiesAdded: ev.added.length,
            activitiesRemoved: ev.removedIds.length,
            newFinish: ev.impact.finish.after,
            finishShiftWorkingDays: ev.impact.finish.shiftWorkingDays,
            otherRequestsNeedRefresh: stale.count,
            autoFilled: ev.impact.repairs.length,
            governance: ev.impact.governance,
            comment: input.comment?.trim() || null,
          },
        },
        tx
      );
      if (selfApproved)
        await writeAudit(
          {
            organizationId: actor.organizationId,
            userId: actor.userId,
            entityType: "ChangeRequestSelfApproval",
            entityId: req.id,
            action: "CREATE",
            after: { number: req.number, justification },
          },
          tx
        );
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")
      throw new BaselineError("Another baseline was just saved. Reload and review it first.");
    throw e;
  }
  return { version };
}

function failOnBlockersOf(readiness: Readiness) {
  try {
    failOnBlockers(readiness);
  } catch (e) {
    if (e instanceof BaselineBlockedError)
      throw new BaselineBlockedError(
        `The change cannot be approved yet: ${readiness.blockers.length} thing${readiness.blockers.length === 1 ? "" : "s"} to fix.`,
        readiness
      );
    throw e;
  }
}

// ---------------------------------------------------------------------------------------------
// The sponsor must be able to open the project
// ---------------------------------------------------------------------------------------------

/**
 * Users linked to the Project Sponsor stakeholder who cannot open this project (not the owner, not an
 * Org Admin, not a project member): they could not see, let alone decide, a change request.
 */
async function sponsorsWithoutAccess(actor: Actor, core: Core) {
  const projectKey = core.c.project.id;
  const linked = [
    ...new Set(
      (await sponsorUsers(projectKey)).map((s) => s.linkedUserId).filter((v): v is string => !!v)
    ),
  ];
  if (linked.length === 0) return null;
  const [people, members] = await Promise.all([
    prisma.user.findMany({
      where: { id: { in: linked }, organizationId: actor.organizationId },
      select: { id: true, name: true, memberships: { select: { role: true } } },
    }),
    prisma.projectMember.findMany({
      where: { projectId: projectKey, userId: { in: linked } },
      select: { userId: true },
    }),
  ]);
  const member = new Set(members.map((m) => m.userId));
  const stuck = people.filter(
    (u) =>
      u.id !== core.c.project.ownerId &&
      !member.has(u.id) &&
      !u.memberships.some((m) => m.role === "ORG_ADMIN")
  );
  if (stuck.length === 0) return null;
  return {
    users: stuck.map((u) => ({ id: u.id, name: u.name })),
    canFix: hasProjectPermission(core.ctx, "project:manage_members"),
  };
}

/**
 * Adds every user linked to the Project Sponsor stakeholder who cannot open the project as a Viewer, so
 * they can see and decide change requests. Needs the right to manage the project's members.
 */
export async function addSponsorAsViewer(actor: Actor, projectId: string) {
  const core = await loadCore(actor, projectId);
  assertProjectPermission(core.ctx, "project:manage_members");
  const stuck = await sponsorsWithoutAccess(actor, core);
  if (!stuck) throw new ChangeError("The project sponsor can already open this project.");
  for (const u of stuck.users) await addMember(actor, core.c.project.id, u.id, "VIEWER");
  return { added: stuck.users.map((u) => u.name) };
}

// ---------------------------------------------------------------------------------------------
// The Changes tab
// ---------------------------------------------------------------------------------------------

export async function loadChangeControl(
  actor: Actor,
  projectId: string
): Promise<ChangeControlView> {
  const core = await loadCore(actor, projectId);
  const projectKey = core.c.project.id;
  const [rows, org, sponsors] = await Promise.all([
    prisma.changeRequest.findMany({
      where: { projectId: projectKey },
      orderBy: [{ number: "desc" }],
    }),
    prisma.organization.findUniqueOrThrow({
      where: { id: actor.organizationId },
      select: { allowChangeSelfApproval: true },
    }),
    sponsorUsers(projectKey),
  ]);
  const [stakeholderRows, raciView, orgUsers, sponsorWarning] = await Promise.all([
    prisma.stakeholder.findMany({
      where: { projectId: projectKey },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
    loadRaci(actor, projectKey),
    hasProjectPermission(core.ctx, "project:edit")
      ? prisma.user.findMany({
          where: { organizationId: actor.organizationId },
          select: { id: true, name: true, email: true },
          orderBy: { name: "asc" },
        })
      : Promise.resolve([]),
    sponsorsWithoutAccess(actor, core),
  ]);
  const raciCells = raciView.cells;
  const userIds = [
    ...new Set(rows.flatMap((r) => [r.raisedById, r.decidedById].filter((v): v is string => !!v))),
  ];
  const users = await prisma.user.findMany({
    where: { id: { in: userIds }, organizationId: actor.organizationId },
    select: { id: true, name: true },
  });
  const nameOf = new Map(users.map((u) => [u.id, u.name]));
  const isSponsor = sponsors.some((s) => s.linkedUserId === actor.userId);
  const canEdit = hasProjectPermission(core.ctx, "project:edit");
  const active = core.isTracking && !!core.baseline && core.status !== "CLOSED";

  const requests: ChangeRequestView[] = rows.map((r) => {
    const pending = r.status === "PENDING";
    const rule = deciderRule(actor, r.raisedById, isSponsor, org.allowChangeSelfApproval);
    const rejectRule = deciderRule(actor, r.raisedById, isSponsor, false);
    const mine = ownsRequest(actor, r.raisedById);
    const approveBlockedReason = !pending
      ? null
      : !rule.allowed
        ? rule.reason
        : r.needsRefresh
          ? "Needs a refresh by the person who raised it."
          : null;
    return {
      id: r.id,
      number: r.number,
      title: r.title,
      reason: r.reason,
      status: r.status,
      needsRefresh: pending && r.needsRefresh,
      baseVersion: r.baseVersion,
      raisedByName: nameOf.get(r.raisedById) ?? null,
      createdAt: r.createdAt.toISOString(),
      refreshedAt: r.refreshedAt?.toISOString() ?? null,
      decidedByName: r.decidedById ? (nameOf.get(r.decidedById) ?? null) : null,
      decidedAt: r.decidedAt?.toISOString() ?? null,
      decisionComment: r.decisionComment,
      selfApproved: r.selfApproved,
      selfApprovalReason: r.selfApprovalReason,
      acknowledgementReason: r.acknowledgementReason,
      resultingVersion: r.resultingVersion,
      operations: r.operations as ChangeOp[],
      impact: changeImpactSchema.parse(r.impact),
      impactHash: r.impactHash,
      can: {
        approve: pending && rule.allowed && !r.needsRefresh,
        reject: pending && rejectRule.allowed,
        withdraw: pending && mine,
        refresh: pending && mine && canEdit,
      },
      approveBlockedReason,
      needsSelfApprovalReason: pending && rule.allowed && rule.needsJustification,
    };
  });

  const plan = core.c.plan;
  const wsName = new Map(plan.workstreams.map((w) => [w.id, w.name]));
  const parents = new Set(plan.activities.map((a) => a.parentId).filter((v): v is string => !!v));
  const rowOf = new Map(core.acts.map((a) => [a.id, a]));
  const started = (id: string) => {
    const a = rowOf.get(id);
    return (
      !!a &&
      (a.status !== "NOT_STARTED" || a.percentComplete > 0 || !!a.actualStart || !!a.actualFinish)
    );
  };
  const removeBlock = (id: string): string | null => {
    const gone = descendantIds(plan, id);
    gone.add(id);
    for (const g of gone) {
      const a = plan.activities.find((x) => x.id === g)!;
      if (a.standardKey) return `"${a.name}" is a required PMBOK item.`;
      if (!parents.has(g) && started(g)) return `"${a.name}" has progress recorded.`;
    }
    return null;
  };
  const activities: ChangeFormActivity[] = plan.activities.map((a) => {
    const isLeaf = !parents.has(a.id);
    return {
      id: a.id,
      code: a.wbsCode,
      name: a.name,
      kind: !isLeaf ? "summary" : a.isGate ? "gate" : a.isMilestone ? "milestone" : "task",
      isLeaf,
      parentId: a.parentId,
      workstreamId: a.workstreamId,
      workstreamName: wsName.get(a.workstreamId) ?? "",
      removeBlockedReason: removeBlock(a.id),
      canHaveChildren: !a.isMilestone && !a.isGate && !(isLeaf && started(a.id)),
      approverStakeholderId: rowOf.get(a.id)?.approverStakeholderId ?? null,
      dependsOn: a.dependencies.map((d) => ({ ...d })),
    };
  });

  return {
    projectId: projectKey,
    active,
    baselineVersion: core.baseline?.version ?? null,
    canRaise: active && canEdit,
    raiseBlockedReason: !active
      ? "Change control starts once the project has a baseline. Until then, edit the plan in the wizard."
      : !canEdit
        ? "Only people who can edit the project can raise a change request."
        : null,
    allowSelfApproval: org.allowChangeSelfApproval,
    sponsorNames: sponsors.map((s) => s.name),
    sponsorWarning,
    requests,
    form: {
      workstreams: plan.workstreams.map((w) => ({ id: w.id, name: w.name })),
      activities,
      stakeholders: stakeholderRows.map((r) => ({
        id: r.id,
        name: r.name,
        roleTitle: r.roleTitle,
        isExternal: r.isExternal,
        power: r.power,
        interest: r.interest,
        attitude: r.attitude,
        concerns: r.concerns ?? "",
        engagementStrategy: r.engagementStrategy ?? "",
        linkedUserId: r.linkedUserId,
        contactEmail: r.contactEmail,
      })),
      raci: raciCells,
      users: orgUsers,
      event:
        core.c.project.eventStartDate && core.c.project.eventFinishDate
          ? {
              start: toDay(core.c.project.eventStartDate),
              finish: toDay(core.c.project.eventFinishDate),
              label: isEventProjectType(core.c.project.type) ? "event" : "go-live / deadline date",
            }
          : null,
      today: core.today,
    },
  };
}
