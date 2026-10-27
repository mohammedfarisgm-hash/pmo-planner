import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { forOrg } from "@/lib/db/tenant";
import {
  changeUserRole,
  createOrgUser,
  EmailTakenError,
  listOrgUsers,
  signupOrganization,
  verifyCredentials,
  type Actor,
} from "@/server/accounts";
import {
  createProject,
  deleteProject,
  getProject,
  listProjects,
  renameProject,
} from "@/server/projects";
import { ForbiddenError } from "@/lib/auth/permissions";

const tag = `iso${Date.now()}`;
let A: { actor: Actor; projectId: string; orgId: string };
let B: { actor: Actor; projectId: string; orgId: string };
let aMember: Actor;

async function makeOrg(label: string) {
  const { organization, user } = await signupOrganization({
    name: `${label} Admin`,
    email: `${label}-${tag}@example.test`,
    password: "password123",
    organizationName: `${label} Org ${tag}`,
  });
  const actor: Actor = { userId: user.id, organizationId: organization.id, role: "ORG_ADMIN" };
  const project = await createProject(actor, {
    name: `${label} Secret Project`,
    description: "confidential",
    type: "Custom",
  });
  return { actor, projectId: project.id, orgId: organization.id };
}

beforeAll(async () => {
  A = await makeOrg("alpha");
  B = await makeOrg("beta");
  const { user } = await createOrgUser(A.actor, {
    name: "A Member",
    email: `amember-${tag}@example.test`,
    password: "password123",
    role: "TEAM_MEMBER",
  });
  aMember = { userId: user.id, organizationId: A.orgId, role: "TEAM_MEMBER" };
});

afterAll(async () => {
  for (const o of [A, B]) {
    await prisma.project.deleteMany({ where: { organizationId: o.orgId } });
    await prisma.organization.delete({ where: { id: o.orgId } }).catch(() => {});
  }
  await prisma.$disconnect();
});

describe("signup / login", () => {
  it("signup makes the first user ORG_ADMIN with a default Sun-Thu calendar", async () => {
    const m = await prisma.membership.findFirstOrThrow({ where: { userId: A.actor.userId } });
    expect(m.role).toBe("ORG_ADMIN");
    const cal = await prisma.calendar.findFirstOrThrow({ where: { organizationId: A.orgId } });
    expect(cal.weekendDays).toEqual([5, 6]);
  });
  it("rejects duplicate emails", async () => {
    await expect(
      signupOrganization({
        name: "x",
        email: `alpha-${tag}@example.test`,
        password: "password123",
        organizationName: "dup",
      })
    ).rejects.toBeInstanceOf(EmailTakenError);
  });
  it("verifies correct credentials and rejects wrong ones", async () => {
    const ok = await verifyCredentials(`alpha-${tag}@example.test`, "password123");
    expect(ok?.organizationId).toBe(A.orgId);
    expect(ok?.role).toBe("ORG_ADMIN");
    expect(await verifyCredentials(`alpha-${tag}@example.test`, "wrong")).toBeNull();
    expect(await verifyCredentials("nobody@example.test", "password123")).toBeNull();
  });
  it("stores a bcrypt hash, never the plain password", async () => {
    const u = await prisma.user.findUniqueOrThrow({ where: { id: A.actor.userId } });
    expect(u.passwordHash).toMatch(/^\$2[aby]\$/);
    expect(u.passwordHash).not.toContain("password123");
  });
  it("a user can only have one membership", async () => {
    await expect(
      prisma.membership.create({
        data: { organizationId: B.orgId, userId: A.actor.userId, role: "VIEWER" },
      })
    ).rejects.toThrow();
  });
});

