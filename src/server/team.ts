import "server-only";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { writeAudit } from "@/lib/audit/audit";
import {
  assertProjectPermission,
  ForbiddenError,
  hasProjectPermission,
} from "@/lib/auth/permissions";
import { loadProjectAccess } from "@/server/projects";
import type { Actor } from "@/server/accounts";

/** The owner is Project.ownerId; member rows only ever carry these three roles. */
export const MEMBER_ROLES = ["EDITOR", "CONTRIBUTOR", "VIEWER"] as const;
export type MemberRole = (typeof MEMBER_ROLES)[number];
const roleSchema = z.enum(MEMBER_ROLES);

export class TeamError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TeamError";
  }
}

/** Project team: the owner plus explicit members. Visible to anyone who can view the project. */
export async function listTeam(actor: Actor, projectId: string) {
  const { project, ctx } = await loadProjectAccess(actor, projectId);
  assertProjectPermission(ctx, "project:view");
  const canManage = hasProjectPermission(ctx, "project:manage_members");
  const [owner, members] = await Promise.all([
    prisma.user.findUniqueOrThrow({
      where: { id: project.ownerId },
      select: { id: true, name: true, email: true },
    }),
    prisma.projectMember.findMany({
      // The owner is listed separately (project creation also adds an OWNER member row).
      where: { projectId: project.id, userId: { not: project.ownerId } },
      include: { user: { select: { id: true, name: true, email: true } } },
      orderBy: { createdAt: "asc" },
    }),
  ]);
  // Only people who can manage the team need the list of users that could be added.
  const taken = new Set([project.ownerId, ...members.map((m) => m.userId)]);
  const candidates = canManage
    ? (
        await prisma.user.findMany({
          where: { organizationId: actor.organizationId },
          select: { id: true, name: true, email: true },
          orderBy: { name: "asc" },
        })
      ).filter((u) => !taken.has(u.id))
    : [];
  return { owner, members, candidates, canManage };
}

async function loadManageable(actor: Actor, projectId: string) {
  const { project, ctx } = await loadProjectAccess(actor, projectId);
  assertProjectPermission(ctx, "project:manage_members");
  return project;
}

export async function addMember(actor: Actor, projectId: string, userId: string, role: MemberRole) {
  const project = await loadManageable(actor, projectId);
  const r = roleSchema.safeParse(role);
  if (!r.success) throw new TeamError("Choose Editor, Contributor or Viewer");
  // The person must belong to THIS organization. A foreign or missing id looks the same.
  const person = await prisma.user.findFirst({
    where: { id: userId, organizationId: actor.organizationId },
    select: { id: true },
  });
  if (!person) throw new ForbiddenError("User not found");
  if (person.id === project.ownerId)
    throw new TeamError("The project owner is already on the team");
  const existing = await prisma.projectMember.findUnique({
    where: { projectId_userId: { projectId: project.id, userId: person.id } },
  });
  if (existing) throw new TeamError("That person is already on the team");
  return prisma.$transaction(async (tx) => {
    const row = await tx.projectMember.create({
      data: { projectId: project.id, userId: person.id, role: r.data },
    });
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "ProjectMember",
        entityId: row.id,
        action: "CREATE",
        after: row,
      },
      tx
    );
    return row;
  });
}

async function ownMember(project: { id: string; ownerId: string }, memberId: string) {
  const row = await prisma.projectMember.findFirst({
    where: { id: memberId, projectId: project.id },
  });
  if (!row) throw new ForbiddenError("Member not found");
  if (row.userId === project.ownerId)
    throw new TeamError("The project owner cannot be changed here");
  return row;
}

export async function changeMemberRole(
  actor: Actor,
  projectId: string,
  memberId: string,
  role: MemberRole
) {
  const project = await loadManageable(actor, projectId);
  const r = roleSchema.safeParse(role);
  if (!r.success) throw new TeamError("Choose Editor, Contributor or Viewer");
  const before = await ownMember(project, memberId);
  return prisma.$transaction(async (tx) => {
    const after = await tx.projectMember.update({
      where: { id: before.id },
      data: { role: r.data },
    });
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "ProjectMember",
        entityId: before.id,
        action: "UPDATE",
        before,
        after,
      },
      tx
    );
    return after;
  });
}

export async function removeMember(actor: Actor, projectId: string, memberId: string) {
  const project = await loadManageable(actor, projectId);
  const before = await ownMember(project, memberId);
  await prisma.$transaction(async (tx) => {
    await tx.projectMember.delete({ where: { id: before.id } });
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "ProjectMember",
        entityId: before.id,
        action: "DELETE",
        before,
      },
      tx
    );
  });
}
