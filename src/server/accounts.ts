import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { writeAudit } from "@/lib/audit/audit";
import {
  assertOrgPermission,
  ForbiddenError,
  type OrgRole as OrgRoleName,
} from "@/lib/auth/permissions";

const BCRYPT_ROUNDS = 12;

export const signupSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().toLowerCase().pipe(z.email()),
  password: z.string().min(8).max(200),
  organizationName: z.string().trim().min(1).max(160),
});
export type SignupInput = z.infer<typeof signupSchema>;

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  password: z.string().min(1).max(200),
});

export class EmailTakenError extends Error {
  constructor() {
    super("An account with this email already exists");
    this.name = "EmailTakenError";
  }
}

/** Creates a new organization with its first user as ORG_ADMIN, plus a default calendar. */
export async function signupOrganization(input: SignupInput) {
  const data = signupSchema.parse(input);
  const existing = await prisma.user.findUnique({ where: { email: data.email } });
  if (existing) throw new EmailTakenError();
  const passwordHash = await bcrypt.hash(data.password, BCRYPT_ROUNDS);

  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.create({ data: { name: data.organizationName } });
    const user = await tx.user.create({
      data: { organizationId: org.id, name: data.name, email: data.email, passwordHash },
    });
    await tx.membership.create({
      data: { organizationId: org.id, userId: user.id, role: "ORG_ADMIN" },
    });
    // Default working week: Sun-Thu, Fri+Sat weekend.
    const calendar = await tx.calendar.create({
      data: { organizationId: org.id, name: "Default (Sun-Thu)", weekendDays: [5, 6] },
    });
    await writeAudit(
      {
        organizationId: org.id,
        userId: user.id,
        entityType: "Organization",
        entityId: org.id,
        action: "CREATE",
        after: org,
      },
      tx
    );
    await writeAudit(
      {
        organizationId: org.id,
        userId: user.id,
        entityType: "Calendar",
        entityId: calendar.id,
        action: "CREATE",
        after: calendar,
      },
      tx
    );
    return { organization: org, user };
  });
}

export interface SessionIdentity {
  userId: string;
  organizationId: string;
  role: OrgRoleName;
  name: string;
  email: string;
}

/** Verifies email+password. Returns null on any failure (no user enumeration). */
export async function verifyCredentials(
  email: string,
  password: string
): Promise<SessionIdentity | null> {
  const parsed = loginSchema.safeParse({ email, password });
  if (!parsed.success) return null;
  const user = await prisma.user.findUnique({
    where: { email: parsed.data.email },
    include: { memberships: true },
  });
  // Always run a hash comparison to keep timing similar for unknown users.
  const hash =
    user?.passwordHash ?? "$2b$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvali";
  const ok = await bcrypt.compare(parsed.data.password, hash);
  if (!user || !user.passwordHash || !ok) return null;
  const membership = user.memberships[0];
  if (!membership) return null;
  return {
    userId: user.id,
    organizationId: membership.organizationId,
    role: membership.role,
    name: user.name,
    email: user.email,
  };
}

/** Resolves identity for a user who authenticated through SSO (user row already exists). */
export async function identityForUserId(userId: string): Promise<SessionIdentity | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: { memberships: true },
  });
  const membership = user?.memberships[0];
  if (!user || !membership) return null;
  return {
    userId: user.id,
    organizationId: membership.organizationId,
    role: membership.role,
    name: user.name,
    email: user.email,
  };
}

// ----- Admin user management (always scoped to the actor's organization) -----

export interface Actor {
  userId: string;
  organizationId: string;
  role: OrgRoleName;
}

/**
 * What the "Add user" form is told when a field is refused: a sentence about that field. The validation library's own
 * message does not say which field it is about (and the Users page once let it through as a server error).
 */
export const USER_FORM_PROBLEMS = {
  name: "Enter the person's name.",
  email: "Enter a valid email address.",
  password: "The password needs at least 8 characters.",
  role: "Choose a role.",
} as const;

export const createUserSchema = z.object({
  name: z.string().trim().min(1, USER_FORM_PROBLEMS.name).max(120),
  email: z.string().trim().toLowerCase().pipe(z.email(USER_FORM_PROBLEMS.email)),
  password: z.string().min(8, USER_FORM_PROBLEMS.password).max(200),
  role: z.enum(["ORG_ADMIN", "PROJECT_MANAGER", "TEAM_MEMBER", "VIEWER"], USER_FORM_PROBLEMS.role),
});

export async function listOrgUsers(actor: Actor) {
  assertOrgPermission(actor.role, "org:manage_users");
  return prisma.membership.findMany({
    where: { organizationId: actor.organizationId },
    include: { user: { select: { id: true, name: true, email: true, createdAt: true } } },
    orderBy: { createdAt: "asc" },
  });
}

export async function createOrgUser(actor: Actor, input: z.infer<typeof createUserSchema>) {
  assertOrgPermission(actor.role, "org:manage_users");
  const data = createUserSchema.parse(input);
  if (await prisma.user.findUnique({ where: { email: data.email } })) throw new EmailTakenError();
  const passwordHash = await bcrypt.hash(data.password, BCRYPT_ROUNDS);
  return prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        organizationId: actor.organizationId,
        name: data.name,
        email: data.email,
        passwordHash,
      },
    });
    const membership = await tx.membership.create({
      data: { organizationId: actor.organizationId, userId: user.id, role: data.role },
    });
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "User",
        entityId: user.id,
        action: "CREATE",
        after: { ...user, role: membership.role },
      },
      tx
    );
    return { user, membership };
  });
}

export async function changeUserRole(actor: Actor, targetUserId: string, role: OrgRoleName) {
  assertOrgPermission(actor.role, "org:manage_users");
  return prisma.$transaction(async (tx) => {
    // Scoped by organizationId: a user id from another org simply isn't found.
    const current = await tx.membership.findFirst({
      where: { userId: targetUserId, organizationId: actor.organizationId },
    });
    if (!current) throw new ForbiddenError("User not found in this organization");
    if (current.role === "ORG_ADMIN" && role !== "ORG_ADMIN") {
      const admins = await tx.membership.count({
        where: { organizationId: actor.organizationId, role: "ORG_ADMIN" },
      });
      if (admins <= 1) throw new ForbiddenError("An organization needs at least one Org Admin");
    }
    const updated = await tx.membership.update({ where: { id: current.id }, data: { role } });
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "Membership",
        entityId: current.id,
        action: "UPDATE",
        before: { role: current.role },
        after: { role: updated.role },
      },
      tx
    );
    return updated;
  });
}
