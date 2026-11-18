import "server-only";
import { prisma } from "@/lib/db/prisma";
import { writeAudit } from "@/lib/audit/audit";
import {
  assertProjectPermission,
  ForbiddenError,
  hasProjectPermission,
} from "@/lib/auth/permissions";
import { loadProjectAccess } from "@/server/projects";
import { loadEditable } from "@/server/wizard";
import { loadSchedulingWindow } from "@/server/schedule";
import { buildContext } from "@/lib/ai/capabilities/context";
import {
  generateCommPlan,
  generateRACI,
  generateRisks,
} from "@/lib/ai/capabilities/raci-risks-comms";
import type { CallMeta } from "@/lib/ai/capabilities/wizard";
import type { ProviderId } from "@/lib/ai/types";
import { quadrantFor, roleKey } from "@/lib/stakeholders/model";
import { alignOwnerRoles } from "@/server/owner-roles";
import {
  PROJECT_MANAGER_NAME,
  completeRaci,
  dedupeCells,
  raciListSchema,
  validateRaci,
  type RaciCell,
  type RaciWorkItem,
} from "@/lib/raci/model";
import {
  MAX_RISKS,
  dedupeRisksByTitle,
  isNewRiskId,
  riskListSchema,
  withScore,
  type RiskRow,
  type RiskRowInput,
} from "@/lib/risks/model";
import { commListSchema, isNewCommId, meetingDates, type CommRowInput } from "@/lib/comms/model";
import { MIN_RISKS_PER_WORKSTREAM } from "@/lib/risks/from-ai";
import type { Day } from "@/lib/scheduler";
import type { Actor } from "@/server/accounts";

/**
 * Step 7 review data: the RACI matrix, the risk register and the communication plan.
 *
 * Same rules as the stakeholder register and the plan editor. Every id in a payload is untrusted and
 * must belong to THIS project; edits need edit rights and a DRAFT or PLANNING project (`loadEditable`);
 * every save is audited; scores are computed here and never taken from the client. Generation only
 * ADDS what is missing unless the caller explicitly asks to replace, so the user's edits are never
 * overwritten by accident. Saving incomplete data is allowed (a draft can have RACI gaps): the
 * violations are returned and shown, and the baseline step will block on them.
 */
export class GovernanceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GovernanceError";
  }
}

export interface GenerateOptions {
  /** Replace what is there instead of filling the gaps. */
  replace?: boolean;
  override?: { providerId: ProviderId; model?: string } | null;
  onProgress?: (m: string) => void;
  signal?: AbortSignal;
}

const ORDER = [{ createdAt: "asc" }, { id: "asc" }] as const;

async function thresholdOf(organizationId: string) {
  return (
    await prisma.organization.findUniqueOrThrow({
      where: { id: organizationId },
      select: { quadrantThreshold: true },
    })
  ).quadrantThreshold;
}

async function viewAccess(actor: Actor, projectId: string) {
  const { project, ctx } = await loadProjectAccess(actor, projectId);
  assertProjectPermission(ctx, "project:view");
  const editable = project.status === "DRAFT" || project.status === "PLANNING";
  return { project, canEdit: hasProjectPermission(ctx, "project:edit") && editable };
}

function metaFor(actor: Actor, projectId: string, o: GenerateOptions): CallMeta {
  return {
    organizationId: actor.organizationId,
    userId: actor.userId,
    projectId,
    override: o.override ?? null,
    signal: o.signal,
    onProgress: o.onProgress,
  };
}

async function aiContext(
  projectId: string,
  project: Parameters<typeof buildContext>[0],
  threshold: number
) {
  const answers = await prisma.intakeAnswer.findMany({
    where: { projectId },
    orderBy: { order: "asc" },
  });
  return buildContext(project, answers, { highThreshold: threshold });
}

