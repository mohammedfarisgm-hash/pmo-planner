import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { forOrg } from "@/lib/db/tenant";
import { writeAudit } from "@/lib/audit/audit";
import {
  assertOrgPermission,
  assertProjectPermission,
  ForbiddenError,
  hasProjectPermission,
  type ProjectAccessContext,
} from "@/lib/auth/permissions";
import type { Actor } from "@/server/accounts";

export const createProjectSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().min(1).max(10_000),
  type: z.string().trim().min(1).max(100),
});

/** Loads project + the actor's access context. Throws if not in the actor's org. */
export async function loadProjectAccess(actor: Actor, projectId: string) {
  const project = await forOrg(actor.organizationId).project.findFirst({
    where: { id: projectId },
    include: { members: { where: { userId: actor.userId } } },
  });
  // Same error whether it doesn't exist or belongs to another org: no oracle.
  if (!project) throw new ForbiddenError("Project not found");
  const ctx: ProjectAccessContext = {
    orgRole: actor.role,
    projectRole: project.members[0]?.role ?? null,
    isOwner: project.ownerId === actor.userId,
  };
  return { project, ctx };
}

export async function createProject(actor: Actor, input: z.infer<typeof createProjectSchema>) {
  assertOrgPermission(actor.role, "project:create");
  const data = createProjectSchema.parse(input);
  const db = forOrg(actor.organizationId);
  const [org, calendar] = await Promise.all([
    prisma.organization.findUniqueOrThrow({ where: { id: actor.organizationId } }),
    db.calendar.findFirst({ orderBy: { createdAt: "asc" } }),
  ]);
  const project = await db.project.create({
    data: {
      ...data,
      // organizationId is injected by forOrg(); typed create still requires it.
      organizationId: actor.organizationId,
      ownerId: actor.userId,
      currency: org.defaultCurrency,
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

/** Projects visible to the actor within their organization. */
export async function listProjects(actor: Actor) {
  const db = forOrg(actor.organizationId);
  if (actor.role === "ORG_ADMIN") {
    return db.project.findMany({ orderBy: { updatedAt: "desc" } });
  }
  return db.project.findMany({
    where: { OR: [{ ownerId: actor.userId }, { members: { some: { userId: actor.userId } } }] },
    orderBy: { updatedAt: "desc" },
  });
}

export async function getProject(actor: Actor, projectId: string) {
  const { project, ctx } = await loadProjectAccess(actor, projectId);
  assertProjectPermission(ctx, "project:view");
  return project;
}

export async function renameProject(actor: Actor, projectId: string, name: string) {
  const { project, ctx } = await loadProjectAccess(actor, projectId);
  assertProjectPermission(ctx, "project:edit");
  const next = z.string().trim().min(1).max(200).parse(name);
  const updated = await prisma.project.update({ where: { id: project.id }, data: { name: next } });
  await writeAudit({
    organizationId: actor.organizationId,
    userId: actor.userId,
    entityType: "Project",
    entityId: project.id,
    action: "UPDATE",
    before: { name: project.name },
    after: { name: updated.name },
  });
  return updated;
}

export async function deleteProject(actor: Actor, projectId: string) {
  const { project, ctx } = await loadProjectAccess(actor, projectId);
  assertProjectPermission(ctx, "project:delete");
  await prisma.project.delete({ where: { id: project.id } });
  await writeAudit({
    organizationId: actor.organizationId,
    userId: actor.userId,
    entityType: "Project",
    entityId: project.id,
    action: "DELETE",
    before: project,
  });
}

export function canEditProject(ctx: ProjectAccessContext) {
  return hasProjectPermission(ctx, "project:edit");
}
