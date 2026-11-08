import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { forOrg } from "@/lib/db/tenant";
import { writeAudit } from "@/lib/audit/audit";
import {
  assertOrgPermission,
  assertProjectPermission,
  ForbiddenError,
} from "@/lib/auth/permissions";
import { loadProjectAccess } from "@/server/projects";
import type { Actor } from "@/server/accounts";
import { CURRENCIES, PM_POSITIONS, PROJECT_SCALES, PROJECT_TYPES } from "@/lib/plan/project-types";
import { hasErrors, renumber, validatePlan, isNewId } from "@/lib/plan/ops";
import { STANDARD_KEYS } from "@/lib/plan/standard";
import { reduceTransitive } from "@/lib/plan/reduce";
import { cleanUpStandardItems } from "@/lib/plan/cleanup";
import { syncExecutionActivities } from "@/lib/plan/execution";
import { bulkSetParents, bulkUpdateActivities, type ActivityWrite } from "@/server/plan-write";
import { planSchema, type Plan } from "@/lib/plan/types";
import { buildContext } from "@/lib/ai/capabilities/context";
import {
  clarifyingQuestions,
  generateWBS,
  regenerateSection,
  type CallMeta,
  type SectionRequest,
} from "@/lib/ai/capabilities/wizard";
import type { ProviderId } from "@/lib/ai/types";

export const WIZARD_STEPS = 7;

// ---------------- Step 1: intake ----------------

export const intakeSchema = z.object({
  name: z.string().trim().min(1, "Give the project a name").max(200),
  description: z
    .string()
    .trim()
    .min(10, "Describe what you want to achieve (at least a sentence)")
    .max(10_000),
  type: z.enum(PROJECT_TYPES),
  customType: z.string().trim().max(120).nullable().optional(),
  departmentUnit: z.string().trim().max(160).nullable().optional(),
  budgetAmount: z.number().min(0).max(1e12).nullable().optional(),
  currency: z.enum(CURRENCIES).or(z.string().regex(/^[A-Z]{3}$/)),
  scale: z.enum(PROJECT_SCALES),
  teamSize: z.number().int().min(1).max(100_000).nullable().optional(),
  constraints: z.string().trim().max(5000).nullable().optional(),
  deliverables: z.string().trim().max(5000).nullable().optional(),
  pmPosition: z.enum(PM_POSITIONS),
});
export type IntakeInput = z.infer<typeof intakeSchema>;

/** Autosave accepts partial drafts: only the fields present are validated and written. */
export const intakeDraftSchema = intakeSchema.partial();

/** Creates the draft project from Step 1. */
export async function createProjectFromIntake(actor: Actor, input: IntakeInput) {
  assertOrgPermission(actor.role, "project:create");
  const d = intakeSchema.parse(input);
  const db = forOrg(actor.organizationId);
  const calendar = await db.calendar.findFirst({ orderBy: { createdAt: "asc" } });
  const project = await db.project.create({
    data: {
      organizationId: actor.organizationId,
      ownerId: actor.userId,
      name: d.name,
      description: d.description,
      type: d.type,
      customType: d.type === "CUSTOM" ? (d.customType ?? null) : null,
      departmentUnit: d.departmentUnit ?? null,
      budgetAmount: d.budgetAmount ?? null,
      currency: d.currency,
      scale: d.scale,
      teamSize: d.teamSize ?? null,
      constraints: d.constraints ?? null,
      deliverables: d.deliverables ?? null,
      pmPosition: d.pmPosition,
      status: "DRAFT",
      wizardStep: 1,
      calendarId: calendar?.id ?? null,
    },
  });
  await prisma.projectMember.create({
    data: { projectId: project.id, userId: actor.userId, role: "OWNER" },
  });
  await writeAudit({
    organizationId: actor.organizationId,
    userId: actor.userId,
    entityType: "Project",
    entityId: project.id,
    action: "CREATE",
    after: project,
  });
  return project;
}

/** Wizard edits are only allowed while the project is still being planned, never after baselining. */
export async function loadEditable(actor: Actor, projectId: string) {
  const { project, ctx } = await loadProjectAccess(actor, projectId);
  assertProjectPermission(ctx, "project:edit");
  if (project.status !== "DRAFT" && project.status !== "PLANNING") {
    throw new ForbiddenError("This project is baselined; the wizard can no longer change it.");
  }
  return project;
}

