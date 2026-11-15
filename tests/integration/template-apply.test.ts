import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fixToday, resetClock } from "@/lib/clock";
import { prisma } from "@/lib/db/prisma";
import { createOrgUser, signupOrganization, type Actor } from "@/server/accounts";
import { createProjectFromIntake, generatePlan, loadPlan, type IntakeInput } from "@/server/wizard";
import { generateStakeholders } from "@/server/stakeholders";
import {
  generateCommsPlan,
  generateRaci,
  generateRiskRegister,
  loadRaci,
  repairRaciAfterEventChange,
  saveRaci,
} from "@/server/governance";
import { commitSchedule, computeScheduleView, saveTimeline } from "@/server/schedule";
import { loadBaselineReadiness } from "@/server/baseline";
import {
  saveProjectAsTemplate,
  setTemplateArchived,
  setTemplatePublished,
} from "@/server/templates";
import {
  applyTemplateToProject,
  createProjectFromTemplate,
  loadTemplateApplication,
} from "@/server/template-apply";
import { ForbiddenError } from "@/lib/auth/permissions";
import { AIConfigError } from "@/lib/ai/errors";
import { resetRateLimits } from "@/lib/ai/rate-limit";

// "Start from template": a project is filled from a template, with no date, no person, and a schedule the scheduler makes
// again for the new project's own start and event.
const tag = `ta${Date.now()}`;
const originalProvider = process.env.AI_DEFAULT_PROVIDER;
const orgIds: string[] = [];
let admin: Actor;
let pm1: Actor;
let pm2: Actor;
let member: Actor;
let adminB: Actor;
let templateId = "";
let sourceId = "";

const intake = (name: string): IntakeInput => ({
  name,
  description: "Two-day conference for 300 attendees with venue, agenda and registration.",
  type: "EVENT_CONFERENCE",
  currency: "USD",
  scale: "MEDIUM",
  pmPosition: "Project Manager",
});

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

const day = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;
const dow = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();

async function schedule(
  a: Actor,
  id: string,
  start: string,
  eventStart: string,
  eventFinish: string
) {
  await saveTimeline(a, id, {
    startDate: start,
    calendarId: null,
    bufferPct: 10,
    basis: "MOST_LIKELY",
    eventStartDate: eventStart,
    eventFinishDate: eventFinish,
    eventFlexible: false,
  } as never);
  await computeScheduleView(a, id);
  await commitSchedule(a, id);
  const acts = await prisma.activity.findMany({ where: { projectId: id } });
  const by = (n: string) => acts.find((x) => x.name === n)!;
  return { acts, by };
}

beforeAll(async () => {
  // The earliest starts below are 8 and 15 November 2026: work cannot begin in the past, so the clock must be before them.
  fixToday("2026-11-01");
  process.env.AI_DEFAULT_PROVIDER = "none"; // the built-in templates answer
  admin = await org("taa");
  adminB = await org("tab");
  pm1 = await addUser(admin, "tapm1", "PROJECT_MANAGER");
  pm2 = await addUser(admin, "tapm2", "PROJECT_MANAGER");
  member = await addUser(admin, "tamem", "TEAM_MEMBER");
  resetRateLimits();
  // The source: a full project built the normal way, with a gate approver set.
  const p = await createProjectFromIntake(pm1, intake("Source conference"));
  await generatePlan(pm1, p.id);
  await generateStakeholders(pm1, p.id);
  await generateRaci(pm1, p.id);
  await generateRiskRegister(pm1, p.id);
  await generateCommsPlan(pm1, p.id);
  const sponsor = await prisma.stakeholder.findFirstOrThrow({
    where: { projectId: p.id, name: "Project Sponsor" },
  });
  await prisma.activity.updateMany({
    where: { projectId: p.id, isGate: true },
    data: { approverStakeholderId: sponsor.id },
  });
  sourceId = p.id;
  templateId = (await saveProjectAsTemplate(pm1, p.id, { name: "Conference pattern" })).ref;
  await setTemplatePublished(admin, templateId, true); // shared with the organization: any PM can start from it
}, 240_000);

