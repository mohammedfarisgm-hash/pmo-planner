import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { writeAudit } from "@/lib/audit/audit";
import {
  assertProjectPermission,
  ForbiddenError,
  hasProjectPermission,
} from "@/lib/auth/permissions";
import { loadProjectAccess } from "@/server/projects";
import { loadEditable } from "@/server/wizard";
import { libraryRolesFor } from "@/server/stakeholder-library";
import { buildContext } from "@/lib/ai/capabilities/context";
import { suggestStakeholders } from "@/lib/ai/capabilities/stakeholders";
import type { CallMeta } from "@/lib/ai/capabilities/wizard";
import type { ProviderId } from "@/lib/ai/types";
import {
  isNewStakeholderId,
  stakeholderListSchema,
  validateRegister,
  withQuadrant,
  MAX_STAKEHOLDERS,
  type StakeholderRow,
  type StakeholderRowInput,
} from "@/lib/stakeholders/model";
import { onlyNewRoles } from "@/lib/stakeholders/suggest";
import { PROJECT_MANAGER_NAME } from "@/lib/raci/model";
import { roleKey, newStakeholderId } from "@/lib/stakeholders/model";
import { findRegisterRole, profileForOwnerRole, sameRole } from "@/lib/stakeholders/roles";
import { alignOwnerRoles } from "@/server/owner-roles";
import type { Actor } from "@/server/accounts";

/**
 * Step 4: the project's stakeholder register.
 *
 * Security model (same as the plan editor): every id in a payload is untrusted.
 * Existing ids must belong to THIS project, a linked user must belong to the
 * actor's organization, and the quadrant is never accepted from the client: it is
 * derived from power and interest with the organization's threshold, on every
 * save and every read.
 */
export class StakeholderValidationError extends Error {
  constructor(public readonly issues: string[]) {
    super(issues.join("; "));
    this.name = "StakeholderValidationError";
  }
}

async function thresholdOf(organizationId: string): Promise<number> {
  const org = await prisma.organization.findUniqueOrThrow({
    where: { id: organizationId },
    select: { quadrantThreshold: true },
  });
  return org.quadrantThreshold;
}

type DbRow = Prisma.StakeholderGetPayload<object>;

function toRow(r: DbRow, threshold: number): StakeholderRow {
  return withQuadrant(
    {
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
    },
    threshold
  );
}

const ORDER = [{ createdAt: "asc" }, { id: "asc" }] as const;

/** The register, the org threshold, and (for editors) the people a stakeholder can be linked to. */
export async function loadStakeholders(actor: Actor, projectId: string) {
  const { project, ctx } = await loadProjectAccess(actor, projectId);
  assertProjectPermission(ctx, "project:view");
  const canEdit = hasProjectPermission(ctx, "project:edit");
  const [rows, threshold, users] = await Promise.all([
    prisma.stakeholder.findMany({ where: { projectId: project.id }, orderBy: [...ORDER] }),
    thresholdOf(actor.organizationId),
    canEdit
      ? prisma.user.findMany({
          where: { organizationId: actor.organizationId },
          select: { id: true, name: true, email: true },
          orderBy: { name: "asc" },
        })
      : Promise.resolve([]),
  ]);
  return {
    rows: rows.map((r) => toRow(r, threshold)),
    threshold,
    users,
    canEdit,
    missingOwnerRoles: await missingOwnerRoles(project.id, rows),
  };
}

/**
 * Owner roles the plan gives work to ("Logistics Lead", "Technical Director") that are not in the register. Without them
 * the Project Manager is Responsible for that work by default, so adding them as stakeholders gives the matrix its real
 * owners. The Project Manager is added with the matrix and is not listed.
 */