async function stakeholdersOf(projectId: string, threshold: number) {
  const rows = await prisma.stakeholder.findMany({ where: { projectId }, orderBy: [...ORDER] });
  return rows.map((s) => ({
    id: s.id,
    name: s.name,
    roleTitle: s.roleTitle,
    isExternal: s.isExternal,
    power: s.power,
    interest: s.interest,
    attitude: s.attitude,
    concerns: s.concerns ?? "",
    quadrant: quadrantFor(s.power, s.interest, threshold),
  }));
}

/** The work a RACI covers: leaf activities and gates, in plan order, never group rows. */
async function raciItems(projectId: string) {
  const [workstreams, activities] = await Promise.all([
    prisma.workstream.findMany({
      where: { projectId },
      orderBy: [{ order: "asc" }, { createdAt: "asc" }],
    }),
    prisma.activity.findMany({
      where: { projectId },
      orderBy: [{ order: "asc" }, { createdAt: "asc" }],
    }),
  ]);
  const parents = new Set(activities.map((a) => a.parentId).filter((v): v is string => !!v));
  const wsName = new Map(workstreams.map((w) => [w.id, w.name]));
  const wsOrder = new Map(workstreams.map((w, i) => [w.id, i]));
  const items = activities
    .filter((a) => !parents.has(a.id))
    .map((a) => ({
      id: a.id,
      wbsCode: a.wbsCode,
      name: a.name,
      ownerRole: a.ownerRole ?? "",
      isGate: a.isGate,
      standardKey: a.standardKey,
      approverStakeholderId: a.approverStakeholderId,
      eventDay: a.eventDay,
      workstreamId: a.workstreamId ?? "",
      workstreamName: wsName.get(a.workstreamId ?? "") ?? "",
      _w: wsOrder.get(a.workstreamId ?? "") ?? 9999,
    }))
    .sort((x, y) => x._w - y._w)
    .map(({ _w, ...rest }) => {
      void _w;
      return rest;
    });
  return { items, workstreams, allActivityIds: new Set(activities.map((a) => a.id)) };
}

// =============================================================================================
// RACI
// =============================================================================================

export async function loadRaci(actor: Actor, projectId: string) {
  const { project, canEdit } = await viewAccess(actor, projectId);
  const threshold = await thresholdOf(actor.organizationId);
  const [{ items }, stakeholders, cells] = await Promise.all([
    raciItems(project.id),
    stakeholdersOf(project.id, threshold),
    prisma.raciAssignment.findMany({ where: { projectId: project.id }, orderBy: [...ORDER] }),
  ]);
  const list: RaciCell[] = cells.map((c) => ({
    activityId: c.activityId,
    stakeholderId: c.stakeholderId,
    role: c.role,
  }));
  return {
    activities: items,
    stakeholders: stakeholders.map((s) => ({
      id: s.id,
      name: s.name,
      roleTitle: s.roleTitle,
      quadrant: s.quadrant,
    })),
    cells: list,
    violations: validateRaci(items, list),
    canEdit,
  };
}

async function syncRaci(actor: Actor, projectId: string, input: unknown, via?: string) {
  const parsed = raciListSchema.safeParse(input);
  if (!parsed.success)
    throw new GovernanceError(parsed.error.issues[0]?.message ?? "Invalid RACI matrix");
  const cells = parsed.data;
  if (dedupeCells(cells).length !== cells.length)
    throw new GovernanceError("A person can have only one role on an activity.");
  const [acts, sts] = await Promise.all([
    prisma.activity.findMany({ where: { projectId }, select: { id: true } }),
    prisma.stakeholder.findMany({ where: { projectId }, select: { id: true } }),
  ]);
  const okAct = new Set(acts.map((a) => a.id));
  const okSt = new Set(sts.map((s) => s.id));
  // A foreign or missing id is the same to the caller.
  for (const c of cells)
    if (!okAct.has(c.activityId) || !okSt.has(c.stakeholderId))
      throw new ForbiddenError("Activity or stakeholder not found");
  const before = await prisma.raciAssignment.count({ where: { projectId } });
  await prisma.$transaction(async (tx) => {
    await tx.raciAssignment.deleteMany({ where: { projectId } });
    if (cells.length)
      await tx.raciAssignment.createMany({ data: cells.map((c) => ({ ...c, projectId })) });
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "RaciMatrix",
        entityId: projectId,
        action: "UPDATE",
        before: { assignments: before },
        after: { assignments: cells.length, ...(via ? { via } : {}) },
      },
      tx
    );
  });
}