afterAll(async () => {
  resetClock();
  if (originalProvider === undefined) delete process.env.AI_DEFAULT_PROVIDER;
  else process.env.AI_DEFAULT_PROVIDER = originalProvider;
  for (const o of orgIds) {
    await prisma.project.deleteMany({ where: { organizationId: o } });
    await prisma.organization.delete({ where: { id: o } }).catch(() => {});
  }
  await prisma.$disconnect();
});

describe("a built-in template", () => {
  it("fills the plan only (the rest is generated in the later steps), with no date, and counts the use", async () => {
    const { project, applied } = await createProjectFromTemplate(
      pm1,
      intake("From built-in"),
      "builtin:EVENT_CONFERENCE"
    );
    expect(applied.activities).toBeGreaterThan(30);
    expect(applied.stakeholders).toBe(0);
    const p = await prisma.project.findUniqueOrThrow({ where: { id: project.id } });
    expect(p.wizardStep).toBe(3);
    expect(p.status).toBe("PLANNING");
    const acts = await prisma.activity.findMany({ where: { projectId: project.id } });
    expect(acts.every((a) => a.plannedStart === null && a.startNoEarlierThan === null)).toBe(true);
    expect(acts.filter((a) => a.eventDay).map((a) => a.eventDay)).toEqual([1, 2]);
    expect(
      await prisma.templateUse.count({
        where: { builtIn: "EVENT_CONFERENCE", projectId: project.id },
      })
    ).toBe(1);
    expect(
      await prisma.auditLog.count({ where: { entityType: "TemplateApply", entityId: project.id } })
    ).toBe(1);
  });
});

describe("a stored template", () => {
  it("brings roles, RACI, risks, comm plan and gate approvers; links no one but the project manager", async () => {
    const { project, applied } = await createProjectFromTemplate(
      pm2,
      intake("From mine"),
      templateId
    );
    expect(applied.stakeholders).toBeGreaterThan(8);
    expect(applied.risks).toBeGreaterThan(8);
    const st = await prisma.stakeholder.findMany({ where: { projectId: project.id } });
    const linked = st.filter((s) => s.linkedUserId);
    expect(linked.map((s) => s.name)).toEqual(["Project Manager"]);
    expect(linked[0].linkedUserId).toBe(pm2.userId); // the person starting the project, not the source's owner
    expect(st.every((s) => s.contactEmail === null)).toBe(true);
    // Gate approvers are found again by role name.
    const gates = await prisma.activity.findMany({
      where: { projectId: project.id, isGate: true },
    });
    const sponsor = st.find((s) => s.name === "Project Sponsor")!;
    expect(gates.length).toBeGreaterThanOrEqual(4);
    expect(gates.every((g) => g.approverStakeholderId === sponsor.id)).toBe(true);
    // The RACI is complete and valid; risks and communication plan are there; no risk is closed.
    const raci = await loadRaci(pm2, project.id);
    expect(raci.violations).toEqual([]);
    expect(raci.cells.length).toBeGreaterThan(100);
    const risks = await prisma.risk.findMany({ where: { projectId: project.id } });
    expect(risks.length).toBe(applied.risks);
    expect(risks.every((r) => r.status === "OPEN")).toBe(true);
    expect(await prisma.commPlanItem.count({ where: { projectId: project.id } })).toBeGreaterThan(
      8
    );
    const used = await prisma.templateUse.count({ where: { templateId, projectId: project.id } });
    expect(used).toBe(1);
  });

  it("nothing of the source project is in the new one: no id, no date, no progress", async () => {
    const { project } = await createProjectFromTemplate(pm2, intake("Clean copy"), templateId);
    const acts = await prisma.activity.findMany({ where: { projectId: project.id } });
    const source = await prisma.activity.findMany({
      where: { project: { name: "Source conference", organizationId: admin.organizationId } },
    });
    const sourceIds = new Set(source.map((a) => a.id));
    expect(acts.some((a) => sourceIds.has(a.id))).toBe(false);
    for (const a of acts) {
      expect(a.plannedStart).toBeNull();
      expect(a.baselineStart).toBeNull();
      expect(a.actualStart).toBeNull();
      expect(a.percentComplete).toBe(0);
      expect(a.assigneeId).toBeNull();
    }
  });

  it("a gate whose approver role is not in the template keeps NO approver, and readiness names it", async () => {
    const row = await prisma.template.findUniqueOrThrow({ where: { id: templateId } });
    const s = structuredClone(row.structure) as {
      stakeholders: { key: string; role: string }[];
      raci: { stakeholderKey: string }[];
      comms: { stakeholderKey: string | null }[];
    };
    const sponsorKey = s.stakeholders.find((x) => x.role === "Project Sponsor")!.key;
    s.stakeholders = s.stakeholders.filter((x) => x.key !== sponsorKey);
    s.raci = s.raci.filter((c) => c.stakeholderKey !== sponsorKey);
    s.comms = s.comms.map((c) =>
      c.stakeholderKey === sponsorKey ? { ...c, stakeholderKey: null } : c
    );
    const copy = await prisma.template.create({
      data: {
        organizationId: admin.organizationId,
        name: "No sponsor role",
        projectType: "EVENT_CONFERENCE",
        structure: s as never,
        createdById: pm1.userId,
      },
    });
    const { project } = await createProjectFromTemplate(pm1, intake("No sponsor"), copy.id);
    const gates = await prisma.activity.findMany({
      where: { projectId: project.id, isGate: true },
    });
    expect(gates.every((g) => g.approverStakeholderId === null)).toBe(true);
    const r = await loadBaselineReadiness(pm1, project.id);
    expect(r.blockers.map((b) => b.message).join(" ")).toMatch(/choose who approves this gate/);
  });
});