export async function saveIntake(
  actor: Actor,
  projectId: string,
  input: z.infer<typeof intakeDraftSchema>
) {
  const project = await loadEditable(actor, projectId);
  const d = intakeDraftSchema.parse(input);
  const data: Prisma.ProjectUpdateInput = {};
  if (d.name !== undefined) data.name = d.name;
  if (d.description !== undefined) data.description = d.description;
  if (d.type !== undefined) {
    data.type = d.type;
    data.customType = d.type === "CUSTOM" ? (d.customType ?? project.customType) : null;
  } else if (d.customType !== undefined && project.type === "CUSTOM")
    data.customType = d.customType;
  if (d.departmentUnit !== undefined) data.departmentUnit = d.departmentUnit;
  if (d.budgetAmount !== undefined) data.budgetAmount = d.budgetAmount;
  if (d.currency !== undefined) data.currency = d.currency;
  if (d.scale !== undefined) data.scale = d.scale;
  if (d.teamSize !== undefined) data.teamSize = d.teamSize;
  if (d.constraints !== undefined) data.constraints = d.constraints;
  if (d.deliverables !== undefined) data.deliverables = d.deliverables;
  if (d.pmPosition !== undefined) data.pmPosition = d.pmPosition;
  if (Object.keys(data).length === 0) return project;
  const updated = await prisma.project.update({ where: { id: project.id }, data });
  await writeAudit({
    organizationId: actor.organizationId,
    userId: actor.userId,
    entityType: "Project",
    entityId: project.id,
    action: "UPDATE",
    before: pick(project, Object.keys(data)),
    after: pick(updated, Object.keys(data)),
  });
  return updated;
}

function pick(obj: object, keys: string[]) {
  const o = obj as Record<string, unknown>;
  return Object.fromEntries(keys.map((k) => [k, o[k]]));
}

export async function setWizardStep(actor: Actor, projectId: string, step: number) {
  const project = await loadEditable(actor, projectId);
  const s = z.number().int().min(1).max(WIZARD_STEPS).parse(step);
  // Never move backwards in recorded progress: Back/Next is navigation, the high-water mark is what resume uses.
  if (s <= project.wizardStep) return project;
  return prisma.project.update({
    where: { id: project.id },
    data: { wizardStep: s, status: s >= 3 ? "PLANNING" : "DRAFT" },
  });
}

export async function loadWizard(actor: Actor, projectId: string) {
  const { project, ctx } = await loadProjectAccess(actor, projectId);
  assertProjectPermission(ctx, "project:view");
  const answers = await prisma.intakeAnswer.findMany({
    where: { projectId },
    orderBy: { order: "asc" },
  });
  return {
    project,
    answers,
    canEdit:
      ctx.orgRole === "ORG_ADMIN" ||
      ["OWNER", "EDITOR"].includes(String(ctx.projectRole)) ||
      !!ctx.isOwner,
  };
}

// ---------------- Step 2: clarifying questions ----------------

export async function ctxFor(projectId: string, organizationId: string) {
  const project = await prisma.project.findFirstOrThrow({
    where: { id: projectId, organizationId },
  });
  const answers = await prisma.intakeAnswer.findMany({
    where: { projectId },
    orderBy: { order: "asc" },
  });
  return { project, ai: buildContext(project, answers) };
}

export function callMeta(actor: Actor, projectId: string, extra: Partial<CallMeta> = {}): CallMeta {
  return { organizationId: actor.organizationId, userId: actor.userId, projectId, ...extra };
}

/** Generates (or regenerates) the clarifying questions. Existing answers are replaced. */
export async function generateQuestions(
  actor: Actor,
  projectId: string,
  extra: Partial<CallMeta> = {}
) {
  await loadEditable(actor, projectId);
  const { ai } = await ctxFor(projectId, actor.organizationId);
  const result = await clarifyingQuestions(ai, callMeta(actor, projectId, extra));
  await prisma.$transaction([
    prisma.intakeAnswer.deleteMany({ where: { projectId } }),
    prisma.intakeAnswer.createMany({
      data: result.questions.map((q, i) => ({
        projectId,
        question: q.question,
        rationale: q.rationale,
        options: q.options ?? undefined,
        order: i,
      })),
    }),
  ]);
  return { source: result.source, notice: result.notice ?? null };
}

