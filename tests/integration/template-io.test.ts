import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { createOrgUser, signupOrganization, type Actor } from "@/server/accounts";
import { createProjectFromIntake, generatePlan } from "@/server/wizard";
import { generateStakeholders } from "@/server/stakeholders";
import { generateRaci, generateRiskRegister, generateCommsPlan } from "@/server/governance";
import {
  exportTemplate,
  importTemplate,
  listTemplates,
  loadTemplateContent,
  saveProjectAsTemplate,
} from "@/server/templates";
import { ForbiddenError } from "@/lib/auth/permissions";
import { TEMPLATE_LIMITS, parseTemplateFile } from "@/lib/templates/schema";
import { resetRateLimits } from "@/lib/ai/rate-limit";

// Template JSON export and import: the same strict schema both ways, a size limit, and nothing decided by the file.
const tag = `tio${Date.now()}`;
const originalProvider = process.env.AI_DEFAULT_PROVIDER;
const orgIds: string[] = [];
let admin: Actor;
let pm1: Actor;
let pm2: Actor;
let member: Actor;
let viewer: Actor;
let adminB: Actor;
let id = "";
let exported = "";
const NAME = "Export me / v1: draft?";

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
async function addUser(
  by: Actor,
  label: string,
  role: "PROJECT_MANAGER" | "TEAM_MEMBER" | "VIEWER"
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
  process.env.AI_DEFAULT_PROVIDER = "none";
  admin = await org("tioa");
  adminB = await org("tiob");
  pm1 = await addUser(admin, "tiopm1", "PROJECT_MANAGER");
  pm2 = await addUser(admin, "tiopm2", "PROJECT_MANAGER");
  member = await addUser(admin, "tiomem", "TEAM_MEMBER");
  viewer = await addUser(admin, "tioview", "VIEWER");
  resetRateLimits();
  const p = await createProjectFromIntake(pm1, {
    name: "Export source",
    description: "Two-day conference for 300 attendees with venue, agenda and registration.",
    type: "EVENT_CONFERENCE",
    currency: "USD",
    scale: "MEDIUM",
    pmPosition: "Project Manager",
  });
  await generatePlan(pm1, p.id);
  await generateStakeholders(pm1, p.id);
  await generateRaci(pm1, p.id);
  await generateRiskRegister(pm1, p.id);
  await generateCommsPlan(pm1, p.id);
  id = (await saveProjectAsTemplate(pm1, p.id, { name: NAME, description: "Two-day event" })).ref;
  exported = (await exportTemplate(pm1, id)).body.toString("utf8");
}, 240_000);

afterAll(async () => {
  if (originalProvider === undefined) delete process.env.AI_DEFAULT_PROVIDER;
  else process.env.AI_DEFAULT_PROVIDER = originalProvider;
  for (const o of orgIds) {
    await prisma.project.deleteMany({ where: { organizationId: o } });
    await prisma.organization.delete({ where: { id: o } }).catch(() => {});
  }
  await prisma.$disconnect();
});

describe("export", () => {
  it("writes a file in the template format with a safe file name, and audits it", async () => {
    const f = await exportTemplate(pm1, id);
    expect(f.contentType).toBe("application/json");
    expect(f.fileName).toMatch(/^[A-Za-z0-9._-]+\.template\.json$/);
    const file = parseTemplateFile(JSON.parse(f.body.toString("utf8")));
    expect(file.name).toBe(NAME);
    expect(file.projectType).toBe("EVENT_CONFERENCE");
    expect(
      await prisma.auditLog.count({
        where: { organizationId: admin.organizationId, entityType: "TemplateExport", entityId: id },
      })
    ).toBeGreaterThan(0);
  });

  it("a built-in template exports too", async () => {
    const b = await exportTemplate(pm1, "builtin:OFFICE_RELOCATION");
    expect(parseTemplateFile(JSON.parse(b.body.toString("utf8"))).projectType).toBe(
      "OFFICE_RELOCATION"
    );
  });

  it("follows the library's rules: private to its owner, one organization, template:use", async () => {
    await expect(exportTemplate(pm2, id)).rejects.toThrow(ForbiddenError);
    await expect(exportTemplate(adminB, id)).rejects.toThrow(ForbiddenError);
    await expect(exportTemplate(member, id)).rejects.toThrow(ForbiddenError);
    await expect(exportTemplate(viewer, id)).rejects.toThrow(ForbiddenError);
    await expect(exportTemplate(pm1, "no-such")).rejects.toThrow(ForbiddenError);
  });
});