export async function saveRaci(actor: Actor, projectId: string, input: unknown) {
  const project = await loadEditable(actor, projectId);
  await syncRaci(actor, project.id, input);
  return loadRaci(actor, projectId);
}

/** Every RACI needs the Project Manager as a column: adds them to the register if they are missing. */
async function ensureProjectManager(actor: Actor, project: { id: string; ownerId: string }) {
  const all = await prisma.stakeholder.findMany({
    where: { projectId: project.id },
    select: { id: true, name: true },
  });
  const existing = all.find((s) => roleKey(s.name) === roleKey(PROJECT_MANAGER_NAME));
  if (existing) return existing.id;
  const owner = await prisma.user.findFirst({
    where: { id: project.ownerId, organizationId: actor.organizationId },
    select: { id: true },
  });
  return prisma.$transaction(async (tx) => {
    const row = await tx.stakeholder.create({
      data: {
        projectId: project.id,
        name: PROJECT_MANAGER_NAME,
        roleTitle: "Plans and delivers the project",
        isExternal: false,
        power: 4,
        interest: 5,
        attitude: "SUPPORTER",
        concerns: "Delivering on time, within scope and budget",
        engagementStrategy: "Runs the project day to day.",
        quadrant: "MANAGE_CLOSELY",
        linkedUserId: owner?.id ?? null,
      },
    });
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "Stakeholder",
        entityId: row.id,
        action: "CREATE",
        after: { name: row.name, via: "raci-generation" },
      },
      tx
    );
    return row.id;
  });
}

export async function generateRaci(actor: Actor, projectId: string, opts: GenerateOptions = {}) {
  const project = await loadEditable(actor, projectId);
  await ensureProjectManager(actor, project);
  const threshold = await thresholdOf(actor.organizationId);
  const [{ items }, stakeholders, existing] = await Promise.all([
    raciItems(project.id),
    stakeholdersOf(project.id, threshold),
    prisma.raciAssignment.findMany({ where: { projectId: project.id } }),
  ]);
  if (items.length === 0)
    throw new GovernanceError("The plan has no activities yet. Generate the work breakdown first.");
  if (stakeholders.length < 2)
    throw new GovernanceError(
      "Add at least one stakeholder besides the Project Manager first (the stakeholders step)."
    );
  const have = new Set(existing.map((c) => c.activityId));
  const todo: RaciWorkItem[] = opts.replace ? items : items.filter((i) => !have.has(i.id));
  if (todo.length === 0)
    return { added: 0, source: "template" as const, notice: null, notes: [] as string[] };
  opts.onProgress?.("Assigning responsibilities...");
  const ctx = await aiContext(project.id, project, threshold);
  const res = await generateRACI(
    ctx,
    { items: todo, stakeholders },
    metaFor(actor, project.id, opts)
  );
  const kept = opts.replace
    ? []
    : existing
        .filter((c) => have.has(c.activityId))
        .map((c) => ({ activityId: c.activityId, stakeholderId: c.stakeholderId, role: c.role }));
  opts.onProgress?.("Saving the matrix...");
  await syncRaci(actor, project.id, [...kept, ...res.data], "ai-generation");
  return {
    added: todo.length,
    source: res.source,
    notice: res.notice?.message ?? null,
    notes: res.notes,
  };
}

/**
 * Gives every activity that has NO RACI cell yet its default responsibilities (no AI): the deterministic repair
 * (`completeRaci`) that also follows an AI answer, applied only to that work. Used when a template is applied (work the
 * template does not cover: added by tailoring, or a PMBOK item it lacked) and when Step 5 adds an event day to a plan whose
 * RACI already exists (a 3-day event from a 2-day template). Cells that exist are never touched: only an activity with no
 * cell at all is filled, so a matrix a person has edited is never reworked. With fewer than two stakeholders there is nobody to assign: nothing is done.
 */