export const answersSchema = z.array(
  z.object({
    id: z.string().min(1).max(100),
    answer: z.string().trim().max(2000).nullable(),
    skipped: z.boolean(),
  })
);

export async function saveAnswers(
  actor: Actor,
  projectId: string,
  input: z.infer<typeof answersSchema>
) {
  await loadEditable(actor, projectId);
  const rows = answersSchema.parse(input);
  // Only touch answers that belong to THIS project: a foreign id is silently ignored.
  const mine = new Set(
    (await prisma.intakeAnswer.findMany({ where: { projectId }, select: { id: true } })).map(
      (r) => r.id
    )
  );
  await prisma.$transaction(
    rows
      .filter((r) => mine.has(r.id))
      .map((r) =>
        prisma.intakeAnswer.update({
          where: { id: r.id },
          data: { answer: r.skipped ? null : r.answer, skipped: r.skipped },
        })
      )
  );
}

// ---------------- Step 3: plan load / save ----------------

export async function loadPlan(actor: Actor, projectId: string): Promise<Plan> {
  const { project, ctx } = await loadProjectAccess(actor, projectId);
  assertProjectPermission(ctx, "project:view");
  const [workstreams, activities] = await Promise.all([
    prisma.workstream.findMany({
      where: { projectId: project.id },
      orderBy: [{ order: "asc" }, { createdAt: "asc" }],
    }),
    prisma.activity.findMany({
      where: { projectId: project.id },
      orderBy: [{ order: "asc" }, { createdAt: "asc" }],
      include: { predecessors: true },
    }),
  ]);
  return planFromRows(workstreams, activities);
}

type WorkstreamRow = { id: string; name: string; description: string | null };
type ActivityRow = Prisma.ActivityGetPayload<{ include: { predecessors: true } }>;

/** The plan model from database rows (activities with their predecessors, in plan order). Pure. */
export function planFromRows(
  workstreams: readonly WorkstreamRow[],
  activities: readonly ActivityRow[]
): Plan {
  return {
    workstreams: workstreams.map((w) => ({
      id: w.id,
      name: w.name,
      description: w.description ?? "",
    })),
    activities: activities.map((a) => ({
      id: a.id,
      workstreamId: a.workstreamId ?? "",
      parentId: a.parentId,
      wbsCode: a.wbsCode,
      name: a.name,
      description: a.description ?? "",
      deliverable: a.deliverable ?? "",
      processGroup: a.processGroup,
      durationO: Number(a.durationO ?? 0),
      durationM: Number(a.durationM ?? 0),
      durationP: Number(a.durationP ?? 0),
      effortHours: a.effortHours != null ? Number(a.effortHours) : null,
      ownerRole: a.ownerRole ?? "",
      isMilestone: a.isMilestone,
      isGate: a.isGate,
      standardKey: a.standardKey,
      startNoEarlierThan: a.startNoEarlierThan
        ? a.startNoEarlierThan.toISOString().slice(0, 10)
        : null,
      eventDay: a.eventDay,
      finishBeforeEvent: a.finishBeforeEvent,
      heldToLastEventDay: a.heldToLastEventDay,
      dependencies: a.predecessors.map((d) => ({
        predecessorId: d.predecessorId,
        type: d.type,
        lagDays: d.lagDays,
      })),
    })),
  };
}

export class PlanValidationError extends Error {
  constructor(public readonly issues: { code: string; message: string }[]) {
    super(issues.map((i) => i.message).join("; "));
    this.name = "PlanValidationError";
  }
}

/**
 * Replaces the project's plan with the editor's version, transactionally.
 *
 * Security: ids in the payload are untrusted. Existing ids must already belong
 * to THIS project (a foreign id is rejected); `new-` ids are given fresh DB ids
 * server-side. Standard PMBOK keys are preserved from the database, never
 * trusted from the client. The plan is fully re-validated (including cycles).
 */