describe("the scheduler makes the dates again", () => {
  it("re-pins Execute Days, tear-down and set-up for each new event, and adds or removes event days", async () => {
    // A 3-day event (Mon 1 - Wed 3 Mar 2027), planned from 8 Nov 2026.
    const a = await createProjectFromTemplate(pm1, intake("Three-day event"), templateId);
    const s3 = await schedule(pm1, a.project.id, "2026-11-08", "2027-03-01", "2027-03-03");
    expect(
      s3.acts
        .filter((x) => x.eventDay)
        .map((x) => x.eventDay)
        .sort()
    ).toEqual([1, 2, 3]);
    expect(day(s3.by("Execute Day 1").plannedStart)).toBe("2027-03-01");
    expect(day(s3.by("Execute Day 2").plannedStart)).toBe("2027-03-02");
    expect(day(s3.by("Execute Day 3").plannedStart)).toBe("2027-03-03");
    expect(day(s3.by("Venue tear-down and equipment return").plannedStart)).toBe("2027-03-03");
    expect(day(s3.by("Venue set-up and technical rehearsal").plannedFinish)! < "2027-03-01").toBe(
      true
    );
    expect(day(s3.by("Final readiness review").plannedFinish)! < "2027-03-01").toBe(true);

    // A 1-day event on a different date: Execute Day 2 (and 3) are gone, the tear-down moves with the event.
    const b = await createProjectFromTemplate(pm2, intake("One-day event"), templateId);
    const s1 = await schedule(pm2, b.project.id, "2026-11-15", "2027-04-20", "2027-04-20");
    expect(s1.acts.filter((x) => x.eventDay).map((x) => x.eventDay)).toEqual([1]);
    expect(day(s1.by("Execute Day 1").plannedStart)).toBe("2027-04-20");
    expect(day(s1.by("Venue tear-down and equipment return").plannedStart)).toBe("2027-04-20");
    // The same template, a different calendar and event: different dates, nothing carried over.
    expect(day(s1.by("Project Charter").plannedStart)).not.toBe(
      day(s3.by("Project Charter").plannedStart)
    );
  });

  it("nothing is on a weekend except the pinned event-day work", async () => {
    const a = await createProjectFromTemplate(pm1, intake("Weekend check"), templateId);
    // An event over a weekend (Thu 4 - Sat 6 Feb 2027): the pinned days may be on it, nothing else.
    const s = await schedule(pm1, a.project.id, "2026-11-08", "2027-02-04", "2027-02-06");
    const pinned = new Set(
      s.acts.filter((x) => x.eventDay || x.heldToLastEventDay).map((x) => x.id)
    );
    for (const x of s.acts) {
      if (pinned.has(x.id) || !x.plannedStart) continue;
      for (const d of [day(x.plannedStart)!, day(x.plannedFinish)!])
        expect([5, 6], `${x.name} on ${d}`).not.toContain(dow(d)); // Friday and Saturday are the weekend
    }
    expect(day(s.by("Execute Day 3").plannedStart)).toBe("2027-02-06");
    expect(day(s.by("Venue tear-down and equipment return").plannedStart)).toBe("2027-02-06");
  });
});