export async function fillRaciGaps(actor: Actor, projectId: string, via: string) {
  const project = await loadEditable(actor, projectId);
  const threshold = await thresholdOf(actor.organizationId);
  const before = await stakeholdersOf(project.id, threshold);
  if (before.length < 2) return { added: 0 };
  await ensureProjectManager(actor, project);
  const [{ items }, stakeholders, existing] = await Promise.all([
    raciItems(project.id),
    stakeholdersOf(project.id, threshold),
    prisma.raciAssignment.findMany({ where: { projectId: project.id } }),
  ]);
  const cells = existing.map((c) => ({
    activityId: c.activityId,
    stakeholderId: c.stakeholderId,
    role: c.role,
  }));
  const covered = new Set(cells.map((c) => c.activityId));
  const todo = items.filter((i) => !covered.has(i.id));
  if (todo.length === 0) return { added: 0 };
  // A day of the event that is new takes the responsibilities of the days the plan already has (Execute Day 1 when it has
  // one): the same people run every day of the event. Other work gets the deterministic default.
  const modelDay = items
    .filter((i) => i.eventDay && covered.has(i.id))
    .sort((x, y) => (x.eventDay as number) - (y.eventDay as number))[0];
  const copied: RaciCell[] = [];
  const rest: typeof todo = [];
  for (const item of todo) {
    if (item.eventDay && modelDay)
      copied.push(
        ...cells
          .filter((c) => c.activityId === modelDay.id)
          .map((c) => ({ ...c, activityId: item.id }))
      );
    else rest.push(item);
  }
  const done = completeRaci(rest, stakeholders, []);
  await syncRaci(actor, project.id, [...cells, ...copied, ...done.cells], via);
  return { added: copied.length + done.cells.length };
}

/**
 * After the event's length changes (Step 5 adds or removes "Execute Day N" activities): when the project already has a RACI
 * matrix, the new days get theirs. A project with no RACI yet is left alone: the matrix is made later, in Step 7.
 */
export async function repairRaciAfterEventChange(actor: Actor, projectId: string) {
  if ((await prisma.raciAssignment.count({ where: { projectId } })) === 0) return { added: 0 };
  return fillRaciGaps(actor, projectId, "event-days");
}

// =============================================================================================
// Risks
// =============================================================================================

export async function loadRisks(actor: Actor, projectId: string) {
  const { project, canEdit } = await viewAccess(actor, projectId);
  const [risks, workstreams, activities] = await Promise.all([
    prisma.risk.findMany({
      where: { projectId: project.id },
      orderBy: [...ORDER],
      include: { activityLinks: { select: { activityId: true } } },
    }),
    prisma.workstream.findMany({
      where: { projectId: project.id },
      orderBy: [{ order: "asc" }, { createdAt: "asc" }],
    }),
    prisma.activity.findMany({
      where: { projectId: project.id },
      orderBy: [{ order: "asc" }, { createdAt: "asc" }],
      select: { id: true, wbsCode: true, name: true, workstreamId: true, ownerRole: true },
    }),
  ]);
  const rows: RiskRow[] = risks.map((r) =>
    withScore({
      id: r.id,
      title: r.title,
      description: r.description,
      category: r.category,
      cause: r.cause ?? "",
      likelihood: r.likelihood,
      impact: r.impact,
      strategy: r.strategy,
      mitigationActions: r.mitigationActions ?? "",
      ownerRole: r.ownerRole ?? "",
      status: r.status,
      trigger: r.trigger ?? "",
      workstreamId: r.workstreamId,
      activityIds: r.activityLinks.map((l) => l.activityId),
    })
  );
  return {
    rows,
    workstreams: workstreams.map((w) => ({ id: w.id, name: w.name })),
    activities: activities.map((a) => ({
      id: a.id,
      wbsCode: a.wbsCode,
      name: a.name,
      workstreamId: a.workstreamId ?? "",
      ownerRole: a.ownerRole,
    })),
    canEdit,
  };
}