describe("cross-organization isolation (service layer)", () => {
  it("project lists never include another org's projects", async () => {
    const a = await listProjects(A.actor);
    const b = await listProjects(B.actor);
    expect(a.map((p) => p.id)).toContain(A.projectId);
    expect(a.map((p) => p.id)).not.toContain(B.projectId);
    expect(b.map((p) => p.id)).not.toContain(A.projectId);
  });
  it("another org's admin cannot read, rename or delete a project by id", async () => {
    await expect(getProject(B.actor, A.projectId)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(renameProject(B.actor, A.projectId, "hacked")).rejects.toBeInstanceOf(
      ForbiddenError
    );
    await expect(deleteProject(B.actor, A.projectId)).rejects.toBeInstanceOf(ForbiddenError);
    const still = await prisma.project.findUniqueOrThrow({ where: { id: A.projectId } });
    expect(still.name).toBe("alpha Secret Project");
  });
  it("non-existent and foreign project ids are indistinguishable", async () => {
    const foreign = await getProject(B.actor, A.projectId).catch((e: Error) => e.message);
    const missing = await getProject(B.actor, "does-not-exist").catch((e: Error) => e.message);
    expect(foreign).toBe(missing);
  });
  it("user listing and role changes are limited to the actor's org", async () => {
    const users = await listOrgUsers(B.actor);
    expect(users.every((m) => m.organizationId === B.orgId)).toBe(true);
    await expect(changeUserRole(B.actor, aMember.userId, "ORG_ADMIN")).rejects.toBeInstanceOf(
      ForbiddenError
    );
    const m = await prisma.membership.findFirstOrThrow({ where: { userId: aMember.userId } });
    expect(m.role).toBe("TEAM_MEMBER");
  });
  it("non-admins cannot manage users in their own org", async () => {
    await expect(listOrgUsers(aMember)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      createOrgUser(aMember, {
        name: "x",
        email: `x-${tag}@example.test`,
        password: "password123",
        role: "VIEWER",
      })
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
  it("a team member without membership cannot see the project; with membership they can", async () => {
    expect(await listProjects(aMember)).toHaveLength(0);
    await expect(getProject(aMember, A.projectId)).rejects.toBeInstanceOf(ForbiddenError);
    await prisma.projectMember.create({
      data: { projectId: A.projectId, userId: aMember.userId, role: "CONTRIBUTOR" },
    });
    expect((await getProject(aMember, A.projectId)).id).toBe(A.projectId);
    await expect(renameProject(aMember, A.projectId, "nope")).rejects.toBeInstanceOf(
      ForbiddenError
    );
  });
  it("the last Org Admin cannot be demoted", async () => {
    await expect(changeUserRole(A.actor, A.actor.userId, "VIEWER")).rejects.toBeInstanceOf(
      ForbiddenError
    );
  });
});

describe("forOrg() defense-in-depth extension", () => {
  it("auto-scopes reads on tenant models, even with no explicit filter", async () => {
    const seenByB = await forOrg(B.orgId).project.findMany();
    expect(seenByB.every((p) => p.organizationId === B.orgId)).toBe(true);
    expect(seenByB.map((p) => p.id)).not.toContain(A.projectId);
  });
  it("cannot fetch another org's row by unique id", async () => {
    expect(await forOrg(B.orgId).project.findFirst({ where: { id: A.projectId } })).toBeNull();
  });
  it("cannot update or delete another org's row", async () => {
    await expect(
      forOrg(B.orgId).project.update({ where: { id: A.projectId }, data: { name: "x" } })
    ).rejects.toThrow();
    expect((await forOrg(B.orgId).project.deleteMany({ where: { id: A.projectId } })).count).toBe(
      0
    );
  });
  it("forces organizationId on create, ignoring a spoofed value", async () => {
    const created = await forOrg(B.orgId).calendar.create({
      data: { organizationId: A.orgId, name: "spoof" },
    });
    expect(created.organizationId).toBe(B.orgId);
  });
});

describe("audit log", () => {
  it("records create/update/delete with before/after, scoped per org", async () => {
    await renameProject(A.actor, A.projectId, "alpha renamed");
    const rows = await prisma.auditLog.findMany({
      where: { organizationId: A.orgId, entityType: "Project", entityId: A.projectId },
      orderBy: { createdAt: "asc" },
    });
    expect(rows.map((r) => r.action)).toEqual(["CREATE", "UPDATE"]);
    expect(rows[1].before).toMatchObject({ name: "alpha Secret Project" });
    expect(rows[1].after).toMatchObject({ name: "alpha renamed" });
    expect(rows[1].userId).toBe(A.actor.userId);
    const leaked = await prisma.auditLog.count({
      where: { organizationId: B.orgId, entityId: A.projectId },
    });
    expect(leaked).toBe(0);
  });
  it("never stores password hashes in the audit log", async () => {
    const rows = await prisma.auditLog.findMany({
      where: { organizationId: A.orgId, entityType: "User" },
    });
    expect(rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(rows)).not.toMatch(/[$]2[aby][$]/);
  });
});
