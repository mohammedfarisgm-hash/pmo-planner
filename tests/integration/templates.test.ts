import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { createOrgUser, signupOrganization, type Actor } from "@/server/accounts";
import {
  createProjectFromIntake,
  generatePlan,
  saveAnswers,
  generateQuestions,
} from "@/server/wizard";
import { generateStakeholders, loadStakeholders, saveStakeholders } from "@/server/stakeholders";
import { generateCommsPlan, generateRaci, generateRiskRegister } from "@/server/governance";
import {
  TemplateError,
  duplicateTemplate,
  getTemplate,
  listTemplates,
  loadTemplateContent,
  renameTemplate,
  saveProjectAsTemplate,
  setTemplateArchived,
  setTemplatePublished,
} from "@/server/templates";
import { ForbiddenError } from "@/lib/auth/permissions";
import { TemplateFormatError } from "@/lib/templates/schema";
import { resetRateLimits } from "@/lib/ai/rate-limit";

// The template library: permissions, tenant isolation, audit, validation on read and the no-personal-data rule.
const tag = `tp${Date.now()}`;
const originalProvider = process.env.AI_DEFAULT_PROVIDER;
const orgIds: string[] = [];
let admin: Actor; // org admin of org A
let pm1: Actor; // project manager A, owns the source project
let pm2: Actor; // another project manager in org A
let member: Actor; // team member: no template access
let viewer: Actor;
let adminB: Actor; // another organization
let projectId = "";
let foreignProjectId = "";
let ownerNames: { pm1: string; zainab: string };

const CANARY = {
  projectName: "Canary Conference 2027",
  description: "CANARY-INTAKE-TEXT: a two-day conference for 300 attendees with a venue.",
  constraints: "CANARY-CONSTRAINTS",
  deliverables: "CANARY-DELIVERABLES",
  dept: "CANARY-DEPT",
  answer: "CANARY-ANSWER",
  person: "Zainab Alfarsi",
  email: "zainab.alfarsi@canary-corp.example",
  pm: "Karim Alotaibi",
  assignee: "Omar Alghamdi",
};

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
  name: string,
  label: string,
  role: "PROJECT_MANAGER" | "TEAM_MEMBER" | "VIEWER"
): Promise<Actor> {
  const { user } = await createOrgUser(by, {
    name,
    email: `${label}-${tag}@example.test`,
    password: "password123",
    role,
  });
  return { userId: user.id, organizationId: by.organizationId, role };
}