async function syncRisks(actor: Actor, projectId: string, input: unknown, via?: string) {
  const parsed = riskListSchema.safeParse(input);
  if (!parsed.success)
    throw new GovernanceError(
      parsed.error.issues
        .slice(0, 3)
        .map((i) => `${i.path.join(".") || "risks"}: ${i.message}`)
        .join("; ")
    );
  const rows: RiskRowInput[] = parsed.data;
  const ids = rows.map((r) => r.id);
  if (new Set(ids).size !== ids.length) throw new GovernanceError("Two risks share an id.");
  const [existing, ws, acts] = await Promise.all([
    prisma.risk.findMany({ where: { projectId }, select: { id: true, title: true } }),
    prisma.workstream.findMany({ where: { projectId }, select: { id: true } }),
    prisma.activity.findMany({ where: { projectId }, select: { id: true } }),
  ]);
  const own = new Set(existing.map((r) => r.id));
  const okWs = new Set(ws.map((w) => w.id));
  const okAct = new Set(acts.map((a) => a.id));
  for (const r of rows) {
    if (!isNewRiskId(r.id) && !own.has(r.id)) throw new ForbiddenError("Risk not found");
    if (r.workstreamId && !okWs.has(r.workstreamId))
      throw new ForbiddenError("Workstream not found");
    if (r.activityIds.some((a) => !okAct.has(a))) throw new ForbiddenError("Activity not found");
  }
  await prisma.$transaction(async (tx) => {
    const keep = rows.filter((r) => !isNewRiskId(r.id)).map((r) => r.id);
    await tx.risk.deleteMany({ where: { projectId, id: { notIn: keep } } });
    const base = Date.now();
    for (const [i, r] of rows.entries()) {
      const data = {
        title: r.title,
        description: r.description,
        category: r.category,
        cause: r.cause || null,
        likelihood: r.likelihood,
        impact: r.impact,
        score: r.likelihood * r.impact, // always computed here, never read from the payload
        strategy: r.strategy,
        mitigationActions: r.mitigationActions || null,
        ownerRole: r.ownerRole || null,
        status: r.status,
        trigger: r.trigger || null,
        workstreamId: r.workstreamId,
      };
      let id = r.id;
      if (isNewRiskId(r.id))
        id = (await tx.risk.create({ data: { ...data, projectId, createdAt: new Date(base + i) } }))
          .id;
      else await tx.risk.update({ where: { id }, data });
      await tx.riskActivityLink.deleteMany({ where: { riskId: id } });
      if (r.activityIds.length)
        await tx.riskActivityLink.createMany({
          data: [...new Set(r.activityIds)].map((activityId) => ({ riskId: id, activityId })),
        });
    }
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "RiskRegister",
        entityId: projectId,
        action: "UPDATE",
        before: { count: existing.length, titles: existing.map((e) => e.title) },
        after: { count: rows.length, titles: rows.map((r) => r.title), ...(via ? { via } : {}) },
      },
      tx
    );
  });
}

export async function saveRisks(actor: Actor, projectId: string, input: unknown) {
  const project = await loadEditable(actor, projectId);
  await syncRisks(actor, project.id, input);
  return loadRisks(actor, projectId);
}

