import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { createOrgUser, signupOrganization, type Actor } from "@/server/accounts";
import { createProjectFromIntake, generatePlan } from "@/server/wizard";
import {
  TemplateError,
  listTemplateVersions,
  restoreTemplateVersion,
  saveProjectAsTemplate,
  setTemplateArchived,
  setTemplatePublished,
  updateTemplateFromProject,
} from "@/server/templates";
import { ForbiddenError } from "@/lib/auth/permissions";
import { resetRateLimits } from "@/lib/ai/rate-limit";

// Template version history: the old content is kept (append-only), restoring is a new version, and the permission, tenant,
// archive and concurrency rules hold.
const tag = `tv${Date.now()}`;
const originalProvider = process.env.AI_DEFAULT_PROVIDER;
const orgIds: string[] = [];
let admin: Actor;
let pm1: Actor; // owns the templates
let pm2: Actor; // another PM of the same organization
let viewer: Actor;
let adminB: Actor;
let projectA = ""; // an event: 13+ work packages
let projectB = ""; // an IT implementation: a different structure
let foreign = ""; // a project of the other organization
let projectC = ""; // a project of pm2: pm2 may VIEW it, so only the template rule can refuse pm2
let tplId = "";
let originalStructure: unknown;

async function org(label: string): Promise<Actor> {
  const { organization, user } = await signupOrganization({
    name: label,
    email: `${label}-${tag}@example.test`,
    password: "password123",
    organizationName: `${label} ${tag}`,
  });
  orgIds.push(organization.id);
  return { userId: user.id, organizationId: organization.id, role: "ORG_ADMIN" };
}
async function member(a: Actor, role: Actor["role"], label: string): Promise<Actor> {
  const u = await createOrgUser(a, {
    name: label,
    email: `${label}-${tag}@example.test`,
    password: "password123",
    role,
  });
  return { userId: u.user.id, organizationId: a.organizationId, role };
}
const intake = (name: string, type: "EVENT_CONFERENCE" | "IT_IMPLEMENTATION") => ({
  name,
  description: "A project used to check the template version history.",
  type,
  currency: "USD" as const,
  scale: "MEDIUM" as const,
  pmPosition: "Project Manager" as const,
});

beforeAll(async () => {
  process.env.AI_DEFAULT_PROVIDER = "none";
  resetRateLimits();
  admin = await org("tvadmin");
  adminB = await org("tvadminb");
  pm1 = await member(admin, "PROJECT_MANAGER", "tvpm1");
  pm2 = await member(admin, "PROJECT_MANAGER", "tvpm2");
  viewer = await member(admin, "VIEWER", "tvviewer");
  projectA = (await createProjectFromIntake(pm1, intake(`TV A ${tag}`, "EVENT_CONFERENCE"))).id;
  await generatePlan(pm1, projectA);
  projectB = (await createProjectFromIntake(pm1, intake(`TV B ${tag}`, "IT_IMPLEMENTATION"))).id;
  await generatePlan(pm1, projectB);
  foreign = (await createProjectFromIntake(adminB, intake(`TV foreign ${tag}`, "EVENT_CONFERENCE")))
    .id;
  await generatePlan(adminB, foreign);
  projectC = (await createProjectFromIntake(pm2, intake(`TV C ${tag}`, "IT_IMPLEMENTATION"))).id;
  await generatePlan(pm2, projectC);
  const t = await saveProjectAsTemplate(pm1, projectA, { name: `TV template ${tag}` });
  tplId = t.ref;
  originalStructure = (await prisma.template.findUniqueOrThrow({ where: { id: tplId } })).structure;
}, 240_000);

afterAll(async () => {
  if (originalProvider === undefined) delete process.env.AI_DEFAULT_PROVIDER;
  else process.env.AI_DEFAULT_PROVIDER = originalProvider;
  await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });
  await prisma.$disconnect();
});

const current = () => prisma.template.findUniqueOrThrow({ where: { id: tplId } });