beforeAll(async () => {
  process.env.AI_DEFAULT_PROVIDER = "none"; // the built-in templates answer
  admin = await org("tpa");
  adminB = await org("tpb");
  pm1 = await addUser(admin, CANARY.pm, "tppm1", "PROJECT_MANAGER");
  pm2 = await addUser(admin, "Second Manager", "tppm2", "PROJECT_MANAGER");
  member = await addUser(admin, "Team Member", "tpmem", "TEAM_MEMBER");
  viewer = await addUser(admin, "View Only", "tpview", "VIEWER");
  const zainab = await addUser(admin, CANARY.person, "tpzainab", "TEAM_MEMBER");
  const omar = await addUser(admin, CANARY.assignee, "tpomar", "TEAM_MEMBER");
  ownerNames = { pm1: CANARY.pm, zainab: CANARY.person };

  resetRateLimits();
  const p = await createProjectFromIntake(pm1, {
    name: CANARY.projectName,
    description: CANARY.description,
    type: "EVENT_CONFERENCE",
    currency: "USD",
    scale: "MEDIUM",
    pmPosition: "Project Manager",
    constraints: CANARY.constraints,
    deliverables: CANARY.deliverables,
    departmentUnit: CANARY.dept,
    budgetAmount: 123456,
  });
  projectId = p.id;
  await generateQuestions(pm1, projectId);
  const qs = await prisma.intakeAnswer.findMany({ where: { projectId } });
  await saveAnswers(
    pm1,
    projectId,
    qs.map((a) => ({ id: a.id, answer: CANARY.answer, skipped: false }))
  );
  await generatePlan(pm1, projectId);
  await generateStakeholders(pm1, projectId);
  // A real person in the register: a name, a linked user, an e-mail.
  const reg = (await loadStakeholders(pm1, projectId)).rows;
  await saveStakeholders(pm1, projectId, [
    ...reg.map(({ quadrant: _q, ...r }) => r),
    {
      id: "new-zainab",
      name: CANARY.person,
      roleTitle: "Facilities Manager",
      isExternal: false,
      power: 3,
      interest: 4,
      attitude: "SUPPORTER" as const,
      concerns: `${CANARY.person} worries about the floor plan`,
      engagementStrategy: `Mail ${CANARY.email} weekly`,
      linkedUserId: zainab.userId,
      contactEmail: CANARY.email,
    },
  ]);
  await generateRaci(pm1, projectId);
  await generateRiskRegister(pm1, projectId);
  await generateCommsPlan(pm1, projectId);
  // Dates, assignees and progress on the activities: none of it may reach a template.
  const acts = await prisma.activity.findMany({ where: { projectId }, orderBy: { order: "asc" } });
  await prisma.activity.update({
    where: { id: acts[3].id },
    data: {
      assigneeId: omar.userId,
      startNoEarlierThan: new Date("2027-01-19T00:00:00Z"),
      actualStart: new Date("2026-12-01T00:00:00Z"),
      percentComplete: 40,
      description: `Ask ${CANARY.person} (${CANARY.email}) for the floor plan; ${CANARY.assignee} reviews it`,
    },
  });
  await prisma.risk.updateMany({
    where: { projectId },
    data: { mitigationActions: `Escalate to ${CANARY.person}` },
  });
  const other = await createProjectFromIntake(adminB, {
    name: "Org B project",
    description: "A project of another organization, with a plan of its own.",
    type: "CUSTOM",
    currency: "USD",
    scale: "SMALL",
    pmPosition: "Project Manager",
  });
  foreignProjectId = other.id;
}, 240_000);

afterAll(async () => {
  if (originalProvider === undefined) delete process.env.AI_DEFAULT_PROVIDER;
  else process.env.AI_DEFAULT_PROVIDER = originalProvider;
  for (const id of orgIds) {
    await prisma.project.deleteMany({ where: { organizationId: id } });
    await prisma.organization.delete({ where: { id } }).catch(() => {});
  }
  await prisma.$disconnect();
});

const names = async (a: Actor, f = {}) => (await listTemplates(a, f)).map((t) => t.name);

describe("who can use the library", () => {
  it("needs template:use: a team member and a viewer have no access", async () => {
    for (const who of [member, viewer]) {
      await expect(listTemplates(who)).rejects.toThrow(ForbiddenError);
      await expect(saveProjectAsTemplate(who, projectId, { name: "x" })).rejects.toThrow(
        ForbiddenError
      );
      await expect(getTemplate(who, "builtin:EVENT_CONFERENCE")).rejects.toThrow(ForbiddenError);
    }
  });

  it("everyone with access sees the 13 built-in templates, read-only", async () => {
    const list = await listTemplates(pm2);
    const built = list.filter((t) => t.kind === "BUILT_IN");
    expect(built).toHaveLength(13);
    expect(built.every((t) => !t.canManage && !t.canPublish && !t.isMine)).toBe(true);
    const d = await getTemplate(pm2, "builtin:EVENT_CONFERENCE");
    expect(d.preview.workstreams.length).toBeGreaterThan(3);
    // A built-in template cannot be renamed, archived or published.
    await expect(renameTemplate(pm2, "builtin:EVENT_CONFERENCE", { name: "x" })).rejects.toThrow(
      ForbiddenError
    );
    await expect(setTemplateArchived(pm2, "builtin:EVENT_CONFERENCE", true)).rejects.toThrow(
      ForbiddenError
    );
    await expect(setTemplatePublished(admin, "builtin:EVENT_CONFERENCE", true)).rejects.toThrow(
      ForbiddenError
    );
    await expect(getTemplate(pm2, "builtin:NOPE")).rejects.toThrow(ForbiddenError);
  });

  it("filters by project type", async () => {
    const list = await listTemplates(pm1, { projectType: "OFFICE_RELOCATION" });
    expect(list).toHaveLength(1);
    expect(list[0].projectType).toBe("OFFICE_RELOCATION");
  });
});