export async function generateRiskRegister(
  actor: Actor,
  projectId: string,
  opts: GenerateOptions = {}
) {
  const project = await loadEditable(actor, projectId);
  const threshold = await thresholdOf(actor.organizationId);
  const current = await loadRisks(actor, projectId);
  if (current.workstreams.length === 0)
    throw new GovernanceError(
      "The plan has no workstreams yet. Generate the work breakdown first."
    );
  const counts = new Map<string, number>();
  for (const r of current.rows)
    if (r.workstreamId) counts.set(r.workstreamId, (counts.get(r.workstreamId) ?? 0) + 1);
  const targets = opts.replace
    ? current.workstreams
    : current.workstreams.filter((w) => (counts.get(w.id) ?? 0) < MIN_RISKS_PER_WORKSTREAM);
  if (targets.length === 0)
    return { added: 0, source: "template" as const, notice: null, notes: [] as string[] };
  opts.onProgress?.("Identifying risks...");
  const ctx = await aiContext(project.id, project, threshold);
  const targetIds = new Set(targets.map((t) => t.id));
  const res = await generateRisks(
    ctx,
    {
      workstreams: targets,
      activities: current.activities.filter((a) => targetIds.has(a.workstreamId)),
    },
    metaFor(actor, project.id, opts)
  );
  const keep = opts.replace
    ? []
    : current.rows.filter((r) => !r.workstreamId || !targetIds.has(r.workstreamId));
  // Keep a workstream's own risks when it only needed topping up.
  const keepInTargets = opts.replace
    ? []
    : current.rows.filter((r) => r.workstreamId && targetIds.has(r.workstreamId));
  const strip = ({ score, level, ...rest }: RiskRow): RiskRowInput => {
    void score;
    void level;
    return rest;
  };
  const merged = [
    ...keep.map(strip),
    ...keepInTargets.map(strip),
    ...res.data.filter(
      (n) =>
        !keepInTargets.some(
          (k) =>
            k.workstreamId === n.workstreamId && k.title.toLowerCase() === n.title.toLowerCase()
        )
    ),
  ];
  // One risk per title in the project (a re-run must not add the universal risks again).
  const unique = dedupeRisksByTitle(merged).slice(0, MAX_RISKS);
  opts.onProgress?.("Saving the register...");
  await syncRisks(actor, project.id, unique, "ai-generation");
  // A model's risk owners ("Finance Partner") take the register's names too.
  await alignOwnerRoles(actor, project.id);
  return {
    added: res.data.length,
    source: res.source,
    notice: res.notice?.message ?? null,
    notes: res.notes,
  };
}

// =============================================================================================
// Communication plan
// =============================================================================================

export interface MeetingSeries {
  itemId: string;
  label: string;
  frequency: string;
  dates: Day[];
}

export async function loadComms(actor: Actor, projectId: string) {
  const { project, canEdit } = await viewAccess(actor, projectId);
  const threshold = await thresholdOf(actor.organizationId);
  const [items, stakeholders, window] = await Promise.all([
    prisma.commPlanItem.findMany({ where: { projectId: project.id }, orderBy: [...ORDER] }),
    stakeholdersOf(project.id, threshold),
    loadSchedulingWindow(actor, projectId),
  ]);
  const rows: CommRowInput[] = items.map((i) => ({
    id: i.id,
    stakeholderId: i.stakeholderId,
    audienceLabel: i.audienceLabel,
    informationNeeded: i.informationNeeded,
    format: i.format,
    frequency: i.frequency as CommRowInput["frequency"],
    channel: i.channel,
    ownerRole: i.ownerRole,
    isRecurringMeeting: i.isRecurringMeeting,
  }));
  // Meeting dates come from the working-day calendar; they exist only once the timeline is set.
  const meetings: MeetingSeries[] = window
    ? rows
        .filter((r) => r.isRecurringMeeting)
        .map((r) => ({
          itemId: r.id,
          label: `${r.audienceLabel}: ${r.format}`,
          frequency: r.frequency,
          dates: meetingDates(r.frequency, window.startDay, window.finishDay, window.calendar),
        }))
        .filter((m) => m.dates.length > 0)
    : [];
  return {
    rows,
    stakeholders: stakeholders.map((s) => ({ id: s.id, name: s.name, quadrant: s.quadrant })),
    meetings,
    hasTimeline: !!window,
    canEdit,
  };
}

