import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { createOrgUser, signupOrganization, type Actor } from "@/server/accounts";
import { createProjectFromIntake, type IntakeInput } from "@/server/wizard";
import { updateOrgSettings } from "@/server/org-settings";
import { saveChain, saveProviderConfig } from "@/server/ai-admin";
import { ForbiddenError } from "@/lib/auth/permissions";
import { resetRateLimits } from "@/lib/ai/rate-limit";
import {
  createLibraryEntry,
  deleteLibraryEntry,
  LibraryValidationError,
  listLibrary,
  updateLibraryEntry,
} from "@/server/stakeholder-library";
import {
  generateStakeholders,
  loadStakeholders,
  saveStakeholders,
  StakeholderValidationError,
} from "@/server/stakeholders";
import { quadrantFor, type StakeholderRowInput } from "@/lib/stakeholders/model";
import { newState, startFakeAI } from "../helpers/fake-ai-server";

const tag = `sh${Date.now()}`;
const orgIds: string[] = [];
let A: Actor; // org admin of org A, owns the projects
let pmA: Actor; // project manager in org A
let memberA: Actor; // team member in org A, contributor on the project
let strangerA: Actor; // team member in org A with no access to the project
let B: Actor; // another organization
let C: Actor; // org that talks to the fake AI server
let fake: { url: string; close: () => Promise<void> };
const fakeState = newState();
let projectId = "";

const intake = (over: Partial<IntakeInput> = {}): IntakeInput => ({
  name: "Partner Conference 2027",
  description: "Two-day partner conference for 300 attendees with venue, agenda and registration.",
  type: "EVENT_CONFERENCE",
  currency: "USD",
  scale: "MEDIUM",
  pmPosition: "Project Manager",
  ...over,
});

const row = (id: string, over: Partial<StakeholderRowInput> = {}): StakeholderRowInput => ({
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
  fake = await startFakeAI(fakeState);
  A = await signup("sha");
  B = await signup("shb");
  C = await signup("shc");
  pmA = await addUser(A, "shpm", "PROJECT_MANAGER");
  memberA = await addUser(A, "shmem", "TEAM_MEMBER");
  strangerA = await addUser(A, "shstr", "TEAM_MEMBER");
  const p = await createProjectFromIntake(pmA, intake());
  projectId = p.id;
  await prisma.projectMember.create({
    data: { projectId, userId: memberA.userId, role: "CONTRIBUTOR" },
  });
});

afterAll(async () => {
  await fake.close();
  for (const id of orgIds) {
    await prisma.project.deleteMany({ where: { organizationId: id } });
    await prisma.organization.delete({ where: { id } }).catch(() => {});
  }
  await prisma.$disconnect();
});

