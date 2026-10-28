import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { createOrgUser, signupOrganization, type Actor } from "@/server/accounts";
import {
  createProjectFromIntake,
  generatePlan,
  generateQuestions,
  loadPlan,
  loadWizard,
  PlanValidationError,
  regeneratePlanSection,
  saveAnswers,
  saveIntake,
  savePlan,
  setWizardStep,
  type IntakeInput,
} from "@/server/wizard";
import { ForbiddenError } from "@/lib/auth/permissions";
import { resetRateLimits } from "@/lib/ai/rate-limit";
import { saveChain, saveProviderConfig } from "@/server/ai-admin";
import {
  hasErrors,
  setDependency,
  updateActivity,
  validatePlan,
  deleteActivity,
} from "@/lib/plan/ops";
import { findCycle } from "@/lib/plan/graph";
import { missingStandardKeys, STANDARD_KEYS } from "@/lib/plan/standard";
import { newState, startFakeAI } from "../helpers/fake-ai-server";

const tag = `wz${Date.now()}`;
let A: Actor;
let B: Actor;
let memberA: Actor;
let orgA = "";
let orgB = "";
let fake: { url: string; close: () => Promise<void> };
const fakeState = newState();

const intake = (over: Partial<IntakeInput> = {}): IntakeInput => ({
  name: "Partner Conference 2027",
  description:
    "Two-day partner conference for 300 attendees with venue, agenda, registration and marketing.",
  type: "EVENT_CONFERENCE",
  currency: "USD",
  scale: "MEDIUM",
  pmPosition: "Project Manager",
  budgetAmount: 120000,
  teamSize: 6,
  constraints: "Must be held before Q4",
  deliverables: "Agenda, venue, registration site",
  departmentUnit: "Marketing",
  ...over,
});

async function mk(label: string, role: "ORG_ADMIN" | "PROJECT_MANAGER" = "PROJECT_MANAGER") {
  const { organization, user } = await signupOrganization({
    name: label,
    email: `${label}-${tag}@example.test`,
    password: "password123",
    organizationName: `${label} ${tag}`,
  });
  return {
    actor: { userId: user.id, organizationId: organization.id, role: "ORG_ADMIN" } as Actor,
    orgId: organization.id,
    role,
  };
}

beforeAll(async () => {
  fake = await startFakeAI(fakeState);
  const a = await mk("wza");
  const b = await mk("wzb");
  A = a.actor;
  B = b.actor;
  orgA = a.orgId;
  orgB = b.orgId;
  const { user } = await createOrgUser(A, {
    name: "m",
    email: `wzm-${tag}@example.test`,
    password: "password123",
    role: "TEAM_MEMBER",
  });
  memberA = { userId: user.id, organizationId: orgA, role: "TEAM_MEMBER" };
});

afterAll(async () => {
  await fake.close();
  for (const id of [orgA, orgB]) {
    await prisma.project.deleteMany({ where: { organizationId: id } });
    await prisma.organization.delete({ where: { id } }).catch(() => {});
  }
  await prisma.$disconnect();
});