describe("history of a template", () => {
  it("starts with one version, the current one", async () => {
    const v = await listTemplateVersions(pm1, tplId);
    expect(v.map((x) => [x.version, x.current])).toEqual([[1, true]]);
    expect((await current()).version).toBe(1);
  });

  it("replacing the content from a project keeps the old content as a version", async () => {
    const r = await updateTemplateFromProject(pm1, tplId, projectB, "Switched to the IT plan");
    expect(r.ref).toBe(tplId);
    const row = await current();
    expect(row.version).toBe(2);
    expect(JSON.stringify(row.structure)).not.toBe(JSON.stringify(originalStructure));
    const v1 = await prisma.templateVersion.findUniqueOrThrow({
      where: { templateId_version: { templateId: tplId, version: 1 } },
    });
    expect(v1.structure).toEqual(originalStructure); // exactly what it was
    expect(v1.note).toBe("Switched to the IT plan");
    expect(v1.createdById).toBe(pm1.userId);
    const list = await listTemplateVersions(pm1, tplId);
    expect(list.map((x) => [x.version, x.current])).toEqual([
      [2, true],
      [1, false],
    ]);
    expect(list[1].changedByName).toContain("tvpm1");
    expect(list[1].canRestore).toBe(true);
    expect(list[0].counts.activities).not.toBe(list[1].counts.activities);
  });

  it("restoring an older version makes it current as a NEW version; nothing is lost", async () => {
    await restoreTemplateVersion(pm1, tplId, 1);
    const row = await current();
    expect(row.version).toBe(3);
    expect(row.structure).toEqual(originalStructure);
    const list = await listTemplateVersions(pm1, tplId);
    expect(list.map((x) => x.version)).toEqual([3, 2, 1]);
    // version 2 (the IT plan) is still there and can be brought back
    const v2 = await prisma.templateVersion.findUniqueOrThrow({
      where: { templateId_version: { templateId: tplId, version: 2 } },
    });
    expect(v2.note).toContain("restore of version 1");
    await restoreTemplateVersion(pm1, tplId, 2, "Back to the IT plan");
    expect((await current()).version).toBe(4);
    expect(JSON.stringify((await current()).structure)).not.toBe(JSON.stringify(originalStructure));
    await restoreTemplateVersion(pm1, tplId, 1); // and again: version 5
    expect((await current()).version).toBe(5);
  });

  it("refuses the current version, a missing one and nonsense", async () => {
    await expect(restoreTemplateVersion(pm1, tplId, 5)).rejects.toThrow(/already the current/);
    await expect(restoreTemplateVersion(pm1, tplId, 99)).rejects.toThrow(/does not exist/);
    for (const bad of [0, -1, 1.5, Number.NaN])
      await expect(restoreTemplateVersion(pm1, tplId, bad)).rejects.toBeInstanceOf(TemplateError);
  });

  it("a version is never changed after it is written (a database rule)", async () => {
    await expect(
      prisma.$executeRaw`UPDATE "TemplateVersion" SET "note" = 'tampered' WHERE "templateId" = ${tplId}`
    ).rejects.toThrow(/cannot be changed/);
  });

  it("audit rows say what happened and never carry the content", async () => {
    const rows = await prisma.auditLog.findMany({
      where: { organizationId: admin.organizationId, entityType: "Template", entityId: tplId },
      orderBy: { createdAt: "asc" },
    });
    const vias = rows.map((r) => (r.after as { via?: string } | null)?.via);
    expect(vias).toContain("update-from-project");
    expect(vias).toContain("restore-version");
    // No work-package name of the template (content) appears in any audit row: only metadata and counts.
    const names = (originalStructure as { activities: { name: string }[] }).activities
      .map((x) => x.name)
      .filter((n) => n.length > 12);
    expect(names.length).toBeGreaterThan(5);
    for (const r of rows) {
      const text = JSON.stringify([r.before, r.after]);
      for (const n of names) expect(text, n).not.toContain(n);
      expect(text.length).toBeLessThan(2000);
    }
  });
});