describe("save as template, visibility and publishing", () => {
  let id = "";

  it("a PM saves their project as a PRIVATE template; the creator sees it, other PMs do not", async () => {
    const t = await saveProjectAsTemplate(pm1, projectId, {
      name: "Conference pattern",
      description: "Two-day event",
    });
    id = t.ref;
    expect(t.kind).toBe("PRIVATE");
    expect(t.isMine).toBe(true);
    expect(t.counts.activities).toBeGreaterThan(30);
    expect(t.counts.eventDays).toBe(2);
    expect(await names(pm1)).toContain("Conference pattern");
    expect(await names(pm2)).not.toContain("Conference pattern");
    await expect(getTemplate(pm2, id)).rejects.toThrow(ForbiddenError);
    await expect(duplicateTemplate(pm2, id)).rejects.toThrow(ForbiddenError);
    await expect(loadTemplateContent(pm2, id)).rejects.toThrow(ForbiddenError);
  });

  it("an Org Admin sees every template of the organization", async () => {
    const list = await listTemplates(admin);
    const t = list.find((x) => x.ref === id)!;
    expect(t.kind).toBe("PRIVATE");
    expect(t.ownerName).toBe(CANARY.pm);
    expect(t.canPublish).toBe(true);
  });

  it("only a project the actor can view can be saved; foreign and missing ids look the same", async () => {
    // pm2 is not a member of pm1's project.
    await expect(saveProjectAsTemplate(pm2, projectId, { name: "steal" })).rejects.toThrow(
      /project:view/
    );
    await expect(saveProjectAsTemplate(pm1, foreignProjectId, { name: "steal" })).rejects.toThrow(
      "Project not found"
    );
    await expect(saveProjectAsTemplate(pm1, "no-such-project", { name: "steal" })).rejects.toThrow(
      "Project not found"
    );
  });

  it("the owner cannot publish; an Org Admin can, and then everyone in the organization can use it", async () => {
    await expect(setTemplatePublished(pm1, id, true)).rejects.toThrow(/org:manage_templates/);
    const shared = await setTemplatePublished(admin, id, true);
    expect(shared.kind).toBe("ORG_SHARED");
    expect(await names(pm2)).toContain("Conference pattern");
    const got = await loadTemplateContent(pm2, id);
    expect(got.content.activities.length).toBeGreaterThan(30);
  });

  it("a shared template is edited only by its owner or an Org Admin; others use a private copy", async () => {
    await expect(renameTemplate(pm2, id, { name: "mine now" })).rejects.toThrow(/cannot change/);
    await expect(setTemplateArchived(pm2, id, true)).rejects.toThrow(/cannot change/);
    const renamed = await renameTemplate(pm1, id, { name: "Conference pattern v2" });
    expect(renamed.name).toBe("Conference pattern v2"); // the owner keeps edit rights after publishing
    const copy = await duplicateTemplate(pm2, id);
    expect(copy.kind).toBe("PRIVATE");
    expect(copy.isMine).toBe(true);
    expect(copy.name).toBe("Conference pattern v2 (copy)");
    expect(await names(pm1)).not.toContain("Conference pattern v2 (copy)"); // the copy is pm2's
    const edited = await renameTemplate(pm2, copy.ref, { name: "Our own version" });
    expect(edited.name).toBe("Our own version");
  });

  it("an Org Admin can unpublish and archive any template; archived ones are hidden and cannot be used", async () => {
    const back = await setTemplatePublished(admin, id, false);
    expect(back.kind).toBe("PRIVATE");
    expect(await names(pm2)).not.toContain("Conference pattern v2");
    await setTemplatePublished(admin, id, true);
    const arch = await setTemplateArchived(admin, id, true);
    expect(arch.archived).toBe(true);
    expect(await names(pm2)).not.toContain("Conference pattern v2");
    expect(await names(pm1)).not.toContain("Conference pattern v2");
    expect(await names(pm1, { includeArchived: true })).toContain("Conference pattern v2");
    await expect(loadTemplateContent(pm1, id)).rejects.toThrow(/archived/);
    await expect(setTemplatePublished(admin, id, true)).rejects.toThrow(/Restore/);
    const restored = await setTemplateArchived(pm1, id, false); // the owner can restore it
    expect(restored.archived).toBe(false);
  });

  it("a copy of a built-in template is an ordinary private template that remembers where it came from", async () => {
    const c = await duplicateTemplate(pm2, "builtin:PRODUCT_LAUNCH", "My launch");
    expect(c.kind).toBe("PRIVATE");
    expect(c.sourceBuiltIn).toBe("PRODUCT_LAUNCH");
    expect(c.projectType).toBe("PRODUCT_LAUNCH");
    expect(c.counts.activities).toBeGreaterThan(20);
    expect((await getTemplate(pm2, c.ref)).preview.workstreams.length).toBeGreaterThan(2);
  });

  it("validates names and descriptions", async () => {
    await expect(saveProjectAsTemplate(pm1, projectId, { name: "   " })).rejects.toThrow(
      TemplateError
    );
    await expect(
      saveProjectAsTemplate(pm1, projectId, { name: "mail me@example.com" })
    ).rejects.toThrow(/e-mail/);
    await expect(
      renameTemplate(pm1, id, { name: "ok", description: "x@y.example" })
    ).rejects.toThrow(/e-mail/);
  });

  it("counts how often a template was used, per organization", async () => {
    await prisma.templateUse.createMany({
      data: [
        { organizationId: admin.organizationId, templateId: id, usedById: pm2.userId },
        { organizationId: admin.organizationId, templateId: id, usedById: pm1.userId },
        { organizationId: admin.organizationId, builtIn: "EVENT_CONFERENCE", usedById: pm1.userId },
      ],
    });
    const list = await listTemplates(pm1);
    expect(list.find((t) => t.ref === id)!.usageCount).toBe(2);
    expect(list.find((t) => t.ref === "builtin:EVENT_CONFERENCE")!.usageCount).toBe(1);
    // Another organization's counts are its own.
    const other = await listTemplates(adminB);
    expect(other.find((t) => t.ref === "builtin:EVENT_CONFERENCE")!.usageCount).toBe(0);
  });

  it("every write is audited with metadata, never the template content", async () => {
    const rows = await prisma.auditLog.findMany({
      where: { organizationId: admin.organizationId, entityType: "Template", entityId: id },
      orderBy: { createdAt: "asc" },
    });
    const vias = rows.map((r) => (r.after as { via?: string } | null)?.via);
    expect(vias).toEqual(
      expect.arrayContaining([
        "save-as-template",
        "publish",
        "unpublish",
        "rename",
        "archive",
        "restore",
      ])
    );
    for (const r of rows) {
      const text = JSON.stringify([r.before, r.after]);
      expect(text).not.toContain("structure");
      expect(text).not.toContain("approverRole");
      expect(text).not.toContain("Venue");
    }
    expect(rows.every((r) => r.userId)).toBe(true);
  });
});