export async function savePlan(
  actor: Actor,
  projectId: string,
  input: Plan,
  opts: {
    audit?: boolean;
    /** Only the server's own event-day sync sets this: the payload's `eventDay` values are then kept and stored. */
    trustEventDays?: boolean;
  } = {}
) {
  const project = await loadEditable(actor, projectId);
  const parsed = planSchema.safeParse(input);
  if (!parsed.success)
    throw new PlanValidationError(
      parsed.error.issues
        .slice(0, 5)
        .map((i) => ({ code: "SCHEMA", message: `${i.path.join(".")}: ${i.message}` }))
    );
  const plan = renumber(parsed.data);

  const [dbWs, dbAct] = await Promise.all([
    prisma.workstream.findMany({ where: { projectId }, select: { id: true } }),
    prisma.activity.findMany({
      where: { projectId },
      select: { id: true, standardKey: true, name: true, eventDay: true },
    }),
  ]);
  const ownWs = new Set(dbWs.map((w) => w.id));
  const ownAct = new Map(dbAct.map((a) => [a.id, a]));
  for (const w of plan.workstreams)
    if (!isNewId(w.id) && !ownWs.has(w.id)) throw new ForbiddenError("Workstream not found");
  for (const a of plan.activities)
    if (!isNewId(a.id) && !ownAct.has(a.id)) throw new ForbiddenError("Activity not found");

  // The client cannot invent or strip standard keys: existing rows keep the DB value, new rows get none.
  const trusted: Plan = {
    workstreams: plan.workstreams,
    activities: plan.activities.map((a) => ({
      ...a,
      standardKey: ownAct.get(a.id)?.standardKey ?? null,
      // Like the standard key, the event day belongs to the server: the client cannot give or take one.
      eventDay: opts.trustEventDays ? (a.eventDay ?? null) : (ownAct.get(a.id)?.eventDay ?? null),
    })),
  };
  // Every standard item that exists in the DB must still be present (it cannot be deleted from the editor).
  const keptIds = new Set(trusted.activities.map((a) => a.id));
  const lost = dbAct.find((a) => a.standardKey && !keptIds.has(a.id));
  if (lost)
    throw new PlanValidationError([
      {
        code: "STANDARD_DELETED",
        message: `"${lost.name}" is a required PMBOK item and cannot be deleted.`,
      },
    ]);

  // Every PMBOK standard item must be present. Keys come from the database (never the client), so a
  // project whose plan lacks them cannot be "completed" by posting a plan through the API.
  const issues = validatePlan(trusted, STANDARD_KEYS);
  if (hasErrors(issues))
    throw new PlanValidationError(issues.filter((i) => i.severity === "error"));

  await prisma.$transaction(async (tx) => {
    // Delete rows that vanished; dependencies cascade with their activities.
    const wsKeep = new Set(trusted.workstreams.filter((w) => !isNewId(w.id)).map((w) => w.id));
    const actKeep = new Set(trusted.activities.filter((a) => !isNewId(a.id)).map((a) => a.id));
    await tx.activity.updateMany({ where: { projectId }, data: { parentId: null } });
    await tx.activity.deleteMany({ where: { projectId, id: { notIn: [...actKeep] } } });
    await tx.workstream.deleteMany({ where: { projectId, id: { notIn: [...wsKeep] } } });

    // Workstreams: upsert in order.
    const wsId = new Map<string, string>();
    for (const [i, w] of trusted.workstreams.entries()) {
      if (isNewId(w.id)) {
        const c = await tx.workstream.create({
          data: { projectId, name: w.name, description: w.description || null, order: i },
        });
        wsId.set(w.id, c.id);
      } else {
        await tx.workstream.update({
          where: { id: w.id },
          data: { name: w.name, description: w.description || null, order: i },
        });
        wsId.set(w.id, w.id);
      }
    }
    // Activities: written in bulk (create the new ones, update the existing ones), then parents and dependencies.
    const actId = new Map<string, string>();
    const writes: { a: (typeof trusted.activities)[number]; w: ActivityWrite }[] = [];
    for (const [i, a] of trusted.activities.entries()) {
      const id = isNewId(a.id) ? randomUUID() : a.id;
      actId.set(a.id, id);
      writes.push({
        a,
        w: {
          id,
          workstreamId: wsId.get(a.workstreamId)!,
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
          ...(opts.trustEventDays ? { eventDay: a.eventDay ?? null } : {}),
          // A plan decision ("as late as possible"): a payload that leaves it out leaves the stored value alone.
          finishBeforeEvent: a.finishBeforeEvent,
          heldToLastEventDay: a.heldToLastEventDay,
          // Left out of the payload = leave the stored constraint alone; null = remove it.
          startNoEarlierThan:
            a.startNoEarlierThan === undefined ? undefined : a.startNoEarlierThan || null,
        },
      });
    }
    const created = writes.filter(({ a }) => isNewId(a.id));
    if (created.length)
      await tx.activity.createMany({
        data: created.map(({ w }) => ({
          id: w.id,
          projectId,
          workstreamId: w.workstreamId,
          wbsCode: w.wbsCode,
          name: w.name,
          description: w.description,
          deliverable: w.deliverable,
          processGroup: w.processGroup as never,
          durationO: w.durationO,
          durationM: w.durationM,
          durationP: w.durationP,
          effortHours: w.effortHours,
          ownerRole: w.ownerRole,
          isMilestone: w.isMilestone,
          isGate: w.isGate,
          order: w.order,
          standardKey: null,
          eventDay: w.eventDay ?? null,
          finishBeforeEvent: w.finishBeforeEvent ?? false,
          heldToLastEventDay: w.heldToLastEventDay ?? false,
          startNoEarlierThan: w.startNoEarlierThan
            ? new Date(`${w.startNoEarlierThan}T00:00:00.000Z`)
            : null,
        })),
      });
    await bulkUpdateActivities(
      tx,
      projectId,
      writes.filter(({ a }) => !isNewId(a.id)).map(({ w }) => w)
    );
    await bulkSetParents(
      tx,
      projectId,
      trusted.activities
        .filter((a) => a.parentId)
        .map((a) => ({ id: actId.get(a.id)!, parentId: actId.get(a.parentId!)! }))
    );
    await tx.dependency.deleteMany({ where: { projectId } });
    const deps = trusted.activities.flatMap((a) =>
      a.dependencies.map((d) => ({
        projectId,
        successorId: actId.get(a.id)!,
        predecessorId: actId.get(d.predecessorId)!,
        type: d.type,
        lagDays: d.lagDays,
      }))
    );
    if (deps.length) await tx.dependency.createMany({ data: deps });
    if (opts.audit !== false) {
      await writeAudit(
        {
          organizationId: actor.organizationId,
          userId: actor.userId,
          entityType: "Plan",
          entityId: project.id,
          action: "UPDATE",
          before: { activities: dbAct.length, workstreams: dbWs.length },
          after: { activities: trusted.activities.length, workstreams: trusted.workstreams.length },
        },
        tx
      );
    }
  });
  return loadPlan(actor, projectId);
}