async function syncComms(actor: Actor, projectId: string, input: unknown, via?: string) {
  const parsed = commListSchema.safeParse(input);
  if (!parsed.success)
    throw new GovernanceError(
      parsed.error.issues
        .slice(0, 3)
        .map((i) => i.message)
        .join("; ")
    );
  const rows = parsed.data;
  const ids = rows.map((r) => r.id);
  if (new Set(ids).size !== ids.length) throw new GovernanceError("Two items share an id.");
  const [existing, sts] = await Promise.all([
    prisma.commPlanItem.findMany({ where: { projectId }, select: { id: true } }),
    prisma.stakeholder.findMany({ where: { projectId }, select: { id: true } }),
  ]);
  const own = new Set(existing.map((r) => r.id));
  const okSt = new Set(sts.map((s) => s.id));
  for (const r of rows) {
    if (!isNewCommId(r.id) && !own.has(r.id)) throw new ForbiddenError("Item not found");
    if (r.stakeholderId && !okSt.has(r.stakeholderId))
      throw new ForbiddenError("Stakeholder not found");
  }
  await prisma.$transaction(async (tx) => {
    const keep = rows.filter((r) => !isNewCommId(r.id)).map((r) => r.id);
    await tx.commPlanItem.deleteMany({ where: { projectId, id: { notIn: keep } } });
    const base = Date.now();
    for (const [i, r] of rows.entries()) {
      const data = {
        stakeholderId: r.stakeholderId,
        audienceLabel: r.audienceLabel,
        informationNeeded: r.informationNeeded,
        format: r.format,
        frequency: r.frequency,
        channel: r.channel,
        ownerRole: r.ownerRole,
        isRecurringMeeting: r.isRecurringMeeting,
      };
      if (isNewCommId(r.id))
        await tx.commPlanItem.create({
          data: { ...data, projectId, createdAt: new Date(base + i) },
        });
      else await tx.commPlanItem.update({ where: { id: r.id }, data });
    }
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "CommunicationPlan",
        entityId: projectId,
        action: "UPDATE",
        before: { count: existing.length },
        after: { count: rows.length, ...(via ? { via } : {}) },
      },
      tx
    );
  });
}

export async function saveComms(actor: Actor, projectId: string, input: unknown) {
  const project = await loadEditable(actor, projectId);
  await syncComms(actor, project.id, input);
  return loadComms(actor, projectId);
}

export async function generateCommsPlan(
  actor: Actor,
  projectId: string,
  opts: GenerateOptions = {}
) {
  const project = await loadEditable(actor, projectId);
  const threshold = await thresholdOf(actor.organizationId);
  const stakeholders = await stakeholdersOf(project.id, threshold);
  if (stakeholders.length === 0)
    throw new GovernanceError(
      "Add stakeholders first (the stakeholders step): the plan is built from them."
    );
  const current = await loadComms(actor, projectId);
  opts.onProgress?.("Planning communications...");
  const ctx = await aiContext(project.id, project, threshold);
  const res = await generateCommPlan(ctx, { stakeholders }, metaFor(actor, project.id, opts));
  let merged: CommRowInput[];
  if (opts.replace) merged = res.data;
  else {
    // Only fill gaps: stakeholders with no item yet, and the project team if it is missing.
    const covered = new Set(
      current.rows.map((r) => r.stakeholderId).filter((v): v is string => !!v)
    );
    const hasTeam = current.rows.some(
      (r) => r.stakeholderId === null && /team/i.test(r.audienceLabel)
    );
    const fresh = res.data.filter((r) =>
      r.stakeholderId ? !covered.has(r.stakeholderId) : !hasTeam && /team/i.test(r.audienceLabel)
    );
    merged = [...current.rows, ...fresh];
  }
  opts.onProgress?.("Saving the plan...");
  await syncComms(actor, project.id, merged, "ai-generation");
  return {
    added: merged.length - (opts.replace ? 0 : current.rows.length),
    source: res.source,
    notice: res.notice?.message ?? null,
    notes: res.notes,
  };
}