// -------------------------------------------------------------------------------------------
describe("stakeholder library (Org Admin)", () => {
  it("an Org Admin can add, edit and delete roles; each change is audited", async () => {
    const e = await createLibraryEntry(A, {
      roleName: "Works Council",
      isExternal: false,
      defaultConcerns: "Staff consultation",
    });
    expect(e.roleName).toBe("Works Council");
    const upd = await updateLibraryEntry(A, e.id, {
      roleName: "Works Council",
      isExternal: true,
      defaultConcerns: "",
    });
    expect([upd.isExternal, upd.defaultConcerns]).toEqual([true, null]);
    await deleteLibraryEntry(A, e.id);
    expect((await listLibrary(A)).some((x) => x.id === e.id)).toBe(false);
    const actions = (
      await prisma.auditLog.findMany({
        where: { entityType: "StakeholderLibraryEntry", entityId: e.id },
        orderBy: { createdAt: "asc" },
      })
    ).map((l) => l.action);
    expect(actions).toEqual(["CREATE", "UPDATE", "DELETE"]);
  });

  it("validates input and refuses a role that is already there (any spelling)", async () => {
    await createLibraryEntry(A, {
      roleName: "Legal & Compliance",
      isExternal: false,
      defaultConcerns: null,
    });
    await expect(
      createLibraryEntry(A, {
        roleName: "legal and compliance",
        isExternal: false,
        defaultConcerns: null,
      })
    ).rejects.toBeInstanceOf(LibraryValidationError);
    await expect(
      createLibraryEntry(A, { roleName: "   ", isExternal: false, defaultConcerns: null })
    ).rejects.toBeInstanceOf(LibraryValidationError);
  });

  it("only Org Admins can manage it: a project manager and a team member cannot", async () => {
    const input = { roleName: "Nope", isExternal: false, defaultConcerns: null };
    for (const who of [pmA, memberA]) {
      await expect(createLibraryEntry(who, input)).rejects.toBeInstanceOf(ForbiddenError);
      await expect(listLibrary(who)).rejects.toBeInstanceOf(ForbiddenError);
    }
    expect((await listLibrary(A)).some((x) => x.roleName === "Nope")).toBe(false);
  });

  it("is strictly per organization", async () => {
    const mine = await createLibraryEntry(A, {
      roleName: "Private A role",
      isExternal: false,
      defaultConcerns: null,
    });
    expect((await listLibrary(B)).some((x) => x.id === mine.id)).toBe(false);
    const input = { roleName: "Hijacked", isExternal: false, defaultConcerns: null };
    await expect(updateLibraryEntry(B, mine.id, input)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(deleteLibraryEntry(B, mine.id)).rejects.toBeInstanceOf(ForbiddenError);
    // Another org may use the same role name: uniqueness is per organization.
    await createLibraryEntry(B, {
      roleName: "Private A role",
      isExternal: false,
      defaultConcerns: null,
    });
    expect(
      (await prisma.stakeholderLibraryEntry.findUniqueOrThrow({ where: { id: mine.id } })).roleName
    ).toBe("Private A role");
  });
});

// -------------------------------------------------------------------------------------------
describe("the project's stakeholder register", () => {
  it("starts empty, and the org threshold defaults to 4", async () => {
    const r = await loadStakeholders(pmA, projectId);
    expect(r.rows).toEqual([]);
    expect(r.threshold).toBe(4);
    expect(r.canEdit).toBe(true);
  });

  it("saves, reloads in order, and swaps temporary ids for real ones", async () => {
    const saved = await saveStakeholders(pmA, projectId, [
      row("new-1", { name: "Sponsor", power: 5, interest: 5 }),
      row("new-2", {
        name: "Vendor",
        isExternal: true,
        power: 2,
        interest: 4,
        concerns: "Payment",
      }),
      row("new-3", { name: "Legal", power: 4, interest: 2 }),
    ]);
    expect(saved.map((s) => s.name)).toEqual(["Sponsor", "Vendor", "Legal"]);
    expect(saved.every((s) => !s.id.startsWith("new-"))).toBe(true);
    expect(saved.map((s) => s.quadrant)).toEqual([
      "MANAGE_CLOSELY",
      "KEEP_INFORMED",
      "KEEP_SATISFIED",
    ]);
    const again = await loadStakeholders(pmA, projectId);
    expect(again.rows.map((s) => s.id)).toEqual(saved.map((s) => s.id));
    expect(again.rows[1]).toMatchObject({ isExternal: true, concerns: "Payment" });
  });

  it("edits existing rows in place, adds new ones after them, deletes the ones left out", async () => {
    const cur = (await loadStakeholders(pmA, projectId)).rows;
    const [sponsor, vendor] = cur;
    const out = await saveStakeholders(pmA, projectId, [
      { ...vendor, name: "Venue operator" },
      { ...sponsor, power: 4 },
      row("new-9", { name: "Catering" }),
    ]);
    expect(out.map((s) => s.name)).toEqual(["Sponsor", "Venue operator", "Catering"]);
    expect(out.find((s) => s.name === "Venue operator")!.id).toBe(vendor.id);
    expect(await prisma.stakeholder.count({ where: { projectId } })).toBe(3);
  });

  it("the quadrant is derived server-side: a client-supplied one is ignored", async () => {
    const forged = {
      ...row("new-q", { name: "Forger", power: 1, interest: 1 }),
      quadrant: "MANAGE_CLOSELY",
    };
    const out = await saveStakeholders(pmA, projectId, [
      ...(await loadStakeholders(pmA, projectId)).rows,
      forged,
    ]);
    expect(out.find((s) => s.name === "Forger")!.quadrant).toBe("MONITOR");
    const db = await prisma.stakeholder.findFirstOrThrow({ where: { projectId, name: "Forger" } });
    expect(db.quadrant).toBe("MONITOR");
  });

  it("uses the org threshold, and a changed threshold re-derives every quadrant on read", async () => {
    const before = await loadStakeholders(pmA, projectId);
    const sponsor = before.rows.find((s) => s.name === "Sponsor")!;
    expect(sponsor).toMatchObject({ power: 4, interest: 5 });
    expect(sponsor.quadrant).toBe(quadrantFor(4, 5, 4));
    expect(sponsor.quadrant).toBe("MANAGE_CLOSELY");
    await updateOrgSettings(A, { name: "Org A", defaultCurrency: "USD", quadrantThreshold: 5 });
    try {
      const after = await loadStakeholders(pmA, projectId);
      expect(after.threshold).toBe(5);
      expect(after.rows.find((s) => s.name === "Sponsor")!.quadrant).toBe("KEEP_INFORMED");
      // Saving also stores the new derivation.
      const saved = await saveStakeholders(pmA, projectId, after.rows);
      const db = await prisma.stakeholder.findFirstOrThrow({
        where: { projectId, name: "Sponsor" },
      });
      expect(db.quadrant).toBe("KEEP_INFORMED");
      expect(saved.find((s) => s.name === "Sponsor")!.quadrant).toBe("KEEP_INFORMED");
    } finally {
      await updateOrgSettings(A, { name: "Org A", defaultCurrency: "USD", quadrantThreshold: 4 });
    }
    expect(
      (await loadStakeholders(pmA, projectId)).rows.find((s) => s.name === "Sponsor")!.quadrant
    ).toBe("MANAGE_CLOSELY");
  });

  it("rejects invalid scores, missing names, bad emails and duplicate ids; nothing is written", async () => {
    const before = await prisma.stakeholder.count({ where: { projectId } });
    const cur = (await loadStakeholders(pmA, projectId)).rows;
    for (const bad of [
      [...cur, row("new-b", { power: 9 })],
      [...cur, row("new-b", { interest: 0 })],
      [...cur, row("new-b", { name: " " })],
      [...cur, row("new-b", { contactEmail: "nope" })],
      [row("new-d"), row("new-d")],
    ])
      await expect(saveStakeholders(pmA, projectId, bad)).rejects.toBeInstanceOf(
        StakeholderValidationError
      );
    await expect(saveStakeholders(pmA, projectId, "not a list")).rejects.toBeInstanceOf(
      StakeholderValidationError
    );
    expect(await prisma.stakeholder.count({ where: { projectId } })).toBe(before);
  });

  it("a linked person must be in the same organization", async () => {
    const cur = (await loadStakeholders(pmA, projectId)).rows;
    const linked = await saveStakeholders(pmA, projectId, [
      { ...cur[0], linkedUserId: memberA.userId, contactEmail: "member@example.test" },
      ...cur.slice(1),
    ]);
    expect(linked[0].linkedUserId).toBe(memberA.userId);
    await expect(
      saveStakeholders(pmA, projectId, [{ ...cur[0], linkedUserId: B.userId }, ...cur.slice(1)])
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      saveStakeholders(pmA, projectId, [
        { ...cur[0], linkedUserId: "no-such-user" },
        ...cur.slice(1),
      ])
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(
      (await prisma.stakeholder.findUniqueOrThrow({ where: { id: cur[0].id } })).linkedUserId
    ).toBe(memberA.userId);
  });

  it("saving is audited with before and after", async () => {
    const log = await prisma.auditLog.findFirst({
      where: { entityType: "StakeholderRegister", entityId: projectId },
      orderBy: { createdAt: "desc" },
    });
    expect(log).toMatchObject({ action: "UPDATE", organizationId: A.organizationId });
    expect(log?.before).toHaveProperty("names");
    expect(log?.after).toHaveProperty("count");
  });

  it("a contributor can read the register but not change it, and gets no user directory", async () => {
    const r = await loadStakeholders(memberA, projectId);
    expect(r.rows.length).toBeGreaterThan(0);
    expect(r.canEdit).toBe(false);
    expect(r.users).toEqual([]);
    await expect(saveStakeholders(memberA, projectId, r.rows)).rejects.toBeInstanceOf(
      ForbiddenError
    );
    await expect(generateStakeholders(memberA, projectId)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("someone with no access to the project cannot read or change it", async () => {
    await expect(loadStakeholders(strangerA, projectId)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(saveStakeholders(strangerA, projectId, [])).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("another organization cannot read, change or generate stakeholders for this project", async () => {
    const before = await prisma.stakeholder.count({ where: { projectId } });
    await expect(loadStakeholders(B, projectId)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(saveStakeholders(B, projectId, [row("new-x")])).rejects.toBeInstanceOf(
      ForbiddenError
    );
    await expect(generateStakeholders(B, projectId)).rejects.toBeInstanceOf(ForbiddenError);
    expect(await prisma.stakeholder.count({ where: { projectId } })).toBe(before);
  });

  it("an id from another project cannot be edited or hijacked through this one", async () => {
    const other = await createProjectFromIntake(pmA, intake({ name: "Other project" }));
    const [foreign] = await saveStakeholders(pmA, other.id, [
      row("new-f", { name: "Other's stakeholder" }),
    ]);
    await expect(
      saveStakeholders(pmA, projectId, [{ ...foreign, name: "Hijacked" }])
    ).rejects.toBeInstanceOf(ForbiddenError);
    const still = await prisma.stakeholder.findUniqueOrThrow({ where: { id: foreign.id } });
    expect(still.name).toBe("Other's stakeholder");
    expect(still.projectId).toBe(other.id);
  });

  it("stakeholders of another organization's project stay out of reach even with a guessed id", async () => {
    const bProject = await createProjectFromIntake(B, intake({ name: "B project" }));
    const [bRow] = await saveStakeholders(B, bProject.id, [row("new-b1", { name: "B secret" })]);
    await expect(saveStakeholders(pmA, projectId, [{ ...bRow }])).rejects.toBeInstanceOf(
      ForbiddenError
    );
    expect((await prisma.stakeholder.findUniqueOrThrow({ where: { id: bRow.id } })).name).toBe(
      "B secret"
    );
  });

  it("a baselined project's register can no longer be changed", async () => {
    const p = await createProjectFromIntake(pmA, intake({ name: "Frozen" }));
    await saveStakeholders(pmA, p.id, [row("new-1")]);
    await prisma.project.update({ where: { id: p.id }, data: { status: "BASELINED" } });
    await expect(saveStakeholders(pmA, p.id, [])).rejects.toBeInstanceOf(ForbiddenError);
    await expect(generateStakeholders(pmA, p.id)).rejects.toBeInstanceOf(ForbiddenError);
    expect((await loadStakeholders(pmA, p.id)).rows).toHaveLength(1);
  });

  it("deleting the project deletes its register", async () => {
    const p = await createProjectFromIntake(pmA, intake({ name: "Doomed" }));
    await saveStakeholders(pmA, p.id, [row("new-1"), row("new-2", { name: "Two" })]);
    await prisma.project.delete({ where: { id: p.id } });
    expect(await prisma.stakeholder.count({ where: { projectId: p.id } })).toBe(0);
  });
});

// -------------------------------------------------------------------------------------------
describe("AI stakeholder suggestions", () => {
  it("with no provider configured (dev), the Mock provider suggests a valid register", async () => {
    resetRateLimits();
    const p = await createProjectFromIntake(pmA, intake({ name: "Mock suggestions" }));
    const r = await generateStakeholders(pmA, p.id);
    expect(r.added).toBeGreaterThanOrEqual(3);
    const reg = await loadStakeholders(pmA, p.id);
    expect(reg.rows).toHaveLength(r.added);
    expect(reg.rows.map((s) => s.name)).toContain("Project Sponsor");
    for (const s of reg.rows) {
      expect(s.power).toBeGreaterThanOrEqual(1);
      expect(s.quadrant).toBe(quadrantFor(s.power, s.interest, reg.threshold));
    }
    const log = await prisma.aIGenerationLog.findFirst({
      where: { projectId: p.id, capability: "SUGGEST_STAKEHOLDERS" },
    });
    expect(log).toMatchObject({ success: true, promptVersion: "suggest-stakeholders@1" });
  });

  it("running it again only adds missing roles and never overwrites the user's edits", async () => {
    resetRateLimits();
    const p = await createProjectFromIntake(pmA, intake({ name: "Suggest twice" }));
    await generateStakeholders(pmA, p.id);
    const first = (await loadStakeholders(pmA, p.id)).rows;
    const sponsor = first.find((s) => s.name === "Project Sponsor")!;
    const edited = first.map((s) =>
      s.id === sponsor.id ? { ...s, power: 1, interest: 1, concerns: "My own concern" } : s
    );
    await saveStakeholders(pmA, p.id, [...edited.slice(1), edited[0]]); // also drop nothing, reorder harmlessly
    resetRateLimits();
    const again = await generateStakeholders(pmA, p.id);
    expect(again.added).toBe(0);
    const after = (await loadStakeholders(pmA, p.id)).rows;
    expect(after).toHaveLength(first.length);
    const mine = after.find((s) => s.id === sponsor.id)!;
    expect([mine.power, mine.interest, mine.concerns]).toEqual([1, 1, "My own concern"]);
  });

  it("a removed role is suggested again, but the rest stays untouched", async () => {
    resetRateLimits();
    const p = await createProjectFromIntake(pmA, intake({ name: "Suggest after delete" }));
    await generateStakeholders(pmA, p.id);
    const first = (await loadStakeholders(pmA, p.id)).rows;
    await saveStakeholders(
      pmA,
      p.id,
      first.filter((s) => s.name !== "Project Sponsor")
    );
    resetRateLimits();
    const again = await generateStakeholders(pmA, p.id);
    expect(again.added).toBe(1);
    expect((await loadStakeholders(pmA, p.id)).rows.map((s) => s.name)).toContain(
      "Project Sponsor"
    );
  });

  describe("through a real provider adapter (fake server): library first, threshold in context", () => {
    const ai = (over: Record<string, unknown>) => ({
      name: "CFO / Finance",
      roleTitle: "Approves the budget",
      libraryRole: null,
      isExternal: false,
      power: 4,
      interest: 3,
      attitude: "NEUTRAL",
      concerns: "Budget",
      engagementStrategy: "Monthly update",
      suggestedQuadrant: "MONITOR", // deliberately wrong: must be ignored
      ...over,
    });

    it("passes the library and threshold to the model and stores library roles under their canonical names", async () => {
      resetRateLimits();
      await saveProviderConfig(C, {
        providerId: "OPENAI",
        enabled: true,
        apiKey: "sk-test-0000000000",
        baseUrl: `${fake.url}/v1`,
        defaultModel: "cfg-model",
      });
      await saveChain(C, { defaultProvider: "OPENAI", fallbacks: [], allowPmOverride: false });
      await createLibraryEntry(C, {
        roleName: "Works Council",
        isExternal: false,
        defaultConcerns: "Staff consultation rights",
      });
      await updateOrgSettings(C, { name: "Org C", defaultCurrency: "USD", quadrantThreshold: 5 });
      const p = await createProjectFromIntake(C, intake({ name: "Provider-backed" }));
      fakeState.requests.length = 0;
      fakeState.answer = {
        stakeholders: [
          ai({ name: "the works council", libraryRole: "works council", power: 5, interest: 5 }),
          ai({ name: "CFO / Finance" }),
          ai({ name: "Sponsor", power: 5, interest: 4 }),
          ai({ name: "cfo / finance" }), // duplicate: dropped
        ],
      };
      const r = await generateStakeholders(C, p.id);
      expect(r.source).toBe("ai");
      expect(r.added).toBe(3);

      const sent = JSON.stringify(fakeState.requests.map((q) => q.body));
      expect(sent).toContain("Works Council");
      expect(sent).toContain("Staff consultation rights");
      expect(sent).toMatch(/highThreshold\\":\s*5/);

      const reg = await loadStakeholders(C, p.id);
      expect(reg.threshold).toBe(5);
      const wc = reg.rows.find((s) => s.name === "Works Council")!;
      expect(wc.concerns).toBe("Budget"); // the model's concerns; the library fills them only when the model gives none
      // Quadrants come from OUR threshold (5), never from the model's suggestedQuadrant.
      expect(wc.quadrant).toBe("MANAGE_CLOSELY");
      expect(reg.rows.find((s) => s.name === "Sponsor")!.quadrant).toBe("KEEP_SATISFIED");
      expect(reg.rows.find((s) => s.name === "CFO / Finance")!.quadrant).toBe("MONITOR");
    });

    it("a provider that keeps returning garbage falls back to the template, library first", async () => {
      resetRateLimits();
      const p = await createProjectFromIntake(C, intake({ name: "Garbage provider" }));
      fakeState.rawAnswers = ["not json", '{"stakeholders": 5}', "{}"];
      const r = await generateStakeholders(C, p.id);
      expect(r.source).toBe("template");
      expect(r.notice).toBeTruthy();
      const reg = await loadStakeholders(C, p.id);
      expect(reg.rows[0].name).toBe("Works Council"); // the org's own role leads
      expect(reg.rows.map((s) => s.name)).toContain("Project Sponsor");
    });

    it("an invalid answer (only two stakeholders) is re-prompted, then accepted when fixed", async () => {
      resetRateLimits();
      const p = await createProjectFromIntake(C, intake({ name: "Reprompt" }));
      fakeState.rawAnswers = [
        JSON.stringify({ stakeholders: [ai({ name: "A role" }), ai({ name: "B role" })] }),
        JSON.stringify({
          stakeholders: [ai({ name: "A role" }), ai({ name: "B role" }), ai({ name: "C role" })],
        }),
      ];
      const r = await generateStakeholders(C, p.id);
      expect(r.source).toBe("ai");
      expect(r.added).toBe(3);
    });
  });
});