describe("import", () => {
  it("imports what it exported: a private template of the importer, new id, same content", async () => {
    const copy = await importTemplate(pm2, exported);
    expect(copy.ref).not.toBe(id);
    expect(copy.kind).toBe("PRIVATE");
    expect(copy.isMine).toBe(true);
    expect(copy.name).toBe(NAME);
    const a = await loadTemplateContent(pm1, id);
    const b = await loadTemplateContent(pm2, copy.ref);
    expect(b.content).toEqual(a.content);
    const row = await prisma.template.findUniqueOrThrow({ where: { id: copy.ref } });
    expect(row.createdById).toBe(pm2.userId);
    expect(row.organizationId).toBe(pm2.organizationId);
    expect(
      await prisma.auditLog.count({ where: { entityType: "Template", entityId: copy.ref } })
    ).toBe(1);
  });

  it("the file decides nothing but its content: an owner, organization, visibility or id in it is refused", async () => {
    const file = JSON.parse(exported);
    for (const extra of [
      { organizationId: adminB.organizationId },
      { visibility: "ORG_SHARED" },
      { createdById: admin.userId },
      { id: "chosen-id" },
    ])
      await expect(importTemplate(pm1, JSON.stringify({ ...file, ...extra }))).rejects.toThrow(
        /Invalid template/
      );
    expect(await prisma.template.count({ where: { id: "chosen-id" } })).toBe(0);
  });

  it("replaces the keys of an imported file with canonical ones", async () => {
    const text = exported.replaceAll('"a1"', '"first-activity"');
    expect(text).toContain("first-activity");
    const t = await importTemplate(pm1, text);
    const row = await prisma.template.findUniqueOrThrow({ where: { id: t.ref } });
    expect(JSON.stringify(row.structure)).not.toContain("first-activity");
    expect(JSON.stringify(row.structure)).toContain('"a1"');
  });

  it("refuses a file that is too large, before it parses it", async () => {
    await expect(importTemplate(pm1, " ".repeat(TEMPLATE_LIMITS.fileBytes + 1))).rejects.toThrow(
      /too large/
    );
    const padded = JSON.stringify({
      ...JSON.parse(exported),
      pad: "x".repeat(TEMPLATE_LIMITS.fileBytes),
    });
    await expect(importTemplate(pm1, padded)).rejects.toThrow(/too large/);
  });

  it("refuses text that is not a template file, a newer version, and invalid content", async () => {
    const before = await prisma.template.count({ where: { organizationId: admin.organizationId } });
    await expect(importTemplate(pm1, "not json {")).rejects.toThrow(/not valid JSON/);
    await expect(importTemplate(pm1, "[]")).rejects.toThrow(/not a PMO Planner/);
    await expect(importTemplate(pm1, JSON.stringify({ format: "other" }))).rejects.toThrow(
      /not a PMO Planner/
    );
    const f = JSON.parse(exported);
    await expect(
      importTemplate(pm1, JSON.stringify({ ...f, content: { ...f.content, schemaVersion: 2 } }))
    ).rejects.toThrow(/Unsupported template version 2/);
    const mail = structuredClone(f);
    mail.content.activities[2].description = "write to boss@example.com";
    await expect(importTemplate(pm1, JSON.stringify(mail))).rejects.toThrow(/e-mail/);
    const ghost = structuredClone(f);
    ghost.content.activities[1].dependencies.push({
      predecessorKey: "ghost",
      type: "FS",
      lagDays: 0,
    });
    await expect(importTemplate(pm1, JSON.stringify(ghost))).rejects.toThrow(/Unknown predecessor/);
    await expect(
      importTemplate(pm1, JSON.stringify({ ...f, projectType: "ROCKET" }))
    ).rejects.toThrow(/Invalid template/);
    // None of the refused files stored anything.
    expect(await prisma.template.count({ where: { organizationId: admin.organizationId } })).toBe(
      before
    );
  });

  it("needs template:use, and an imported template shows in the importer's library only", async () => {
    await expect(importTemplate(member, exported)).rejects.toThrow(ForbiddenError);
    await expect(importTemplate(viewer, exported)).rejects.toThrow(ForbiddenError);
    const mine = await importTemplate(pm2, exported);
    expect((await listTemplates(pm2)).map((t) => t.ref)).toContain(mine.ref);
    expect((await listTemplates(pm1)).map((t) => t.ref)).not.toContain(mine.ref);
    expect((await listTemplates(adminB)).map((t) => t.ref)).not.toContain(mine.ref);
  });
});