describe("Step 1: intake", () => {
  it("creates a draft project with every intake field, owned by the creator", async () => {
    const p = await createProjectFromIntake(A, intake());
    expect(p).toMatchObject({
      status: "DRAFT",
      type: "EVENT_CONFERENCE",
      scale: "MEDIUM",
      teamSize: 6,
      currency: "USD",
      pmPosition: "Project Manager",
      departmentUnit: "Marketing",
      organizationId: orgA,
      ownerId: A.userId,
    });
    expect(Number(p.budgetAmount)).toBe(120000);
    expect(p.calendarId).toBeTruthy();
    expect(await prisma.projectMember.count({ where: { projectId: p.id, role: "OWNER" } })).toBe(1);
  });
  it("validates input: needs a name and a real description; rejects bad enums", async () => {
    await expect(createProjectFromIntake(A, intake({ name: " " }))).rejects.toThrow();
    await expect(createProjectFromIntake(A, intake({ description: "short" }))).rejects.toThrow();
    await expect(createProjectFromIntake(A, intake({ type: "NOPE" as never }))).rejects.toThrow();
    await expect(
      createProjectFromIntake(A, intake({ pmPosition: "King" as never }))
    ).rejects.toThrow();
  });
  it("team members cannot create projects", async () => {
    await expect(createProjectFromIntake(memberA, intake())).rejects.toBeInstanceOf(ForbiddenError);
  });
  it("autosave updates only the fields sent and audits before/after", async () => {
    const p = await createProjectFromIntake(A, intake({ name: "Autosave me" }));
    const u = await saveIntake(A, p.id, { name: "Autosaved name", teamSize: 12 });
    expect(u).toMatchObject({ name: "Autosaved name", teamSize: 12, type: "EVENT_CONFERENCE" });
    expect(u.description).toBe(p.description);
    const log = await prisma.auditLog.findFirst({
      where: { entityId: p.id, action: "UPDATE", entityType: "Project" },
      orderBy: { createdAt: "desc" },
    });
    expect(log?.before).toMatchObject({ name: "Autosave me", teamSize: 6 });
    expect(log?.after).toMatchObject({ name: "Autosaved name", teamSize: 12 });
  });
  it("custom type keeps free text only for CUSTOM", async () => {
    const p = await createProjectFromIntake(
      A,
      intake({ type: "CUSTOM", customType: "Warehouse automation" })
    );
    expect(p.customType).toBe("Warehouse automation");
    const u = await saveIntake(A, p.id, { type: "PRODUCT_LAUNCH" });
    expect(u.customType).toBeNull();
  });
  it("wizard progress only moves forward, and resumes at the high-water mark", async () => {
    const p = await createProjectFromIntake(A, intake());
    await setWizardStep(A, p.id, 3);
    await setWizardStep(A, p.id, 2);
    expect((await loadWizard(A, p.id)).project.wizardStep).toBe(3);
    expect((await loadWizard(A, p.id)).project.status).toBe("PLANNING");
  });
});

