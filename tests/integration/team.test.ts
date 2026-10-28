import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { createOrgUser, signupOrganization, type Actor } from "@/server/accounts";
import { createProject } from "@/server/projects";
import { ForbiddenError } from "@/lib/auth/permissions";
import { addMember, changeMemberRole, listTeam, removeMember, TeamError } from "@/server/team";

const tag = `tm${Date.now()}`;
const orgIds: string[] = [];
let admin: Actor;
let pm: Actor; // owns the project
let otherPm: Actor; // same org, not on the project
let member: Actor;
let outsider: Actor; // other organization
let projectId = "";
let memberId = "";
let otherPmId = "";

async function signup(label: string): Promise<Actor> {
  const { organization, user } = await signupOrganization({
    name: label,
    email: `${label}-${tag}@example.test`,
    password: "password123",
    organizationName: `${label} ${tag}`,
  });
  orgIds.push(organization.id);
  return { userId: user.id, organizationId: organization.id, role: "ORG_ADMIN" };
}

async function addUser(
  by: Actor,
  label: string,
  role: "PROJECT_MANAGER" | "TEAM_MEMBER"
): Promise<Actor> {
  const { user } = await createOrgUser(by, {
    name: label,
    email: `${label}-${tag}@example.test`,
    password: "password123",
    role,
  });
  return { userId: user.id, organizationId: by.organizationId, role };
}

beforeAll(async () => {
  admin = await signup("tma");
  outsider = await signup("tmo");
  pm = await addUser(admin, "tmpm", "PROJECT_MANAGER");
  otherPm = await addUser(admin, "tmpm2", "PROJECT_MANAGER");
  member = await addUser(admin, "tmmem", "TEAM_MEMBER");
  const p = await createProject(pm, { name: "Team project", description: "d", type: "CUSTOM" });
  projectId = p.id;
  memberId = member.userId;
  otherPmId = otherPm.userId;
});

afterAll(async () => {
  for (const id of orgIds) await prisma.organization.delete({ where: { id } }).catch(() => {});
  await prisma.$disconnect();
});

describe("project team management", () => {
  it("the owner can add a member, who then sees the project and the team", async () => {
    await expect(listTeam(member, projectId)).rejects.toBeInstanceOf(ForbiddenError);
    const row = await addMember(pm, projectId, memberId, "CONTRIBUTOR");
    expect(row.role).toBe("CONTRIBUTOR");
    const team = await listTeam(member, projectId);
    expect(team.owner.id).toBe(pm.userId);
    expect(team.members.map((m) => m.userId)).toEqual([memberId]);
    expect(team.canManage).toBe(false);
    expect(team.candidates).toEqual([]); // non-managers are not given the user directory
  });
  it("managers get the list of people who could still be added", async () => {
    const team = await listTeam(pm, projectId);
    expect(team.canManage).toBe(true);
    const ids = team.candidates.map((c) => c.id);
    expect(ids).toContain(otherPmId);
    expect(ids).not.toContain(pm.userId);
    expect(ids).not.toContain(memberId);
  });
  it("a contributor cannot change the team", async () => {
    await expect(addMember(member, projectId, otherPmId, "VIEWER")).rejects.toBeInstanceOf(
      ForbiddenError
    );
    const row = await prisma.projectMember.findFirstOrThrow({
      where: { projectId, userId: memberId },
    });
    await expect(changeMemberRole(member, projectId, row.id, "EDITOR")).rejects.toBeInstanceOf(
      ForbiddenError
    );
    await expect(removeMember(member, projectId, row.id)).rejects.toBeInstanceOf(ForbiddenError);
  });
  it("a PM who is not on the project cannot manage or even see it", async () => {
    await expect(listTeam(otherPm, projectId)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(addMember(otherPm, projectId, otherPmId, "EDITOR")).rejects.toBeInstanceOf(
      ForbiddenError
    );
  });
  it("rejects duplicates, the owner, and invalid roles", async () => {
    await expect(addMember(pm, projectId, memberId, "VIEWER")).rejects.toBeInstanceOf(TeamError);
    await expect(addMember(pm, projectId, pm.userId, "VIEWER")).rejects.toThrow(/owner/);
    await expect(addMember(pm, projectId, otherPmId, "OWNER" as "VIEWER")).rejects.toBeInstanceOf(
      TeamError
    );
    expect(
      await prisma.projectMember.count({ where: { projectId, userId: { not: pm.userId } } })
    ).toBe(1);
  });
  it("cannot add a person from another organization", async () => {
    await expect(addMember(pm, projectId, outsider.userId, "VIEWER")).rejects.toBeInstanceOf(
      ForbiddenError
    );
    expect(
      await prisma.projectMember.count({ where: { projectId, userId: outsider.userId } })
    ).toBe(0);
  });
  it("another organization cannot read or change this team", async () => {
    await expect(listTeam(outsider, projectId)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(addMember(outsider, projectId, outsider.userId, "VIEWER")).rejects.toBeInstanceOf(
      ForbiddenError
    );
  });
  it("changing a role takes effect immediately; every change is audited", async () => {
    const row = await prisma.projectMember.findFirstOrThrow({
      where: { projectId, userId: memberId },
    });
    const upd = await changeMemberRole(pm, projectId, row.id, "EDITOR");
    expect(upd.role).toBe("EDITOR");
    const log = await prisma.auditLog.findFirst({
      where: { entityType: "ProjectMember", entityId: row.id, action: "UPDATE" },
    });
    expect(log?.before).toMatchObject({ role: "CONTRIBUTOR" });
    expect(log?.after).toMatchObject({ role: "EDITOR" });
  });
  it("a member id from a different project cannot be changed or removed through this one", async () => {
    const p2 = await createProject(otherPm, { name: "Other", description: "d", type: "CUSTOM" });
    const foreign = await addMember(otherPm, p2.id, memberId, "VIEWER");
    await expect(changeMemberRole(pm, projectId, foreign.id, "EDITOR")).rejects.toBeInstanceOf(
      ForbiddenError
    );
    await expect(removeMember(pm, projectId, foreign.id)).rejects.toBeInstanceOf(ForbiddenError);
    expect((await prisma.projectMember.findUniqueOrThrow({ where: { id: foreign.id } })).role).toBe(
      "VIEWER"
    );
  });
  it("the owner row cannot be demoted or removed", async () => {
    const ownerRow = await prisma.projectMember.findFirstOrThrow({
      where: { projectId, userId: pm.userId },
    });
    await expect(changeMemberRole(admin, projectId, ownerRow.id, "VIEWER")).rejects.toBeInstanceOf(
      TeamError
    );
    await expect(removeMember(admin, projectId, ownerRow.id)).rejects.toBeInstanceOf(TeamError);
    expect(
      (await prisma.projectMember.findUniqueOrThrow({ where: { id: ownerRow.id } })).role
    ).toBe("OWNER");
  });
  it("removing a member ends their access", async () => {
    const row = await prisma.projectMember.findFirstOrThrow({
      where: { projectId, userId: memberId },
    });
    await removeMember(pm, projectId, row.id);
    await expect(listTeam(member, projectId)).rejects.toBeInstanceOf(ForbiddenError);
    expect(
      await prisma.auditLog.count({ where: { entityType: "ProjectMember", entityId: row.id } })
    ).toBe(3);
  });
});