describe("tenant isolation", () => {
  let sharedId = "";
  beforeAll(async () => {
    const t = await saveProjectAsTemplate(pm1, projectId, { name: "Shared with org A" });
    await setTemplatePublished(admin, t.ref, true);
    sharedId = t.ref;
  });

  it("another organization cannot see, read, copy, rename, publish or archive a template, even a shared one", async () => {
    expect(await names(adminB)).not.toContain("Shared with org A");
    const missing = await getTemplate(adminB, "no-such-template").catch((e) => e);
    const foreign = await getTemplate(adminB, sharedId).catch((e) => e);
    expect(foreign).toBeInstanceOf(ForbiddenError);
    expect(foreign.message).toBe(missing.message); // no oracle
    await expect(loadTemplateContent(adminB, sharedId)).rejects.toThrow(ForbiddenError);
    await expect(duplicateTemplate(adminB, sharedId)).rejects.toThrow(ForbiddenError);
    await expect(renameTemplate(adminB, sharedId, { name: "x" })).rejects.toThrow(ForbiddenError);
    await expect(setTemplatePublished(adminB, sharedId, false)).rejects.toThrow(ForbiddenError);
    await expect(setTemplateArchived(adminB, sharedId, true)).rejects.toThrow(ForbiddenError);
    const still = await prisma.template.findUniqueOrThrow({ where: { id: sharedId } });
    expect(still.visibility).toBe("ORG_SHARED");
    expect(still.archivedAt).toBeNull();
    expect(still.name).toBe("Shared with org A");
  });
});