describe("a longer event than the template's", () => {
  it("the new event day has no RACI until it is repaired; the repair fills only what has no cell and keeps the rest", async () => {
    const a = await createProjectFromTemplate(pm1, intake("Longer event"), templateId);
    // Set an ordinary activity's RACI by hand (R only, no Accountable): a draft state the repair must leave alone.
    const raci = await loadRaci(pm1, a.project.id);
    const mine = raci.activities.find((x) => !x.isGate && !x.eventDay && !x.standardKey)!;
    const kept = raci.cells.filter((c) => c.activityId === mine.id && c.role === "RESPONSIBLE");
    await saveRaci(
      pm1,
      a.project.id,
      raci.cells.filter((c) => c.activityId !== mine.id || c.role === "RESPONSIBLE")
    );
    await schedule(pm1, a.project.id, "2026-11-08", "2027-03-01", "2027-03-03"); // a three-day event: Execute Day 3 is new
    const day3 = (
      await prisma.activity.findFirstOrThrow({
        where: { projectId: a.project.id, name: "Execute Day 3" },
      })
    ).id;
    const before = await loadRaci(pm1, a.project.id);
    expect(before.cells.some((c) => c.activityId === day3)).toBe(false);
    expect(before.violations.some((v) => v.activityId === day3)).toBe(true);

    const r = await repairRaciAfterEventChange(pm1, a.project.id);
    expect(r.added).toBeGreaterThan(1);
    const after = await loadRaci(pm1, a.project.id);
    expect(after.violations.filter((v) => v.activityId === day3)).toEqual([]);
    expect(after.cells.filter((c) => c.activityId === day3).length).toBeGreaterThanOrEqual(2);
    // The hand-made state of the other activity is exactly as it was.
    expect(after.cells.filter((c) => c.activityId === mine.id)).toEqual(kept);
    // Nothing else was changed: every earlier cell is still there.
    for (const c of before.cells)
      expect(
        after.cells.some(
          (x) =>
            x.activityId === c.activityId &&
            x.stakeholderId === c.stakeholderId &&
            x.role === c.role
        )
      ).toBe(true);
    // Running it again changes nothing.
    expect((await repairRaciAfterEventChange(pm1, a.project.id)).added).toBe(0);
  });

  it("a project with no RACI yet is left alone (it is made in Step 7)", async () => {
    const { project } = await createProjectFromTemplate(
      pm1,
      intake("No RACI yet"),
      "builtin:EVENT_CONFERENCE"
    );
    expect((await repairRaciAfterEventChange(pm1, project.id)).added).toBe(0);
    expect(await prisma.raciAssignment.count({ where: { projectId: project.id } })).toBe(0);
  });
});