/**
 * "Clean up standard items": merges duplicate PMBOK items and gates and removes the separate "Project Management"
 * workstream that older plans have (see `cleanUpStandardItems`). Only while the plan can still be edited: a baselined plan is
 * changed through a change request. The plan is saved through `savePlan`, so every plan check still applies.
 */
export async function cleanUpPlanStandardItems(actor: Actor, projectId: string) {
  const project = await loadEditable(actor, projectId);
  const before = await loadPlan(actor, projectId);
  const result = cleanUpStandardItems(before);
  if (!result.changed)
    return { changed: false, plan: before, merged: [], moved: [], removedWorkstreams: [] };
  const saved = await savePlan(actor, projectId, result.plan, { audit: false });
  await writeAudit({
    organizationId: actor.organizationId,
    userId: actor.userId,
    entityType: "PlanCleanup",
    entityId: project.id,
    action: "UPDATE",
    before: { activities: before.activities.length, workstreams: before.workstreams.length },
    after: {
      activities: result.plan.activities.length,
      workstreams: result.plan.workstreams.length,
      merged: result.merged,
      moved: result.moved,
      removedWorkstreams: result.removedWorkstreams,
    },
  });
  return {
    changed: true,
    plan: saved,
    merged: result.merged,
    moved: result.moved,
    removedWorkstreams: result.removedWorkstreams,
  };
}

// ---------------- AI generation of the plan ----------------

export interface GenerateOptions {
  override?: { providerId: ProviderId; model?: string } | null;
  onProgress?: (m: string) => void;
  signal?: AbortSignal;
}

/** Generates the WBS and stores it (replacing any previous draft plan). */
export async function generatePlan(actor: Actor, projectId: string, opts: GenerateOptions = {}) {
  await loadEditable(actor, projectId);
  const { ai } = await ctxFor(projectId, actor.organizationId);
  opts.onProgress?.("Generating workstreams and activities...");
  const res = await generateWBS(ai, callMeta(actor, projectId, opts));
  opts.onProgress?.("Saving the plan...");
  await replacePlanWith(actor, projectId, res.plan);
  return { source: res.source, notice: res.notice ?? null, repairs: res.repairs };
}