describe("tenant isolation on the wizard", () => {
  it("another org cannot read, edit, answer, generate or save a plan for this project", async () => {
    const p = await createProjectFromIntake(A, intake({ name: "Isolated" }));
    await generatePlan(A, p.id);
    const plan = await loadPlan(A, p.id);
    await expect(loadWizard(B, p.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(saveIntake(B, p.id, { name: "pwn" })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(generateQuestions(B, p.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(generatePlan(B, p.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(loadPlan(B, p.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(savePlan(B, p.id, plan)).rejects.toBeInstanceOf(ForbiddenError);
    expect((await prisma.project.findUniqueOrThrow({ where: { id: p.id } })).name).toBe("Isolated");
  });
  it("a team member without edit rights cannot change the wizard but a viewer-contributor can't either", async () => {
    const p = await createProjectFromIntake(A, intake());
    await prisma.projectMember.create({
      data: { projectId: p.id, userId: memberA.userId, role: "CONTRIBUTOR" },
    });
    await expect(saveIntake(memberA, p.id, { name: "nope" })).rejects.toBeInstanceOf(
      ForbiddenError
    );
    await expect(generatePlan(memberA, p.id)).rejects.toBeInstanceOf(ForbiddenError);
    expect((await loadWizard(memberA, p.id)).canEdit).toBe(false);
  });
  it("answers from another project cannot be overwritten through this project", async () => {
    const p1 = await createProjectFromIntake(A, intake({ name: "p1" }));
    const p2 = await createProjectFromIntake(A, intake({ name: "p2" }));
    await generateQuestions(A, p1.id);
    await generateQuestions(A, p2.id);
    const foreign = (await prisma.intakeAnswer.findFirstOrThrow({ where: { projectId: p2.id } }))
      .id;
    await saveAnswers(A, p1.id, [{ id: foreign, answer: "tampered", skipped: false }]);
    expect(
      (await prisma.intakeAnswer.findUniqueOrThrow({ where: { id: foreign } })).answer
    ).toBeNull();
  });
});

describe("Step 2: clarifying questions", () => {
  it("with no provider in dev, the Mock provider returns 3-6 valid questions that are stored and answerable", async () => {
    resetRateLimits();
    const p = await createProjectFromIntake(A, intake());
    const r = await generateQuestions(A, p.id);
    expect(r.source).toBe("ai");
    const rows = await prisma.intakeAnswer.findMany({
      where: { projectId: p.id },
      orderBy: { order: "asc" },
    });
    expect(rows.length).toBeGreaterThanOrEqual(3);
    expect(rows.length).toBeLessThanOrEqual(6);
    expect(rows.every((q) => q.rationale && q.question.endsWith("?"))).toBe(true);
    await saveAnswers(A, p.id, [
      { id: rows[0].id, answer: "Yes, booked", skipped: false },
      { id: rows[1].id, answer: null, skipped: true },
    ]);
    const after = await prisma.intakeAnswer.findMany({
      where: { projectId: p.id },
      orderBy: { order: "asc" },
    });
    expect(after[0]).toMatchObject({ answer: "Yes, booked", skipped: false });
    expect(after[1]).toMatchObject({ answer: null, skipped: true });
  });
  it("regenerating replaces the previous questions instead of piling up", async () => {
    resetRateLimits();
    const p = await createProjectFromIntake(A, intake());
    await generateQuestions(A, p.id);
    await generateQuestions(A, p.id);
    const n = await prisma.intakeAnswer.count({ where: { projectId: p.id } });
    expect(n).toBeLessThanOrEqual(6);
  });
});

describe("Step 3: WBS generation, persistence and editing", () => {
  let projectId = "";
  it("generates a plan through the AI pipeline and persists it with PMBOK items and gates", async () => {
    resetRateLimits();
    const p = await createProjectFromIntake(A, intake());
    projectId = p.id;
    const r = await generatePlan(A, p.id);
    expect(r.source).toBe("ai");
    const plan = await loadPlan(A, p.id);
    expect(plan.workstreams.length).toBeGreaterThanOrEqual(3);
    expect(missingStandardKeys(plan)).toEqual([]);
    expect(plan.activities.filter((a) => a.isGate).map((a) => a.name)).toEqual(
      expect.arrayContaining([
        "Charter Sign-off",
        "Plan Approval",
        "Go-Live Approval",
        "Closure Sign-off",
      ])
    );
    expect(hasErrors(validatePlan(plan, STANDARD_KEYS))).toBe(false);
    expect(findCycle(plan.activities)).toBeNull();
    // the AI never supplied dates, and none are stored
    const rows = await prisma.activity.findMany({ where: { projectId: p.id } });
    expect(rows.every((a) => a.plannedStart === null && a.plannedFinish === null)).toBe(true);
  });
  it("logs the generation with prompt version, provider and project", async () => {
    const log = await prisma.aIGenerationLog.findFirst({
      where: { organizationId: orgA, projectId, capability: "GENERATE_WBS" },
      orderBy: { createdAt: "desc" },
    });
    expect(log).toMatchObject({
      success: true,
      promptVersion: "generate-wbs@1",
      providerId: "MOCK",
    });
  });
  it("edits round-trip: rename, durations, dependency, delete a task, and codes renumber", async () => {
    let plan = await loadPlan(A, projectId);
    const task = plan.activities.find(
      (a) => !a.standardKey && !a.isMilestone && !plan.activities.some((c) => c.parentId === a.id)
    )!;
    const other = plan.activities.find(
      (a) =>
        !a.standardKey && a.id !== task.id && !a.isMilestone && a.workstreamId !== task.workstreamId
    )!;
    plan = updateActivity(plan, task.id, { name: "Renamed by user", durationM: 9 });
    plan = setDependency(plan, other.id, { predecessorId: task.id, type: "SS", lagDays: 2 });
    const saved = await savePlan(A, projectId, plan);
    const back = saved.activities.find((a) => a.id === task.id)!;
    expect(back).toMatchObject({ name: "Renamed by user", durationM: 9 });
    expect(back.durationO).toBeLessThanOrEqual(9);
    expect(saved.activities.find((a) => a.id === other.id)!.dependencies).toContainEqual({
      predecessorId: task.id,
      type: "SS",
      lagDays: 2,
    });
    const victim = saved.activities.find(
      (a) =>
        !a.standardKey &&
        !saved.activities.some((c) => c.parentId === a.id) &&
        a.id !== task.id &&
        a.id !== other.id
    )!;
    const before = saved.activities.length;
    const afterDelete = await savePlan(A, projectId, deleteActivity(saved, victim.id));
    expect(afterDelete.activities.length).toBe(before - 1);
    expect(new Set(afterDelete.activities.map((a) => a.wbsCode)).size).toBe(
      afterDelete.activities.length
    );
  });
  it("saving is audited", async () => {
    const n = await prisma.auditLog.count({
      where: { organizationId: orgA, entityType: "Plan", entityId: projectId },
    });
    expect(n).toBeGreaterThanOrEqual(2);
  });
  it("rejects a circular dependency submitted straight to the API, naming the cycle", async () => {
    const plan = await loadPlan(A, projectId);
    const [x, y] = plan.activities.filter((a) => !a.standardKey && !a.isMilestone).slice(0, 2);
    const evil = {
      ...plan,
      activities: plan.activities.map((a) =>
        a.id === x.id
          ? { ...a, dependencies: [{ predecessorId: y.id, type: "FS" as const, lagDays: 0 }] }
          : a.id === y.id
            ? { ...a, dependencies: [{ predecessorId: x.id, type: "FS" as const, lagDays: 0 }] }
            : a
      ),
    };
    const err = await savePlan(A, projectId, evil).catch((e) => e);
    expect(err).toBeInstanceOf(PlanValidationError);
    expect((err as Error).message).toMatch(/Circular dependency/);
    expect(findCycle((await loadPlan(A, projectId)).activities)).toBeNull(); // nothing was written
  });
  it("rejects invalid durations and orphan references submitted to the API", async () => {
    const plan = await loadPlan(A, projectId);
    const t = plan.activities.find(
      (a) => !a.standardKey && !a.isMilestone && !plan.activities.some((c) => c.parentId === a.id)
    )!;
    const bad = {
      ...plan,
      activities: plan.activities.map((a) =>
        a.id === t.id ? { ...a, durationO: 9, durationM: 2, durationP: 1 } : a
      ),
    };
    await expect(savePlan(A, projectId, bad)).rejects.toBeInstanceOf(PlanValidationError);
    const orphan = {
      ...plan,
      activities: plan.activities.map((a) =>
        a.id === t.id ? { ...a, workstreamId: "new-ws-ghost" } : a
      ),
    };
    await expect(savePlan(A, projectId, orphan)).rejects.toBeInstanceOf(PlanValidationError);
  });
  it("cannot reference or hijack another project's rows by id", async () => {
    const other = await createProjectFromIntake(A, intake({ name: "Other" }));
    await generatePlan(A, other.id);
    const otherPlan = await loadPlan(A, other.id);
    const mine = await loadPlan(A, projectId);
    const stolen = {
      ...mine,
      activities: [
        ...mine.activities,
        {
          ...otherPlan.activities.find((a) => !a.standardKey)!,
          workstreamId: mine.workstreams[0].id,
        },
      ],
    };
    await expect(savePlan(A, projectId, stolen)).rejects.toBeInstanceOf(ForbiddenError);
    const foreignWs = { ...mine, workstreams: [...mine.workstreams, otherPlan.workstreams[0]] };
    await expect(savePlan(A, projectId, foreignWs)).rejects.toBeInstanceOf(ForbiddenError);
    expect((await loadPlan(A, other.id)).activities.length).toBe(otherPlan.activities.length); // untouched
  });
  it("PMBOK items cannot be deleted by posting a plan without them, and the client cannot forge standard keys", async () => {
    const plan = await loadPlan(A, projectId);
    const std = plan.activities.find((a) => a.standardKey === "PROJECT_CHARTER")!;
    const without = {
      ...plan,
      activities: plan.activities
        .filter((a) => a.id !== std.id)
        .map((a) => ({
          ...a,
          dependencies: a.dependencies.filter((d) => d.predecessorId !== std.id),
        })),
    };
    await expect(savePlan(A, projectId, without)).rejects.toThrow(/required PMBOK/);
    const forged = {
      ...plan,
      activities: plan.activities.map((a) =>
        a.standardKey ? { ...a, standardKey: null } : { ...a, standardKey: "WBS" }
      ),
    };
    const saved = await savePlan(A, projectId, forged);
    expect(missingStandardKeys(saved)).toEqual([]);
    expect(saved.activities.filter((a) => a.standardKey === "WBS")).toHaveLength(1);
  });
  it("a plan without the PMBOK standard items is rejected, and nothing is written", async () => {
    const p = await createProjectFromIntake(A, intake({ name: "No standard items" }));
    // No plan yet: posting a hand-built plan with no standard items must fail.
    const generated = await loadPlan(A, projectId);
    const withoutStd = {
      workstreams: generated.workstreams.map((w) => ({ ...w, id: `new-${w.id}` })),
      activities: generated.activities
        .filter((a) => !a.standardKey)
        .map((a) => ({
          ...a,
          id: `new-${a.id}`,
          workstreamId: `new-${a.workstreamId}`,
          parentId: null,
          dependencies: [],
          standardKey: null,
        })),
    };
    expect(withoutStd.activities.length).toBeGreaterThan(0);
    await expect(savePlan(A, p.id, withoutStd)).rejects.toThrow(/PMBOK item is missing/);
    expect(await prisma.activity.count({ where: { projectId: p.id } })).toBe(0);
    // A legacy/damaged project whose stored rows lost their standard keys also cannot be saved as-is.
    resetRateLimits();
    const q = await createProjectFromIntake(A, intake({ name: "Damaged standard items" }));
    await generatePlan(A, q.id);
    await prisma.activity.updateMany({ where: { projectId: q.id }, data: { standardKey: null } });
    const damaged = await loadPlan(A, q.id);
    await expect(savePlan(A, q.id, damaged)).rejects.toThrow(/PMBOK item is missing/);
  });
  it("rejects malformed payloads at the schema boundary", async () => {
    await expect(
      savePlan(A, projectId, { workstreams: [], activities: [{ id: 1 }] } as never)
    ).rejects.toBeInstanceOf(PlanValidationError);
  });
  it("a baselined project can no longer be changed through the wizard", async () => {
    const p = await createProjectFromIntake(A, intake());
    await prisma.project.update({ where: { id: p.id }, data: { status: "BASELINED" } });
    await expect(saveIntake(A, p.id, { name: "late" })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(generatePlan(A, p.id)).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("section regeneration and 'ask AI to add'", () => {
  it("adds AI activities to the chosen workstream, links them, and keeps everything else", async () => {
    resetRateLimits();
    const p = await createProjectFromIntake(A, intake());
    await generatePlan(A, p.id);
    const before = await loadPlan(A, p.id);
    const ws = before.workstreams.find((w) => w.name !== "Project Management")!;
    const r = await regeneratePlanSection(A, p.id, {
      mode: "add_activities",
      workstreamId: ws.id,
      request: "add activities for the VIP reception",
    });
    expect(r.source).toBe("ai");
    expect(r.plan.activities.length).toBe(before.activities.length + 1);
    expect(
      r.plan.activities.some(
        (a) => a.name === "Mock-generated additional activity" && a.workstreamId === ws.id
      )
    ).toBe(true);
    expect(missingStandardKeys(r.plan)).toEqual([]);
    expect(hasErrors(validatePlan(r.plan, STANDARD_KEYS))).toBe(false);
  });
  it("regenerating a stream keeps PMBOK items in it and replaces the rest", async () => {
    resetRateLimits();
    const p = await createProjectFromIntake(A, intake());
    await generatePlan(A, p.id);
    const before = await loadPlan(A, p.id);
    const mgmt = before.workstreams.find((w) => w.name === "Project Management")!;
    const r = await regeneratePlanSection(A, p.id, {
      mode: "regenerate_workstream",
      workstreamId: mgmt.id,
      request: "",
    });
    expect(missingStandardKeys(r.plan)).toEqual([]);
    expect(r.plan.activities.filter((a) => a.standardKey).length).toBe(
      before.activities.filter((a) => a.standardKey).length
    );
  });
});

describe("no AI configured / AI failing -> built-in template, wizard still works", () => {
  it("with providers disabled in production the plan comes from the template with the 'Configure an AI provider' notice", async () => {
    resetRateLimits();
    const prev = process.env.NODE_ENV;
    (process.env as Record<string, string>).NODE_ENV = "production";
    try {
      const p = await createProjectFromIntake(
        B,
        intake({ type: "OFFICE_RELOCATION", name: "Move HQ" })
      );
      const q = await generateQuestions(B, p.id);
      expect(q.source).toBe("template");
      expect(q.notice?.message).toMatch(/Configure an AI provider/);
      expect(
        await prisma.intakeAnswer.count({ where: { projectId: p.id } })
      ).toBeGreaterThanOrEqual(3);
      const g = await generatePlan(B, p.id);
      expect(g.source).toBe("template");
      expect(g.notice?.code).toBe("NOT_CONFIGURED");
      const plan = await loadPlan(B, p.id);
      expect(plan.activities.some((a) => a.name === "Shortlist and evaluate sites")).toBe(true); // type-specific template
      expect(missingStandardKeys(plan)).toEqual([]);
      expect(hasErrors(validatePlan(plan, STANDARD_KEYS))).toBe(false);
    } finally {
      (process.env as Record<string, string>).NODE_ENV = prev ?? "test";
    }
  });
  it("when the configured provider returns garbage 3 times, it falls back to the matching template", async () => {
    resetRateLimits();
    await saveProviderConfig(B, {
      providerId: "OPENAI",
      enabled: true,
      apiKey: "sk-test-0000000000",
      baseUrl: `${fake.url}/v1`,
      defaultModel: "cfg-model",
    });
    await saveChain(B, { defaultProvider: "OPENAI", fallbacks: [], allowPmOverride: false });
    fakeState.rawAnswers = ["not json", '{"workstreams": 5}', "{}"];
    const p = await createProjectFromIntake(
      B,
      intake({ type: "TRAINING_PROGRAM", name: "Onboarding academy" })
    );
    const g = await generatePlan(B, p.id);
    expect(g.source).toBe("template");
    expect(g.notice?.code).toBe("ALL_FAILED");
    expect(
      (await loadPlan(B, p.id)).activities.some((a) => a.name === "Training needs analysis")
    ).toBe(true);
    const logs = await prisma.aIGenerationLog.findMany({
      where: { organizationId: orgB, projectId: p.id, capability: "GENERATE_WBS" },
    });
    expect(logs).toHaveLength(3);
    expect(logs.every((l) => !l.success)).toBe(true);
  });
  it("a real provider answer is converted, repaired and stored (cycle in the model output is removed)", async () => {
    resetRateLimits();
    const a = (key: string, deps: string[] = [], over: object = {}) => ({
      key,
      parentKey: null,
      name: `Real ${key}`,
      description: "d",
      deliverable: "x",
      processGroup: "EXECUTING",
      durationO: 1,
      durationM: 2,
      durationP: 3,
      effortHours: null,
      ownerRole: "Lead",
      isMilestone: false,
      isGate: false,
      dependsOn: deps.map((k) => ({ key: k, type: "FS", lagDays: 0 })),
      ...over,
    });
    fakeState.rawAnswers = [
      JSON.stringify({
        workstreams: [
          { name: "S1", description: "", activities: [a("x", ["y"]), a("y", ["x"])] },
          { name: "S2", description: "", activities: [a("z", ["x"])] },
          { name: "S3", description: "", activities: [a("w")] },
        ],
      }),
    ];
    const p = await createProjectFromIntake(B, intake({ name: "Repair me" }));
    const g = await generatePlan(B, p.id);
    expect(g.source).toBe("ai");
    expect(g.repairs.some((r) => /circular/i.test(r))).toBe(true);
    const plan = await loadPlan(B, p.id);
    expect(findCycle(plan.activities)).toBeNull();
    expect(plan.activities.some((x) => x.name === "Real x")).toBe(true);
    expect(missingStandardKeys(plan)).toEqual([]);
  });
});