describe("who can start from a template", () => {
  const projects = (a: Actor) =>
    prisma.project.count({ where: { organizationId: a.organizationId } });

  it("needs template:use", async () => {
    const before = await projects(admin);
    await expect(createProjectFromTemplate(member, intake("x"), templateId)).rejects.toThrow(
      ForbiddenError
    );
    expect(await projects(admin)).toBe(before);
  });

  it("a private template is only its owner's; another organization's template is nobody's", async () => {
    const mine = (await saveProjectAsTemplate(pm1, sourceId, { name: "Only pm1" })).ref;
    await expect(createProjectFromTemplate(pm1, intake("ok"), mine)).resolves.toBeTruthy();
    const before = await projects(admin);
    await expect(createProjectFromTemplate(pm2, intake("no"), mine)).rejects.toThrow(
      ForbiddenError
    );
    const beforeB = await projects(adminB);
    await expect(createProjectFromTemplate(adminB, intake("no"), templateId)).rejects.toThrow(
      ForbiddenError
    );
    await expect(createProjectFromTemplate(adminB, intake("no"), mine)).rejects.toThrow(
      ForbiddenError
    );
    expect(await projects(admin)).toBe(before);
    expect(await projects(adminB)).toBe(beforeB); // refused before anything was created
  });

  it("an archived or unreadable template is refused and leaves no project behind", async () => {
    const t = (await saveProjectAsTemplate(pm1, sourceId, { name: "Will be archived" })).ref;
    await setTemplateArchived(pm1, t, true);
    const before = await projects(admin);
    await expect(createProjectFromTemplate(pm1, intake("a"), t)).rejects.toThrow(/archived/);
    const broken = await prisma.template.create({
      data: {
        organizationId: admin.organizationId,
        name: "Broken",
        projectType: "CUSTOM",
        structure: { schemaVersion: 3 },
        createdById: pm1.userId,
      },
    });
    await expect(createProjectFromTemplate(pm1, intake("b"), broken.id)).rejects.toThrow(
      /Unsupported template version 3/
    );
    expect(await projects(admin)).toBe(before);
  });

  it("a failure while applying removes the half-made project", async () => {
    const before = await projects(admin);
    // A model setting that is wrong is an error, and the project that was being made is gone.
    const prev = process.env.NODE_ENV;
    (process.env as Record<string, string>).NODE_ENV = "production";
    try {
      await expect(
        createProjectFromTemplate(pm1, intake("Tailored in production"), templateId, {
          tailor: true,
        })
      ).rejects.toThrow(AIConfigError);
    } finally {
      (process.env as Record<string, string>).NODE_ENV = prev ?? "test";
    }
    expect(await projects(admin)).toBe(before);
  });
});

describe("how a plan came from a template (Step 3)", () => {
  it("tells which template, and what the AI changed; nothing for a project that did not start from one", async () => {
    // As it is.
    const plain = await createProjectFromTemplate(pm1, intake("Banner plain"), templateId);
    expect(await loadTemplateApplication(pm1, plain.project.id)).toEqual({
      templateName: "Conference pattern",
      tailored: null,
      notes: [],
    });
    // Asked for the AI, none answers: the template as it is, and it says so.
    const none = await createProjectFromTemplate(pm1, intake("Banner none"), templateId, {
      tailor: true,
    });
    expect((await loadTemplateApplication(pm1, none.project.id))?.tailored).toBe("template");
    // With the mock provider: its changes are told in words.
    process.env.AI_DEFAULT_PROVIDER = "MOCK";
    resetRateLimits();
    try {
      const ai = await createProjectFromTemplate(pm1, intake("Banner ai"), templateId, {
        tailor: true,
      });
      const a = await loadTemplateApplication(pm1, ai.project.id);
      expect(a?.tailored).toBe("ai");
      expect(a?.notes.join(" ")).toContain("1 added");
    } finally {
      process.env.AI_DEFAULT_PROVIDER = "none";
    }
    // A project that did not start from a template has nothing to tell.
    const manual = await createProjectFromIntake(pm1, intake("Banner manual"));
    expect(await loadTemplateApplication(pm1, manual.id)).toBeNull();
    // Another organization cannot read it.
    await expect(loadTemplateApplication(adminB, plain.project.id)).rejects.toThrow(ForbiddenError);
  });
});