/**
 * Wipes the stored plan and saves `plan` fresh (used for first generation and for a template). Returns the database id of
 * every saved workstream and activity by the id it had in `plan`, so rows that refer to them (RACI, risks) can be written.
 */
export async function replacePlanWith(
  actor: Actor,
  projectId: string,
  plan: Plan
): Promise<SavedIds> {
  await prisma.$transaction([
    prisma.dependency.deleteMany({ where: { projectId } }),
    prisma.activity.updateMany({ where: { projectId }, data: { parentId: null } }),
    prisma.activity.deleteMany({ where: { projectId } }),
    prisma.workstream.deleteMany({ where: { projectId } }),
  ]);
  // Standard keys come from the generated plan itself here (server-built, not client input).
  return savePlanTrusted(actor, projectId, plan);
}

export interface SavedIds {
  workstreams: Map<string, string>;
  activities: Map<string, string>;
}

async function savePlanTrusted(actor: Actor, projectId: string, plan: Plan): Promise<SavedIds> {
  // A plan built by a model or a template is tidied: a link that only repeats what other links already say is dropped
  // (no date moves). A plan a person edits is never reduced: a link they chose stays.
  // The execution days a model wrote ("Execute Day 1", "Execute Day 2") are recognised and kept consecutive, not chained.
  const p = renumber(reduceTransitive(syncExecutionActivities(plan, null).plan).plan);
  const issues = validatePlan(p, STANDARD_KEYS);
  if (hasErrors(issues))
    throw new PlanValidationError(issues.filter((i) => i.severity === "error"));
  const saved: SavedIds = { workstreams: new Map(), activities: new Map() };
  await prisma.$transaction(async (tx) => {
    const wsId = new Map<string, string>();
    saved.workstreams = wsId;
    for (const [i, w] of p.workstreams.entries()) {
      const c = await tx.workstream.create({
        data: { projectId, name: w.name, description: w.description || null, order: i },
      });
      wsId.set(w.id, c.id);
    }
    const actId = new Map<string, string>();
    saved.activities = actId;
    for (const [i, a] of p.activities.entries()) {
      const c = await tx.activity.create({
        data: {
          projectId,
          workstreamId: wsId.get(a.workstreamId)!,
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
          standardKey: a.standardKey,
          eventDay: a.eventDay ?? null,
          finishBeforeEvent: !!a.finishBeforeEvent,
          heldToLastEventDay: !!a.heldToLastEventDay,
          order: i,
        },
      });
      actId.set(a.id, c.id);
    }
    for (const a of p.activities)
      if (a.parentId)
        await tx.activity.update({
          where: { id: actId.get(a.id)! },
          data: { parentId: actId.get(a.parentId)! },
        });
    const deps = p.activities.flatMap((a) =>
      a.dependencies.map((d) => ({
        projectId,
        successorId: actId.get(a.id)!,
        predecessorId: actId.get(d.predecessorId)!,
        type: d.type,
        lagDays: d.lagDays,
      }))
    );
    if (deps.length) await tx.dependency.createMany({ data: deps });
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "Plan",
        entityId: projectId,
        action: "UPDATE",
        after: {
          generated: true,
          activities: p.activities.length,
          workstreams: p.workstreams.length,
        },
      },
      tx
    );
  });
  return saved;
}

/** "Regenerate this stream" / "Ask AI to add activities for X". Saves and returns the merged plan. */
export async function regeneratePlanSection(
  actor: Actor,
  projectId: string,
  req: SectionRequest,
  opts: GenerateOptions = {}
) {
  await loadEditable(actor, projectId);
  const { ai } = await ctxFor(projectId, actor.organizationId);
  const current = await loadPlan(actor, projectId);
  const res = await regenerateSection(ai, current, req, callMeta(actor, projectId, opts));
  if (res.source === "ai") await savePlan(actor, projectId, res.plan);
  return {
    source: res.source,
    notice: res.notice ?? null,
    repairs: res.repairs,
    plan: await loadPlan(actor, projectId),
  };
}