describe("validation when a template is read", () => {
  it("content of an unknown version or with a bad shape is refused, and the library marks it invalid", async () => {
    const t = await saveProjectAsTemplate(pm1, projectId, { name: "Will be damaged" });
    const row = await prisma.template.findUniqueOrThrow({ where: { id: t.ref } });
    const content = row.structure as Record<string, unknown>;
    await prisma.template.update({
      where: { id: t.ref },
      data: { structure: { ...content, schemaVersion: 9 } },
    });
    await expect(getTemplate(pm1, t.ref)).rejects.toThrow(/Unsupported template version 9/);
    await expect(loadTemplateContent(pm1, t.ref)).rejects.toThrow(TemplateFormatError);
    const listed = (await listTemplates(pm1)).find((x) => x.ref === t.ref)!;
    expect(listed.invalid).toBe(true);
    expect(listed.counts.activities).toBe(0);
    // Extra field smuggled into a stored row: refused as well (strict).
    await prisma.template.update({
      where: { id: t.ref },
      data: { structure: { ...content, plannedStart: "2027-01-01" } },
    });
    await expect(loadTemplateContent(pm1, t.ref)).rejects.toThrow(/Invalid template/);
  });
});

describe("no personal data in a template", () => {
  it("copies no name, e-mail, linked user, date, intake answer, project field or id of the source project", async () => {
    const t = await saveProjectAsTemplate(pm1, projectId, { name: "Leak check" });
    const row = await prisma.template.findUniqueOrThrow({ where: { id: t.ref } });
    const text = JSON.stringify(row);
    const audit = JSON.stringify(
      await prisma.auditLog.findMany({ where: { entityType: "Template", entityId: t.ref } })
    );
    for (const [what, secret] of Object.entries({
      "project name": CANARY.projectName,
      description: "CANARY-INTAKE-TEXT",
      constraints: CANARY.constraints,
      deliverables: CANARY.deliverables,
      department: CANARY.dept,
      "intake answer": CANARY.answer,
      "person (full name)": CANARY.person,
      "person (last name)": "Alfarsi",
      "person (first name)": "Zainab",
      email: CANARY.email,
      "e-mail domain": "canary-corp",
      "project manager (owner)": CANARY.pm,
      "project manager (last name)": "Alotaibi",
      assignee: CANARY.assignee,
      "assignee (last name)": "Alghamdi",
      budget: "123456",
      "linked user id":
        ownerNames.zainab &&
        (await prisma.user.findFirstOrThrow({ where: { name: CANARY.person } })).id,
      "the project id": projectId,
    }))
      for (const [where, hay] of [
        ["template row", text],
        ["audit log", audit],
      ] as const)
        expect(hay, `${what} must not appear in the ${where}`).not.toContain(secret);
    // No calendar date at all (not "start no earlier than", not an actual start, not a created-at inside the content).
    expect(JSON.stringify(row.structure)).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(JSON.stringify(row.structure)).not.toContain("percentComplete");
    // The ids of the source project's rows are not in it either.
    const ids = (
      await prisma.activity.findMany({ where: { projectId }, select: { id: true }, take: 30 })
    ).map((a) => a.id);
    for (const a of ids) expect(JSON.stringify(row.structure)).not.toContain(a);
    // But the structure IS there: the person's ROLE, the work, the event days.
    const s = row.structure as {
      stakeholders: { role: string }[];
      activities: { name: string; eventDay: number | null }[];
    };
    expect(s.stakeholders.map((x) => x.role)).toContain("Facilities Manager");
    expect(s.activities.map((a) => a.eventDay).filter(Boolean)).toEqual([1, 2]);
    expect(s.activities.length).toBeGreaterThan(30);
  });
});