describe("applying to an existing project", () => {
  it("only to a project the person can edit, and never to a baselined one", async () => {
    const p = await createProjectFromIntake(pm1, intake("Existing"));
    // Not pm1's project: another project manager cannot fill it.
    await expect(applyTemplateToProject(pm2, p.id, templateId)).rejects.toThrow(ForbiddenError);
    // Another organization sees no such project at all.
    await expect(applyTemplateToProject(adminB, p.id, "builtin:CUSTOM")).rejects.toThrow(
      ForbiddenError
    );
    // Once the project is baselined the plan is only changed through a change request.
    await prisma.project.update({ where: { id: p.id }, data: { status: "BASELINED" } });
    await expect(applyTemplateToProject(pm1, p.id, templateId)).rejects.toThrow(/baselined/);
    expect(await prisma.activity.count({ where: { projectId: p.id } })).toBe(0);
  });
});

describe("optional AI tailoring", () => {
  it("with no provider the template is used as it is", async () => {
    const { project, applied } = await createProjectFromTemplate(
      pm1,
      intake("Tailor: none"),
      templateId,
      {
        tailor: true,
      }
    );
    expect(applied.tailored?.source).toBe("template");
    const plain = await createProjectFromTemplate(pm1, intake("Tailor: plain"), templateId);
    expect(applied.activities).toBe(plain.applied.activities);
    expect(project.id).not.toBe(plain.project.id);
  });

  it("with a provider (the mock one) the model's changes are applied under the rules, and no date is set", async () => {
    process.env.AI_DEFAULT_PROVIDER = "MOCK";
    resetRateLimits();
    try {
      const { project, applied } = await createProjectFromTemplate(
        pm1,
        intake("Tailor: mock"),
        templateId,
        {
          tailor: true,
        }
      );
      expect(applied.tailored?.source).toBe("ai");
      expect(applied.tailored?.notes.join(" ")).toContain("1 added");
      const plan = await loadPlan(pm1, project.id);
      const added = plan.activities.find((a) => a.name === "Review the plan with the team")!;
      expect(added).toBeTruthy();
      expect(added.eventDay ?? null).toBeNull();
      const row = await prisma.activity.findUniqueOrThrow({ where: { id: added.id } });
      expect(row.plannedStart).toBeNull();
      // The added work has its RACI like everything else, and the matrix is valid.
      const raci = await loadRaci(pm1, project.id);
      expect(raci.violations).toEqual([]);
      expect(raci.cells.some((c) => c.activityId === added.id)).toBe(true);
      // The plan is still a valid, schedulable plan: standard items and gates are all there, once.
      const keys = plan.activities.map((a) => a.standardKey).filter(Boolean);
      expect(new Set(keys).size).toBe(keys.length);
      expect(
        await prisma.aIGenerationLog.count({
          where: { organizationId: admin.organizationId, capability: "TAILOR_TEMPLATE" },
        })
      ).toBeGreaterThan(0);
    } finally {
      process.env.AI_DEFAULT_PROVIDER = "none";
    }
  });

  it("an applied template is editable like any plan, and applying twice to one project replaces the plan", async () => {
    const p = await createProjectFromIntake(pm1, intake("Twice"));
    await applyTemplateToProject(pm1, p.id, "builtin:OFFICE_RELOCATION");
    const first = await prisma.activity.count({ where: { projectId: p.id } });
    await applyTemplateToProject(pm1, p.id, "builtin:EVENT_CONFERENCE");
    const second = await prisma.activity.count({ where: { projectId: p.id } });
    expect(second).not.toBe(0);
    expect(second).not.toBe(first);
  });
});
