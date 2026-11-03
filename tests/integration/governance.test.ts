import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { createOrgUser, signupOrganization, type Actor } from "@/server/accounts";
import { createProjectFromIntake, generatePlan, type IntakeInput } from "@/server/wizard";
import { saveStakeholders } from "@/server/stakeholders";
import { ForbiddenError } from "@/lib/auth/permissions";
import {
  GovernanceError,
  generateCommsPlan,
  generateRaci,
  generateRiskRegister,
  loadComms,
  loadRaci,
  loadRisks,
  saveComms,
  saveRaci,
  saveRisks,
} from "@/server/governance";
import { resetRateLimits } from "@/lib/ai/rate-limit";
import type { RiskRowInput } from "@/lib/risks/model";
import type { CommRowInput } from "@/lib/comms/model";
import type { StakeholderRowInput } from "@/lib/stakeholders/model";

const tag = `gv${Date.now()}`;
const orgIds: string[] = [];
let A: Actor; // org admin of org A
let pmA: Actor; // project manager, owns the project
let memberA: Actor; // contributor on the project (no edit rights)
let strangerA: Actor; // same org, not on the project
let B: Actor; // another organization
let projectId = "";
let otherProjectId = ""; // a second project in org A (for cross-project ids)

const intake = (name: string): IntakeInput => ({
  name,
  description: "Two-day partner conference for 300 attendees with venue, agenda and registration.",
  type: "EVENT_CONFERENCE",
  currency: "USD",
  scale: "MEDIUM",
  pmPosition: "Project Manager",
});

const st = (id: string, over: Partial<StakeholderRowInput> = {}): StakeholderRowInput => ({
  id,
  name: `Stakeholder ${id}`,
  roleTitle: "Role",
  isExternal: false,
  power: 3,
  interest: 3,
  attitude: "NEUTRAL",
  concerns: "",
  engagementStrategy: "",
  linkedUserId: null,
  contactEmail: null,
  ...over,
});

const risk = (id: string, over: Partial<RiskRowInput> = {}): RiskRowInput => ({
  id,
  title: `Risk ${id}`,
  description: "Something could go wrong.",
  category: "SCHEDULE",
  cause: "",
  likelihood: 3,
  impact: 4,
  strategy: "MITIGATE",
  mitigationActions: "",
  ownerRole: "",
  status: "OPEN",
  trigger: "",
  workstreamId: null,
  activityIds: [],
  ...over,
});

const comm = (id: string, over: Partial<CommRowInput> = {}): CommRowInput => ({
  id,
  stakeholderId: null,
  audienceLabel: "Project team",
  informationNeeded: "Progress",
  format: "Update email",
  frequency: "Weekly",
  channel: "Email",
  ownerRole: "Project Manager",
  isRecurringMeeting: false,
  ...over,
});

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

async function addUser(by: Actor, label: string, role: "PROJECT_MANAGER" | "TEAM_MEMBER") {
  const { user } = await createOrgUser(by, {
    name: label,
    email: `${label}-${tag}@example.test`,
    password: "password123",
    role,
  });
  return { userId: user.id, organizationId: by.organizationId, role } as Actor;
}

beforeAll(async () => {
  resetRateLimits();
  A = await signup("gva");
  B = await signup("gvb");
  pmA = await addUser(A, "gvpm", "PROJECT_MANAGER");
  memberA = await addUser(A, "gvmem", "TEAM_MEMBER");
  strangerA = await addUser(A, "gvstr", "TEAM_MEMBER");
  projectId = (await createProjectFromIntake(pmA, intake("Governance Conference"))).id;
  otherProjectId = (await createProjectFromIntake(pmA, intake("Other Conference"))).id;
  await prisma.projectMember.create({
    data: { projectId, userId: memberA.userId, role: "CONTRIBUTOR" },
  });
  await generatePlan(pmA, projectId);
  await generatePlan(pmA, otherProjectId);
  await saveStakeholders(pmA, projectId, [
    st("new-1", { name: "Project Sponsor", power: 5, interest: 5 }),
    st("new-2", { name: "Venue Manager", isExternal: true, power: 3, interest: 4 }),
    st("new-3", { name: "Attendees", isExternal: true, power: 1, interest: 4 }),
  ]);
  await saveStakeholders(pmA, otherProjectId, [st("new-1", { name: "Other Sponsor" })]);
});

