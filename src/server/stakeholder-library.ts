import "server-only";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { writeAudit } from "@/lib/audit/audit";
import { assertOrgPermission, ForbiddenError } from "@/lib/auth/permissions";
import { roleKey } from "@/lib/stakeholders/model";
import type { LibraryRole } from "@/lib/stakeholders/suggest";
import type { Actor } from "@/server/accounts";

/**
 * The organization's stakeholder library: the roles offered first when the AI
 * (or the no-AI fallback) suggests stakeholders for a project. Org Admin only
 * (`org:manage_library`); every change is audited; strictly per organization.
 */
export const MAX_LIBRARY_ENTRIES = 200;

export class LibraryValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LibraryValidationError";
  }
}

export const libraryEntrySchema = z.object({
  roleName: z.string().trim().min(1, "Give the role a name").max(160),
  isExternal: z.boolean(),
  defaultConcerns: z
    .string()
    .trim()
    .max(1000)
    .nullable()
    .transform((v) => (v ? v : null)),
});
export type LibraryEntryInput = z.input<typeof libraryEntrySchema>;

function parse(input: unknown) {
  const r = libraryEntrySchema.safeParse(input);
  if (!r.success)
    throw new LibraryValidationError(r.error.issues[0]?.message ?? "Invalid stakeholder role");
  return r.data;
}

async function ownEntry(actor: Actor, id: string) {
  const row = await prisma.stakeholderLibraryEntry.findFirst({
    where: { id, organizationId: actor.organizationId },
  });
  // A foreign and a missing entry look the same.
  if (!row) throw new ForbiddenError("Library entry not found");
  return row;
}

async function assertUnique(actor: Actor, roleName: string, exceptId?: string) {
  const all = await prisma.stakeholderLibraryEntry.findMany({
    where: { organizationId: actor.organizationId, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { roleName: true },
  });
  if (all.some((e) => roleKey(e.roleName) === roleKey(roleName)))
    throw new LibraryValidationError(`"${roleName}" is already in the library`);
}

export async function listLibrary(actor: Actor) {
  assertOrgPermission(actor.role, "org:manage_library");
  return prisma.stakeholderLibraryEntry.findMany({
    where: { organizationId: actor.organizationId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
}

export async function createLibraryEntry(actor: Actor, input: LibraryEntryInput) {
  assertOrgPermission(actor.role, "org:manage_library");
  const data = parse(input);
  const count = await prisma.stakeholderLibraryEntry.count({
    where: { organizationId: actor.organizationId },
  });
  if (count >= MAX_LIBRARY_ENTRIES)
    throw new LibraryValidationError(`The library is limited to ${MAX_LIBRARY_ENTRIES} roles`);
  await assertUnique(actor, data.roleName);
  return prisma.$transaction(async (tx) => {
    const row = await tx.stakeholderLibraryEntry.create({
      data: { ...data, organizationId: actor.organizationId },
    });
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "StakeholderLibraryEntry",
        entityId: row.id,
        action: "CREATE",
        after: row,
      },
      tx
    );
    return row;
  });
}

export async function updateLibraryEntry(actor: Actor, id: string, input: LibraryEntryInput) {
  assertOrgPermission(actor.role, "org:manage_library");
  const data = parse(input);
  const before = await ownEntry(actor, id);
  await assertUnique(actor, data.roleName, before.id);
  return prisma.$transaction(async (tx) => {
    const after = await tx.stakeholderLibraryEntry.update({ where: { id: before.id }, data });
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "StakeholderLibraryEntry",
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

export async function deleteLibraryEntry(actor: Actor, id: string) {
  assertOrgPermission(actor.role, "org:manage_library");
  const before = await ownEntry(actor, id);
  await prisma.$transaction(async (tx) => {
    await tx.stakeholderLibraryEntry.delete({ where: { id: before.id } });
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "StakeholderLibraryEntry",
        entityId: before.id,
        action: "DELETE",
        before,
      },
      tx
    );
  });
}

/** The library in the shape the AI layer uses. Internal: callers have already authorised the project. */
export async function libraryRolesFor(organizationId: string): Promise<LibraryRole[]> {
  const rows = await prisma.stakeholderLibraryEntry.findMany({
    where: { organizationId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  return rows.map((r) => ({
    role: r.roleName,
    external: r.isExternal,
    concerns: r.defaultConcerns,
  }));
}