describe("who may do it", () => {
  it("only the owner or an Org Admin changes the content; another PM and a viewer cannot", async () => {
    await expect(updateTemplateFromProject(pm2, tplId, projectB)).rejects.toBeInstanceOf(
      ForbiddenError
    );
    await expect(restoreTemplateVersion(pm2, tplId, 1)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(updateTemplateFromProject(viewer, tplId, projectB)).rejects.toBeInstanceOf(
      ForbiddenError
    );
    const before = (await current()).version;
    // the Org Admin may (they own every template of the organization)
    await updateTemplateFromProject(admin, tplId, projectB, "Admin update").catch((e) => {
      throw e;
    });
    expect((await current()).version).toBe(before + 1);
  });

  it("a shared template's history is visible to the organization, but only managers can restore", async () => {
    await setTemplatePublished(admin, tplId, true);
    const asPm2 = await listTemplateVersions(pm2, tplId);
    expect(asPm2.length).toBeGreaterThan(1);
    expect(asPm2.every((v) => v.canRestore === false)).toBe(true);
    const asOwner = await listTemplateVersions(pm1, tplId);
    expect(asOwner.some((v) => v.canRestore)).toBe(true);
    await expect(restoreTemplateVersion(pm2, tplId, 1)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(updateTemplateFromProject(pm2, tplId, projectC)).rejects.toBeInstanceOf(
      ForbiddenError
    );
    await setTemplatePublished(admin, tplId, false);
  });

  it("another organization sees nothing: the same refusal as a template that does not exist", async () => {
    await expect(listTemplateVersions(adminB, tplId)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(updateTemplateFromProject(adminB, tplId, foreign)).rejects.toBeInstanceOf(
      ForbiddenError
    );
    await expect(restoreTemplateVersion(adminB, tplId, 1)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("the source project must be one the actor may view (another organization's is refused)", async () => {
    const before = (await current()).version;
    await expect(updateTemplateFromProject(pm1, tplId, foreign)).rejects.toBeInstanceOf(
      ForbiddenError
    );
    expect((await current()).version).toBe(before);
  });

  it("a built-in template has no history", async () => {
    await expect(listTemplateVersions(pm1, "builtin:EVENT_CONFERENCE")).rejects.toBeInstanceOf(
      ForbiddenError
    );
    await expect(
      updateTemplateFromProject(pm1, "builtin:EVENT_CONFERENCE", projectA)
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("an archived template cannot be changed until it is restored", async () => {
    await setTemplateArchived(pm1, tplId, true);
    await expect(updateTemplateFromProject(pm1, tplId, projectB)).rejects.toThrow(
      /Restore the template/
    );
    await expect(restoreTemplateVersion(pm1, tplId, 1)).rejects.toThrow(/Restore the template/);
    const list = await listTemplateVersions(pm1, tplId);
    expect(list.every((v) => v.canRestore === false)).toBe(true);
    await setTemplateArchived(pm1, tplId, false);
  });

  it("a note cannot hold an e-mail address or be very long", async () => {
    await expect(
      updateTemplateFromProject(pm1, tplId, projectB, "ask a@b.example")
    ).rejects.toThrow(/e-mail/);
    await expect(updateTemplateFromProject(pm1, tplId, projectB, "x".repeat(301))).rejects.toThrow(
      /too long/
    );
  });
});

describe("two people at once", () => {
  it("only one of two simultaneous updates wins; the other is told to reload; no version is lost", async () => {
    const before = (await current()).version;
    const results = await Promise.allSettled([
      updateTemplateFromProject(pm1, tplId, projectB, "racer one"),
      updateTemplateFromProject(admin, tplId, projectB, "racer two"),
    ]);
    const ok = results.filter((r) => r.status === "fulfilled");
    const bad = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
    expect(ok).toHaveLength(1);
    expect(bad).toHaveLength(1);
    expect(bad[0].reason).toBeInstanceOf(TemplateError);
    expect((bad[0].reason as Error).message).toMatch(/Someone else changed/);
    expect((await current()).version).toBe(before + 1);
    const versions = await prisma.templateVersion.findMany({
      where: { templateId: tplId },
      orderBy: { version: "asc" },
    });
    expect(versions.map((v) => v.version)).toEqual(Array.from({ length: before }, (_, i) => i + 1));
  });
});

describe("deleting a template", () => {
  it("takes its versions with it", async () => {
    expect(await prisma.templateVersion.count({ where: { templateId: tplId } })).toBeGreaterThan(0);
    await prisma.template.delete({ where: { id: tplId } });
    expect(await prisma.templateVersion.count({ where: { templateId: tplId } })).toBe(0);
  });
});