export async function missingOwnerRoles(
  projectId: string,
  register: readonly { name: string }[]
): Promise<string[]> {
  const acts = await prisma.activity.findMany({
    where: { projectId, ownerRole: { not: null } },
    select: { ownerRole: true },
  });
  const count = new Map<string, { role: string; n: number }>();
  for (const a of acts) {
    const role = (a.ownerRole ?? "").trim();
    const k = roleKey(role);
    // A role the register already has under another name (Marketing Lead = Marketing & Communications) is not missing.
    if (!k || k === roleKey(PROJECT_MANAGER_NAME) || findRegisterRole(role, register)) continue;
    // Two plan roles that are one function (Marketing Lead, Digital Marketing Lead) become one register entry.
    const seen = count.get(k) ?? [...count.values()].find((c) => sameRole(c.role, role));
    if (seen) seen.n++;
    else count.set(k, { role, n: 1 });
  }
  return [...count.values()]
    .sort((x, y) => y.n - x.n || x.role.localeCompare(y.role))
    .map((x) => x.role);
}

/** One click: adds every missing owner role to the register as an internal stakeholder. Roles already there are never duplicated. */
export async function addMissingOwnerRoles(actor: Actor, projectId: string) {
  const project = await loadEditable(actor, projectId);
  const rows = await prisma.stakeholder.findMany({
    where: { projectId: project.id },
    orderBy: [...ORDER],
  });
  const missing = await missingOwnerRoles(project.id, rows);
  if (missing.length === 0) {
    // Nothing to add, but a role the register has under another name still takes the register's name.
    await alignOwnerRoles(actor, project.id);
    return { added: [] as string[] };
  }
  const threshold = await thresholdOf(actor.organizationId);
  const existing = rows.map((r) => toRow(r, threshold));
  const fresh = missing.map((role) => {
    const p = profileForOwnerRole(role);
    return {
      id: newStakeholderId(),
      name: role,
      roleTitle: p.roleTitle,
      isExternal: false,
      // A working role sits at 3 / 4; a role with a place of its own (the Steering Committee: 5 / 4) says so.
      power: p.power ?? 3,
      interest: p.interest ?? 4,
      attitude: "NEUTRAL" as const,
      concerns: p.concerns,
      engagementStrategy: p.engagementStrategy,
      linkedUserId: null,
      contactEmail: null,
    };
  });
  await syncRegister(
    actor,
    project.id,
    [
      ...existing.map((r) => {
        const { quadrant, ...rest } = r;
        void quadrant;
        return rest;
      }),
      ...fresh,
    ],
    { auditAction: "add missing owner roles" }
  );
  // The plan's owner roles take the register's names, so the plan and the register agree.
  await alignOwnerRoles(actor, project.id);
  return { added: missing };
}

/** Replaces the project's register with `input` (create / update / delete in one transaction). */
export async function saveStakeholders(
  actor: Actor,
  projectId: string,
  input: unknown
): Promise<StakeholderRow[]> {
  const project = await loadEditable(actor, projectId);
  return syncRegister(actor, project.id, input);
}