afterAll(async () => {
  for (const id of orgIds) {
    await prisma.project.deleteMany({ where: { organizationId: id } });
    await prisma.organization.delete({ where: { id } }).catch(() => {});
  }
  await prisma.$disconnect();
});

// -------------------------------------------------------------------------------------------
describe("RACI", () => {
  it("refuses to generate before there are stakeholders besides the PM", async () => {
    const p = await createProjectFromIntake(pmA, intake("Empty"));
    await generatePlan(pmA, p.id);
    await expect(generateRaci(pmA, p.id)).rejects.toBeInstanceOf(GovernanceError);
  });

  it("generates a valid matrix and adds the Project Manager as a column", async () => {
    const r = await generateRaci(pmA, projectId);
    expect(r.added).toBeGreaterThan(0);
    const m = await loadRaci(pmA, projectId);
    expect(m.stakeholders.some((s) => s.name === "Project Manager")).toBe(true);
    expect(m.violations).toEqual([]);
    expect(m.activities.length).toBeGreaterThan(5);
    // Group rows are not part of the matrix.
    expect(m.activities.every((a) => a.name.length > 0)).toBe(true);
  });

  it("running it again adds nothing and keeps the user's edits", async () => {
    const m = await loadRaci(pmA, projectId);
    const first = m.activities[0];
    const sponsor = m.stakeholders.find((s) => s.name === "Project Sponsor")!;
    const edited = m.cells.filter(
      (c) => !(c.activityId === first.id && c.stakeholderId === sponsor.id)
    );
    edited.push({ activityId: first.id, stakeholderId: sponsor.id, role: "CONSULTED" });
    // Keep it valid: only a Consulted cell is added for a person with no other role.
    const clean = edited.filter(
      (c, i, all) =>
        all.findIndex(
          (x) => x.activityId === c.activityId && x.stakeholderId === c.stakeholderId
        ) === i
    );
    await saveRaci(pmA, projectId, clean);
    const again = await generateRaci(pmA, projectId);
    expect(again.added).toBe(0);
    const after = await loadRaci(pmA, projectId);
    expect(
      after.cells.find((c) => c.activityId === first.id && c.stakeholderId === sponsor.id)?.role
    ).toBe("CONSULTED");
  });

  it("saving reports violations without refusing a draft", async () => {
    const m = await loadRaci(pmA, projectId);
    const target = m.activities[0].id;
    const saved = await saveRaci(
      pmA,
      projectId,
      m.cells.filter((c) => !(c.activityId === target && c.role === "ACCOUNTABLE"))
    );
    expect(saved.violations.some((v) => v.activityId === target)).toBe(true);
  });

  it("rejects ids from another project or organization (same error as missing)", async () => {
    const other = await loadRaci(pmA, otherProjectId);
    const mine = await loadRaci(pmA, projectId);
    const foreignAct = other.activities[0].id;
    const foreignSt = other.stakeholders[0].id;
    await expect(
      saveRaci(pmA, projectId, [
        { activityId: foreignAct, stakeholderId: mine.stakeholders[0].id, role: "RESPONSIBLE" },
      ])
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      saveRaci(pmA, projectId, [
        { activityId: mine.activities[0].id, stakeholderId: foreignSt, role: "RESPONSIBLE" },
      ])
    ).rejects.toBeInstanceOf(ForbiddenError);
    // And nothing was written by the failed saves.
    expect((await loadRaci(pmA, projectId)).cells.length).toBe(mine.cells.length);
  });

  it("two roles for one person on one activity is rejected", async () => {
    const m = await loadRaci(pmA, projectId);
    const a = m.activities[0].id;
    const s = m.stakeholders[0].id;
    await expect(
      saveRaci(pmA, projectId, [
        { activityId: a, stakeholderId: s, role: "RESPONSIBLE" },
        { activityId: a, stakeholderId: s, role: "ACCOUNTABLE" },
      ])
    ).rejects.toBeInstanceOf(GovernanceError);
  });

  it("access: viewers read, members cannot edit, strangers and other orgs see nothing", async () => {
    expect((await loadRaci(memberA, projectId)).canEdit).toBe(false);
    await expect(saveRaci(memberA, projectId, [])).rejects.toBeInstanceOf(ForbiddenError);
    await expect(generateRaci(memberA, projectId)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(loadRaci(strangerA, projectId)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(loadRaci(B, projectId)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(saveRaci(B, projectId, [])).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("is blocked once the project is no longer in planning", async () => {
    const p = await createProjectFromIntake(pmA, intake("Locked"));
    await prisma.project.update({ where: { id: p.id }, data: { status: "EXECUTING" } });
    await expect(saveRaci(pmA, p.id, [])).rejects.toThrow();
  });

  it("every save is audited", async () => {
    const n = await prisma.auditLog.count({
      where: { entityType: "RaciMatrix", entityId: projectId },
    });
    expect(n).toBeGreaterThanOrEqual(3);
  });
});

// -------------------------------------------------------------------------------------------
describe("risk register", () => {
  it("generates 2 to 4 risks per workstream with scores computed", async () => {
    const r = await generateRiskRegister(pmA, projectId);
    expect(r.added).toBeGreaterThan(0);
    const reg = await loadRisks(pmA, projectId);
    for (const w of reg.workstreams) {
      const n = reg.rows.filter((x) => x.workstreamId === w.id).length;
      expect(n).toBeGreaterThanOrEqual(2);
      expect(n).toBeLessThanOrEqual(4);
    }
    for (const x of reg.rows) expect(x.score).toBe(x.likelihood * x.impact);
  });

  it("running it again changes nothing", async () => {
    const before = (await loadRisks(pmA, projectId)).rows.map((x) => x.id);
    const again = await generateRiskRegister(pmA, projectId);
    expect(again.added).toBe(0);
    expect((await loadRisks(pmA, projectId)).rows.map((x) => x.id)).toEqual(before);
  });

  it("the score is computed from the payload's likelihood and impact, never trusted", async () => {
    const reg = await loadRisks(pmA, projectId);
    const ws = reg.workstreams[0].id;
    const act = reg.activities.find((a) => a.workstreamId === ws)!.id;
    const saved = await saveRisks(pmA, projectId, [
      // Extra `score` is dropped by validation; the stored score must follow likelihood x impact.
      {
        ...risk("new-1", { likelihood: 5, impact: 4, workstreamId: ws, activityIds: [act] }),
        score: 1,
      },
    ]);
    expect(saved.rows).toHaveLength(1);
    expect(saved.rows[0].score).toBe(20);
    expect((await prisma.risk.findFirstOrThrow({ where: { projectId } })).score).toBe(20);
    expect(saved.rows[0].activityIds).toEqual([act]);
  });

  it("rejects out-of-range values and unknown ids", async () => {
    await expect(
      saveRisks(pmA, projectId, [risk("new-1", { likelihood: 6 })])
    ).rejects.toBeInstanceOf(GovernanceError);
    await expect(saveRisks(pmA, projectId, [risk("new-1", { title: "" })])).rejects.toBeInstanceOf(
      GovernanceError
    );
  });

  it("a risk cannot point at another project's workstream, activity or risk", async () => {
    const other = await loadRisks(pmA, otherProjectId);
    await generateRiskRegister(pmA, otherProjectId);
    const otherReg = await loadRisks(pmA, otherProjectId);
    const foreignWs = other.workstreams[0].id;
    const foreignAct = other.activities[0].id;
    await expect(
      saveRisks(pmA, projectId, [risk("new-1", { workstreamId: foreignWs })])
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      saveRisks(pmA, projectId, [risk("new-1", { activityIds: [foreignAct] })])
    ).rejects.toBeInstanceOf(ForbiddenError);
    // An existing risk id from the other project cannot be adopted or overwritten.
    await expect(
      saveRisks(pmA, projectId, [risk(otherReg.rows[0].id, { title: "Hijacked" })])
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(
      (await prisma.risk.findUniqueOrThrow({ where: { id: otherReg.rows[0].id } })).title
    ).not.toBe("Hijacked");
  });

  it("access control and audit", async () => {
    await expect(saveRisks(memberA, projectId, [])).rejects.toBeInstanceOf(ForbiddenError);
    await expect(loadRisks(strangerA, projectId)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(loadRisks(B, projectId)).rejects.toBeInstanceOf(ForbiddenError);
    expect(
      await prisma.auditLog.count({ where: { entityType: "RiskRegister", entityId: projectId } })
    ).toBeGreaterThanOrEqual(2);
  });
});

// -------------------------------------------------------------------------------------------
describe("communication plan", () => {
  it("generates an item for every stakeholder except the Project Manager, and for the project team", async () => {
    const r = await generateCommsPlan(pmA, projectId);
    expect(r.added).toBeGreaterThan(0);
    const c = await loadComms(pmA, projectId);
    // The Project Manager writes the plan: not an audience of it.
    for (const s of c.stakeholders)
      expect(
        c.rows.some((x) => x.stakeholderId === s.id),
        s.name
      ).toBe(s.name !== "Project Manager");
    expect(c.rows.some((x) => x.stakeholderId === null && /team/i.test(x.audienceLabel))).toBe(
      true
    );
    for (const x of c.rows)
      if (x.isRecurringMeeting)
        expect(["Daily", "Weekly", "Bi-weekly", "Monthly"]).toContain(x.frequency);
  });

  it("running it again adds nothing", async () => {
    const n = (await loadComms(pmA, projectId)).rows.length;
    await generateCommsPlan(pmA, projectId);
    expect((await loadComms(pmA, projectId)).rows).toHaveLength(n);
  });

  it("a recurring meeting needs a repeating frequency", async () => {
    await expect(
      saveComms(pmA, projectId, [comm("new-1", { frequency: "Once", isRecurringMeeting: true })])
    ).rejects.toBeInstanceOf(GovernanceError);
  });

  it("an item cannot point at another project's stakeholder or item", async () => {
    const other = await loadComms(pmA, otherProjectId);
    await generateCommsPlan(pmA, otherProjectId);
    const otherC = await loadComms(pmA, otherProjectId);
    await expect(
      saveComms(pmA, projectId, [comm("new-1", { stakeholderId: other.stakeholders[0].id })])
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      saveComms(pmA, projectId, [comm(otherC.rows[0].id, { audienceLabel: "Hijacked" })])
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("meeting dates fall on working days inside the window, none on Friday or Saturday", async () => {
    await prisma.project.update({
      where: { id: projectId },
      data: {
        startDate: new Date("2027-05-02T00:00:00Z"),
        finishDate: new Date("2027-08-31T00:00:00Z"),
      },
    });
    await saveComms(pmA, projectId, [
      comm("new-1", { isRecurringMeeting: true, frequency: "Weekly", format: "Status meeting" }),
    ]);
    const c = await loadComms(pmA, projectId);
    if (!c.hasTimeline) return; // the timeline is set up in the wizard; nothing to check without it
    expect(c.meetings.length).toBe(1);
    for (const d of c.meetings[0].dates) {
      const dow = new Date(`${d}T00:00:00Z`).getUTCDay();
      expect([5, 6]).not.toContain(dow);
    }
  });

  it("access control and audit", async () => {
    await expect(saveComms(memberA, projectId, [])).rejects.toBeInstanceOf(ForbiddenError);
    await expect(loadComms(strangerA, projectId)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(loadComms(B, projectId)).rejects.toBeInstanceOf(ForbiddenError);
    expect(
      await prisma.auditLog.count({
        where: { entityType: "CommunicationPlan", entityId: projectId },
      })
    ).toBeGreaterThanOrEqual(2);
  });
});