async function syncRegister(
  actor: Actor,
  projectId: string,
  input: unknown,
  opts: { auditAction?: string } = {}
): Promise<StakeholderRow[]> {
  const parsed = stakeholderListSchema.safeParse(input);
  if (!parsed.success)
    throw new StakeholderValidationError(
      parsed.error.issues
        .slice(0, 5)
        .map((i) => `${i.path.join(".") || "stakeholders"}: ${i.message}`)
    );
  const rows: StakeholderRowInput[] = parsed.data.map((r) => ({
    ...r,
    contactEmail: r.contactEmail?.trim() ? r.contactEmail.trim() : null,
  }));
  const issues = validateRegister(rows);
  if (issues.length) throw new StakeholderValidationError(issues);

  const [existing, threshold] = await Promise.all([
    prisma.stakeholder.findMany({ where: { projectId }, orderBy: [...ORDER] }),
    thresholdOf(actor.organizationId),
  ]);
  const own = new Set(existing.map((e) => e.id));
  for (const r of rows)
    if (!isNewStakeholderId(r.id) && !own.has(r.id))
      throw new ForbiddenError("Stakeholder not found");

  // A linked person must be in the actor's organization (a foreign id looks like a missing one).
  const wanted = [...new Set(rows.map((r) => r.linkedUserId).filter((v): v is string => !!v))];
  if (wanted.length) {
    const found = await prisma.user.findMany({
      where: { id: { in: wanted }, organizationId: actor.organizationId },
      select: { id: true },
    });
    if (found.length !== wanted.length) throw new ForbiddenError("User not found");
  }

  await prisma.$transaction(async (tx) => {
    const keep = rows.filter((r) => !isNewStakeholderId(r.id)).map((r) => r.id);
    await tx.stakeholder.deleteMany({ where: { projectId, id: { notIn: keep } } });
    const base = Date.now();
    for (const [i, r] of rows.entries()) {
      // `quadrant` is derived here, never read from the payload.
      const data = {
        name: r.name,
        roleTitle: r.roleTitle,
        isExternal: r.isExternal,
        power: r.power,
        interest: r.interest,
        attitude: r.attitude,
        concerns: r.concerns || null,
        engagementStrategy: r.engagementStrategy || null,
        quadrant: withQuadrant(r, threshold).quadrant,
        linkedUserId: r.linkedUserId,
        contactEmail: r.contactEmail,
      };
      if (isNewStakeholderId(r.id))
        // Explicit, increasing timestamps: the register keeps its order (a transaction shares one now()).
        await tx.stakeholder.create({
          data: { ...data, projectId, createdAt: new Date(base + i) },
        });
      else await tx.stakeholder.update({ where: { id: r.id }, data });
    }
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "StakeholderRegister",
        entityId: projectId,
        action: "UPDATE",
        before: { count: existing.length, names: existing.map((e) => e.name) },
        after: {
          count: rows.length,
          names: rows.map((r) => r.name),
          ...(opts.auditAction ? { via: opts.auditAction } : {}),
        },
      },
      tx
    );
  });
  const saved = await prisma.stakeholder.findMany({ where: { projectId }, orderBy: [...ORDER] });
  return saved.map((r) => toRow(r, threshold));
}

export interface SuggestOptions {
  override?: { providerId: ProviderId; model?: string } | null;
  onProgress?: (m: string) => void;
  signal?: AbortSignal;
}

/**
 * Suggests stakeholders and adds them to the register. Roles already in the register are
 * never replaced or duplicated, so running it again only adds what is missing and never
 * overwrites the user's edits.
 */
export async function generateStakeholders(
  actor: Actor,
  projectId: string,
  opts: SuggestOptions = {}
) {
  const project = await loadEditable(actor, projectId);
  const [answers, library, threshold, existing] = await Promise.all([
    prisma.intakeAnswer.findMany({ where: { projectId }, orderBy: { order: "asc" } }),
    libraryRolesFor(actor.organizationId),
    thresholdOf(actor.organizationId),
    prisma.stakeholder.findMany({ where: { projectId }, orderBy: [...ORDER] }),
  ]);
  const ctx = buildContext(project, answers, {
    stakeholderLibrary: library,
    highThreshold: threshold,
  });
  const meta: CallMeta = {
    organizationId: actor.organizationId,
    userId: actor.userId,
    projectId,
    override: opts.override ?? null,
    signal: opts.signal,
    onProgress: opts.onProgress,
  };
  opts.onProgress?.("Identifying stakeholders...");
  const res = await suggestStakeholders(ctx, meta);

  const current = existing.map((r) => toRow(r, threshold));
  const fresh = onlyNewRoles(current, res.rows).slice(
    0,
    Math.max(0, MAX_STAKEHOLDERS - current.length)
  );
  opts.onProgress?.("Saving the register...");
  await syncRegister(actor, projectId, [...current, ...fresh], { auditAction: "ai-suggestion" });
  await alignOwnerRoles(actor, projectId);
  return {
    source: res.source,
    notice: res.notice ?? null,
    added: fresh.length,
    skipped: res.rows.length - fresh.length,
    notes: res.notes,
  };
}
