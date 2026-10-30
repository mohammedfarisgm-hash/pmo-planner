import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { createOrgUser, signupOrganization, type Actor } from "@/server/accounts";
import { createProjectFromIntake, generatePlan, loadPlan, type IntakeInput } from "@/server/wizard";
import { saveStakeholders } from "@/server/stakeholders";
import { generateRaci, loadRaci } from "@/server/governance";
import { commitSchedule, saveTimeline } from "@/server/schedule";
import { BaselineBlockedError, approveAndBaseline, loadBaselineVersion } from "@/server/baseline";
import { loadTracking, updateProgress } from "@/server/tracking";
import {
  ChangeError,
  ChangeNeedsRefreshError,
  approveChangeRequest,
  loadChangeControl,
  previewChange,
  raiseChangeRequest,
  refreshChangeRequest,
  rejectChangeRequest,
  withdrawChangeRequest,
} from "@/server/change-control";
import { getOrgSettings, updateOrgSettings } from "@/server/org-settings";
import { ForbiddenError } from "@/lib/auth/permissions";
import { addSponsorAsViewer } from "@/server/change-control";
import { loadRaci as loadRaciMatrix } from "@/server/governance";
import { resetRateLimits } from "@/lib/ai/rate-limit";
import { fixToday, resetClock } from "@/lib/clock";
import type { ChangeOp } from "@/lib/change/ops";
import type { StakeholderRowInput } from "@/lib/stakeholders/model";

const tag = `cc${Date.now()}`;
const orgIds: string[] = [];
let admin: Actor;
let pm: Actor;
let sponsor: Actor; // linked to the "Project Sponsor" stakeholder; a project viewer
let member: Actor; // contributor
let viewer: Actor;
let stranger: Actor;
let B: Actor;
let projectId = "";

const START = "2027-03-07";
const TODAY = "2027-03-07";
const WIDE = "2027-12-30";
const TIGHT = "2027-03-25";

const intake = (name: string): IntakeInput => ({
  name,
  description: "Two-day company conference for 300 employees with venue, agenda and registration.",
  type: "PRODUCT_LAUNCH", // a non-event type: a plain finish date needs no event dates to baseline
  currency: "USD",
  scale: "MEDIUM",
  pmPosition: "Project Manager",
});
const sh = (id: string, name: string, linkedUserId: string | null = null): StakeholderRowInput => ({
  id,
  name,
  roleTitle: "Role",
  isExternal: false,
  power: 5,
  interest: 5,
  attitude: "SUPPORTER",
  concerns: "",
  engagementStrategy: "",
  linkedUserId,
  contactEmail: null,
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

/** A baselined project, with the sponsor linked and the team members attached. */
async function baselined(
  name: string,
  finish = WIDE,
  ack?: string,
  opts: { sponsorUser?: Actor; sponsorOnProject?: boolean } = {}
) {
  const sponsorUser = opts.sponsorUser ?? sponsor;
  resetRateLimits(); // every project here generates a plan with the (mock) AI
  const id = (await createProjectFromIntake(pm, intake(name))).id;
  await generatePlan(pm, id);
  await saveStakeholders(pm, id, [
    sh("new-1", "Project Sponsor", sponsorUser.userId),
    sh("new-2", "Venue Manager"),
  ]);
  await saveTimeline(pm, id, {
    startDate: START,
    finishDate: finish,
    calendarId: null,
    bufferPct: 10,
    basis: "MOST_LIKELY",
  });
  await generateRaci(pm, id);
  await commitSchedule(pm, id);
  await approveAndBaseline(pm, id, ack ? { acknowledgementReason: ack } : {});
  await prisma.projectMember.createMany({
    data: [
      ...(opts.sponsorOnProject === false
        ? []
        : [{ projectId: id, userId: sponsorUser.userId, role: "VIEWER" as const }]),
      { projectId: id, userId: member.userId, role: "CONTRIBUTOR" as const },
      { projectId: id, userId: viewer.userId, role: "VIEWER" as const },
    ],
  });
  return id;
}

const tasks = async (id: string) =>
  (await loadTracking(pm, id)).rows.filter((r) => r.isLeaf && r.kind === "task");
/** A task that can be removed without leaving its group empty. */
const victimOf = (view: Awaited<ReturnType<typeof loadChangeControl>>, needSuccessor = false) =>
  view.form.activities.find(
    (a) =>
      a.kind === "task" &&
      !a.removeBlockedReason &&
      (a.parentId === null ||
        view.form.activities.filter((x) => x.parentId === a.parentId).length >= 2) &&
      (!needSuccessor ||
        view.form.activities.some((x) => x.dependsOn.some((d) => d.predecessorId === a.id)))
  )!;
const workstream = async (id: string) => (await loadChangeControl(pm, id)).form.workstreams[0].id;

const addOp = (
  ws: string,
  over: Partial<Extract<ChangeOp, { op: "ADD_ACTIVITY" }>> = {}
): ChangeOp => ({
  op: "ADD_ACTIVITY",
  id: "new-a",
  workstreamId: ws,
  parentId: null,
  name: "Extra rehearsal",
  description: "",
  deliverable: "",
  processGroup: "EXECUTING",
  duration: 3,
  isMilestone: false,
  isGate: false,
  ownerRole: "",
  approverStakeholderId: null,
  dependencies: [],
  ...over,
});
const reasonText = "The client asked for a second rehearsal day.";

async function raise(by: Actor, id: string, operations: ChangeOp[], title = "Add a rehearsal") {
  return raiseChangeRequest(by, id, { title, reason: reasonText, operations });
}
const request = async (id: string, number: number) =>
  prisma.changeRequest.findFirstOrThrow({ where: { projectId: id, number } });
const viewOf = async (by: Actor, id: string, number: number) =>
  (await loadChangeControl(by, id)).requests.find((r) => r.number === number)!;

beforeAll(async () => {
  resetRateLimits();
  fixToday(TODAY);
  admin = await signup("cca");
  B = await signup("ccb");
  pm = await addUser(admin, "ccpm", "PROJECT_MANAGER");
  sponsor = await addUser(admin, "ccsponsor", "PROJECT_MANAGER");
  member = await addUser(admin, "ccmem", "TEAM_MEMBER");
  viewer = await addUser(admin, "ccview", "TEAM_MEMBER");
  stranger = await addUser(admin, "ccstr", "TEAM_MEMBER");
  projectId = await baselined("Change Conference");
});

beforeEach(() => fixToday(TODAY));
afterEach(() => resetClock());

afterAll(async () => {
  for (const id of orgIds) {
    await prisma.project.deleteMany({ where: { organizationId: id } });
    await prisma.organization.delete({ where: { id } }).catch(() => {});
  }
  await prisma.$disconnect();
});

// -------------------------------------------------------------------------------------------
describe("who can raise a change request", () => {
  it("a project editor can; team members, viewers and outsiders cannot", async () => {
    const ws = await workstream(projectId);
    for (const who of [member, viewer, stranger, B])
      await expect(raise(who, projectId, [addOp(ws)])).rejects.toBeInstanceOf(ForbiddenError);
    await expect(previewChange(member, projectId, [addOp(ws)])).rejects.toBeInstanceOf(
      ForbiddenError
    );
    expect(await prisma.changeRequest.count({ where: { projectId } })).toBe(0);
  });

  it("is refused before the project has a baseline", async () => {
    const draft = (await createProjectFromIntake(pm, intake("Not baselined"))).id;
    await generatePlan(pm, draft);
    const draftWs = (await loadPlan(pm, draft)).workstreams[0].id;
    await expect(
      raiseChangeRequest(pm, draft, {
        title: "Too early",
        reason: reasonText,
        operations: [addOp(draftWs)],
      })
    ).rejects.toThrow(/starts once the project has a baseline/);
    const view = await loadChangeControl(pm, draft);
    expect(view.active).toBe(false);
    expect(view.canRaise).toBe(false);
  });

  it("needs a title, a written reason and valid changes", async () => {
    const ws = await workstream(projectId);
    const bad = [
      { title: "", reason: reasonText, operations: [addOp(ws)] },
      { title: "Fine title", reason: "short", operations: [addOp(ws)] },
      { title: "Fine title", reason: reasonText, operations: [] },
      { title: "Fine title", reason: reasonText, operations: [{ op: "NOPE" }] },
    ];
    for (const b of bad)
      await expect(raiseChangeRequest(pm, projectId, b)).rejects.toBeInstanceOf(ChangeError);
    expect(await prisma.changeRequest.count({ where: { projectId } })).toBe(0);
  });
});

// -------------------------------------------------------------------------------------------
describe("what a request can change, and what it shows", () => {
  it("shows the finish and critical-path impact, the diff, and what approval will fill in", async () => {
    const ws = await workstream(projectId);
    const t = (await tasks(projectId))[0];
    const { impact } = await previewChange(pm, projectId, [
      addOp(ws, { dependencies: [{ predecessorId: t.id, type: "FS", lagDays: 0 }] }),
    ]);
    expect(impact.activities).toMatchObject({ added: 1, removed: 0 });
    expect(impact.activities.after).toBe(impact.activities.before + 1);
    expect(impact.summary[0]).toContain("Extra rehearsal");
    expect(impact.changes.some((c) => c.kinds.includes("added"))).toBe(true);
    expect(impact.finish.before).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(typeof impact.finish.shiftWorkingDays).toBe("number");
    expect(impact.criticalPath.after).toBeGreaterThanOrEqual(0);
    // The new activity has no RACI yet: approval fills it from the default.
    expect(impact.repairs.some((r) => r.includes("Extra rehearsal"))).toBe(true);
    expect(impact.blockers).toEqual([]);
    // A preview saves nothing.
    expect(await prisma.changeRequest.count({ where: { projectId } })).toBe(0);
  });

  it("refuses changes that cannot apply: standard items, started work, cycles, missing links, foreign ids", async () => {
    const ws = await workstream(projectId);
    const view = await loadChangeControl(pm, projectId);
    const standard = view.form.activities.find((a) => a.removeBlockedReason?.includes("PMBOK"))!;
    expect(standard).toBeTruthy();
    await expect(
      previewChange(pm, projectId, [{ op: "REMOVE_ACTIVITY", activityId: standard.id }])
    ).rejects.toThrow(/PMBOK/);

    const [a, b] = await tasks(projectId);
    // b waits for a, and then a waits for b: a cycle, named as one.
    await expect(
      previewChange(pm, projectId, [
        { op: "SET_DEPENDENCY", successorId: b.id, predecessorId: a.id, type: "FS", lagDays: 0 },
        { op: "SET_DEPENDENCY", successorId: a.id, predecessorId: b.id, type: "FS", lagDays: 0 },
      ])
    ).rejects.toThrow(/ircular/);
    await expect(
      previewChange(pm, projectId, [
        { op: "REMOVE_DEPENDENCY", successorId: a.id, predecessorId: "does-not-exist" },
      ])
    ).rejects.toBeInstanceOf(ChangeError);
    await expect(previewChange(pm, projectId, [addOp("not-a-workstream")])).rejects.toBeInstanceOf(
      ChangeError
    );
    // An activity of another project in the same organization is just as unknown.
    const other = await baselined("Another project");
    const foreign = (await tasks(other))[0];
    await expect(
      previewChange(pm, projectId, [{ op: "REMOVE_ACTIVITY", activityId: foreign.id }])
    ).rejects.toBeInstanceOf(ChangeError);
    await expect(
      previewChange(pm, projectId, [addOp(ws, { approverStakeholderId: "someone-elses" })])
    ).rejects.toBeInstanceOf(ChangeError);
  });

  it("work that has started cannot be removed", async () => {
    const id = await baselined("Started work");
    const t = victimOf(await loadChangeControl(pm, id));
    await updateProgress(pm, id, t.id, { status: "IN_PROGRESS", percentComplete: 10 });
    await expect(
      previewChange(pm, id, [{ op: "REMOVE_ACTIVITY", activityId: t.id }])
    ).rejects.toThrow(/progress recorded/);
    const view = await loadChangeControl(pm, id);
    expect(view.form.activities.find((a) => a.id === t.id)!.removeBlockedReason).toMatch(
      /progress/
    );
  });

  it("removing an activity shows the links that disappear", async () => {
    const id = await baselined("Removal");
    const view = await loadChangeControl(pm, id);
    const withSuccessor = victimOf(view, true);
    expect(withSuccessor).toBeTruthy();
    const { impact } = await previewChange(pm, id, [
      { op: "REMOVE_ACTIVITY", activityId: withSuccessor.id },
    ]);
    expect(impact.activities.removed).toBe(1);
    expect(impact.droppedLinks.length).toBeGreaterThan(0);
    expect(impact.changes.some((c) => c.kinds.includes("removed"))).toBe(true);
  });
});

// -------------------------------------------------------------------------------------------
describe("deciding a request", () => {
  it("the sponsor approves: scope changes, the RACI is filled, and a new baseline version is written", async () => {
    const id = await baselined("Approve flow");
    const ws = await workstream(id);
    const t = (await tasks(id))[0];
    const before = await loadBaselineVersion(pm, id, 1);
    const r = await raise(pm, id, [
      addOp(ws, { dependencies: [{ predecessorId: t.id, type: "FS", lagDays: 0 }] }),
    ]);
    expect(r.number).toBe(1);
    const v = await viewOf(sponsor, id, 1);
    expect(v.status).toBe("PENDING");
    expect(v.can).toMatchObject({ approve: true, reject: true, withdraw: false, refresh: false });

    const out = await approveChangeRequest(sponsor, id, r.id, { impactHash: v.impactHash });
    expect(out.version).toBe(2);

    const added = (await loadPlan(pm, id)).activities.find((a) => a.name === "Extra rehearsal")!;
    expect(added).toBeTruthy();
    expect(added.dependencies.map((d) => d.predecessorId)).toEqual([t.id]);
    const raci = await loadRaci(pm, id);
    expect(raci.violations).toEqual([]);
    const mine = raci.cells.filter((c) => c.activityId === added.id);
    expect(mine.filter((c) => c.role === "ACCOUNTABLE")).toHaveLength(1);
    expect(mine.filter((c) => c.role === "RESPONSIBLE").length).toBeGreaterThan(0);

    const v2 = await loadBaselineVersion(pm, id, 2);
    expect(v2.reason).toBe("Change request #1: Add a rehearsal");
    expect(v2.snapshot.activities.some((a) => a.name === "Extra rehearsal")).toBe(true);
    // The original baseline is exactly as it was.
    expect(await loadBaselineVersion(pm, id, 1)).toEqual(before);
    const row = await request(id, 1);
    expect(row).toMatchObject({
      status: "APPROVED",
      decidedById: sponsor.userId,
      resultingVersion: 2,
      selfApproved: false,
    });
    const audits = await prisma.auditLog.findMany({
      where: { organizationId: pm.organizationId, entityType: "ChangeRequest", entityId: r.id },
    });
    expect(audits.map((a) => a.action).sort()).toEqual(["CREATE", "UPDATE"]);
    const tracked = (await loadTracking(pm, id)).rows.find((x) => x.id === added.id)!;
    expect(tracked.baselineStart).not.toBeNull();
  });

  it("an Org Admin who did not raise it can approve; a PM who is not the sponsor cannot", async () => {
    const id = await baselined("Admin approves");
    const ws = await workstream(id);
    const r = await raise(pm, id, [addOp(ws)]);
    const v = await viewOf(pm, id, 1);
    expect(v.can.approve).toBe(false);
    expect(v.approveBlockedReason).toMatch(/sponsor|Org Admin/);
    for (const who of [pm, member, viewer, stranger])
      await expect(
        approveChangeRequest(who, id, r.id, { impactHash: v.impactHash })
      ).rejects.toBeInstanceOf(ForbiddenError);
    expect((await request(id, 1)).status).toBe("PENDING");
    await approveChangeRequest(admin, id, r.id, { impactHash: v.impactHash });
    expect((await request(id, 1)).status).toBe("APPROVED");
  });

  it("only the stakeholder named Project Sponsor counts: a user linked to another stakeholder cannot approve", async () => {
    const id = await baselined("Not the sponsor");
    const ws = await workstream(id);
    const venue = await prisma.stakeholder.findFirstOrThrow({
      where: { projectId: id, name: "Venue Manager" },
    });
    await prisma.stakeholder.update({
      where: { id: venue.id },
      data: { linkedUserId: viewer.userId },
    });
    const r = await raise(pm, id, [addOp(ws)]);
    const v = await viewOf(viewer, id, 1);
    expect(v.can.approve).toBe(false);
    await expect(
      approveChangeRequest(viewer, id, r.id, { impactHash: v.impactHash })
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect((await request(id, 1)).status).toBe("PENDING");
  });

  it("whoever raised a request cannot approve it, even an Org Admin (default)", async () => {
    const id = await baselined("No self approval");
    const ws = await workstream(id);
    const r = await raise(admin, id, [addOp(ws)]);
    const v = await viewOf(admin, id, 1);
    expect(v.can.approve).toBe(false);
    expect(v.approveBlockedReason).toMatch(/raised this request/);
    await expect(
      approveChangeRequest(admin, id, r.id, {
        impactHash: v.impactHash,
        selfApprovalReason: "I really want this one approved now.",
      })
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      rejectChangeRequest(admin, id, r.id, { comment: "Rejecting my own request here." })
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect((await request(id, 1)).status).toBe("PENDING");
    // The sponsor can.
    await approveChangeRequest(sponsor, id, r.id, { impactHash: v.impactHash });
    expect((await request(id, 1)).status).toBe("APPROVED");
  });

  it("with the self-approval setting on, a written justification is required, saved and audited", async () => {
    const id = await baselined("Self approval");
    const ws = await workstream(id);
    const s = await getOrgSettings(admin);
    const settings = {
      name: s.name,
      defaultCurrency: s.defaultCurrency as "USD",
      quadrantThreshold: s.quadrantThreshold,
    };
    await updateOrgSettings(admin, { ...settings, allowChangeSelfApproval: true });
    try {
      const r = await raise(admin, id, [addOp(ws)]);
      const v = await viewOf(admin, id, 1);
      expect(v.can.approve).toBe(true);
      expect(v.needsSelfApprovalReason).toBe(true);
      // The setting does not let a PM who is neither sponsor nor admin approve their own request.
      const r2 = await raise(pm, id, [addOp(ws, { id: "new-b", name: "Another" })]);
      const v2 = await viewOf(pm, id, 2);
      expect(v2.can.approve).toBe(false);
      await expect(
        approveChangeRequest(pm, id, r2.id, { impactHash: v2.impactHash })
      ).rejects.toBeInstanceOf(ForbiddenError);

      for (const reason of [undefined, "", "   ", "ok"])
        await expect(
          approveChangeRequest(admin, id, r.id, {
            impactHash: v.impactHash,
            selfApprovalReason: reason,
          })
        ).rejects.toBeInstanceOf(ChangeError);
      expect((await request(id, 1)).status).toBe("PENDING");

      const why = "We are a two-person team and I am the only admin.";
      await approveChangeRequest(admin, id, r.id, {
        impactHash: v.impactHash,
        selfApprovalReason: `  ${why}  `,
      });
      const row = await request(id, 1);
      expect(row).toMatchObject({
        status: "APPROVED",
        selfApproved: true,
        selfApprovalReason: why,
      });
      const audit = await prisma.auditLog.findFirst({
        where: { entityType: "ChangeRequestSelfApproval", entityId: r.id },
      });
      expect(audit).not.toBeNull();
      expect(JSON.stringify(audit!.after)).toContain(why);
    } finally {
      await updateOrgSettings(admin, { ...settings, allowChangeSelfApproval: false });
    }
  });

  it("the stored impact must match what the approver was shown", async () => {
    const id = await baselined("Hash");
    const ws = await workstream(id);
    const r = await raise(pm, id, [addOp(ws)]);
    await expect(
      approveChangeRequest(sponsor, id, r.id, { impactHash: "0000000000000000" })
    ).rejects.toBeInstanceOf(ChangeError);
    expect((await request(id, 1)).status).toBe("PENDING");
  });

  it("a rejection needs a written reason and is kept; a decided request can never be edited", async () => {
    const id = await baselined("Reject");
    const ws = await workstream(id);
    const r = await raise(pm, id, [addOp(ws)]);
    for (const c of ["", "no", "   "])
      await expect(rejectChangeRequest(sponsor, id, r.id, { comment: c })).rejects.toBeInstanceOf(
        ChangeError
      );
    for (const who of [pm, member, viewer, stranger])
      await expect(
        rejectChangeRequest(who, id, r.id, { comment: "Not in scope for this quarter." })
      ).rejects.toBeInstanceOf(ForbiddenError);
    await rejectChangeRequest(sponsor, id, r.id, { comment: "Not in scope for this quarter." });
    const row = await request(id, 1);
    expect(row).toMatchObject({
      status: "REJECTED",
      decidedById: sponsor.userId,
      decisionComment: "Not in scope for this quarter.",
    });
    expect(await prisma.baseline.count({ where: { projectId: id } })).toBe(1);
    expect((await loadPlan(pm, id)).activities.some((a) => a.name === "Extra rehearsal")).toBe(
      false
    );
    // It stays in the list, with its reason.
    const v = await viewOf(pm, id, 1);
    expect(v.status).toBe("REJECTED");
    expect(v.can).toEqual({ approve: false, reject: false, withdraw: false, refresh: false });
    // The database itself refuses to change a decided request.
    await expect(
      prisma.changeRequest.update({ where: { id: r.id }, data: { status: "APPROVED" } })
    ).rejects.toThrow(/cannot be changed/);
    await expect(
      prisma.changeRequest.update({ where: { id: r.id }, data: { title: "Edited" } })
    ).rejects.toThrow(/cannot be changed/);
    // Nor can it be decided again.
    await expect(
      approveChangeRequest(sponsor, id, r.id, { impactHash: row.impactHash })
    ).rejects.toBeInstanceOf(ChangeError);
  });

  it("only the raiser (or an Org Admin) can withdraw, and a withdrawn request is kept", async () => {
    const id = await baselined("Withdraw");
    const ws = await workstream(id);
    const r = await raise(pm, id, [addOp(ws)]);
    for (const who of [sponsor, member, viewer, stranger])
      await expect(withdrawChangeRequest(who, id, r.id)).rejects.toBeInstanceOf(ForbiddenError);
    await withdrawChangeRequest(pm, id, r.id);
    expect(await request(id, 1)).toMatchObject({ status: "WITHDRAWN", decidedById: pm.userId });
    await expect(withdrawChangeRequest(pm, id, r.id)).rejects.toBeInstanceOf(ChangeError);
  });

  it("another organization cannot see or decide a request", async () => {
    const id = await baselined("Tenant");
    const ws = await workstream(id);
    const r = await raise(pm, id, [addOp(ws)]);
    const v = await viewOf(pm, id, 1);
    await expect(loadChangeControl(B, id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      approveChangeRequest(B, id, r.id, { impactHash: v.impactHash })
    ).rejects.toBeInstanceOf(ForbiddenError);
    // A request id from one project used on another project is just as unknown.
    const other = await baselined("Tenant other");
    await expect(
      approveChangeRequest(admin, other, r.id, { impactHash: v.impactHash })
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(withdrawChangeRequest(admin, other, r.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(refreshChangeRequest(pm, other, r.id)).rejects.toBeInstanceOf(ForbiddenError);
  });
});

// -------------------------------------------------------------------------------------------
describe("other pending requests after one is approved", () => {
  it("are marked Needs refresh, cannot be approved until their raiser refreshes them, then can", async () => {
    const id = await baselined("Needs refresh");
    const ws = await workstream(id);
    const r1 = await raise(pm, id, [addOp(ws)], "First change");
    const r2 = await raise(
      pm,
      id,
      [addOp(ws, { id: "new-b", name: "Second extra" })],
      "Second change"
    );
    const r3 = await raise(
      pm,
      id,
      [addOp(ws, { id: "new-c", name: "Third extra" })],
      "Third change"
    );
    await withdrawChangeRequest(pm, id, r3.id);

    const v1 = await viewOf(sponsor, id, 1);
    await approveChangeRequest(sponsor, id, r1.id, { impactHash: v1.impactHash });

    const second = await viewOf(sponsor, id, 2);
    expect(second.needsRefresh).toBe(true);
    expect(second.can.approve).toBe(false);
    expect(second.approveBlockedReason).toMatch(/refresh/i);
    // Decided requests are not touched.
    expect((await request(id, 3)).status).toBe("WITHDRAWN");
    expect((await request(id, 3)).needsRefresh).toBe(false);

    // A clean, explained refusal: not a generic stale-hash error.
    const err = await approveChangeRequest(sponsor, id, r2.id, {
      impactHash: second.impactHash,
    }).catch((e) => e);
    expect(err).toBeInstanceOf(ChangeNeedsRefreshError);
    expect((await request(id, 2)).status).toBe("PENDING");

    // Only the raiser (with edit rights) can refresh it.
    for (const who of [sponsor, member, viewer])
      await expect(refreshChangeRequest(who, id, r2.id)).rejects.toBeInstanceOf(ForbiddenError);
    const staleImpact = second.impact;
    await refreshChangeRequest(pm, id, r2.id);
    const fresh = await viewOf(sponsor, id, 2);
    expect(fresh.needsRefresh).toBe(false);
    expect(fresh.baseVersion).toBe(2);
    expect(fresh.can.approve).toBe(true);
    expect(fresh.impactHash).not.toBe(second.impactHash);
    // The refreshed impact counts the activity the first change already added.
    expect(fresh.impact.activities.before).toBe(staleImpact.activities.before + 1);

    // The old hash is no longer accepted; the fresh one is.
    await expect(
      approveChangeRequest(sponsor, id, r2.id, { impactHash: second.impactHash })
    ).rejects.toBeInstanceOf(ChangeError);
    const out = await approveChangeRequest(sponsor, id, r2.id, { impactHash: fresh.impactHash });
    expect(out.version).toBe(3);
    const names = (await loadPlan(pm, id)).activities.map((a) => a.name);
    expect(names).toContain("Extra rehearsal");
    expect(names).toContain("Second extra");
  });

  it("a request flagged Needs refresh cannot be approved even when its numbers still match", async () => {
    const id = await baselined("Flagged");
    const ws = await workstream(id);
    const r = await raise(pm, id, [addOp(ws)]);
    const v = await viewOf(sponsor, id, 1);
    await prisma.changeRequest.update({ where: { id: r.id }, data: { needsRefresh: true } });
    await expect(
      approveChangeRequest(sponsor, id, r.id, { impactHash: v.impactHash })
    ).rejects.toBeInstanceOf(ChangeNeedsRefreshError);
    expect((await request(id, 1)).status).toBe("PENDING");
    await refreshChangeRequest(pm, id, r.id);
    await approveChangeRequest(sponsor, id, r.id, {
      impactHash: (await viewOf(sponsor, id, 1)).impactHash,
    });
    expect((await request(id, 1)).status).toBe("APPROVED");
  });

  it("a request that can no longer apply stays marked, and says to raise a new one", async () => {
    const id = await baselined("Conflicting");
    const ws = await workstream(id);
    const view = await loadChangeControl(pm, id);
    const victim = victimOf(view);
    const rm: ChangeOp = { op: "REMOVE_ACTIVITY", activityId: victim.id };
    const r1 = await raise(pm, id, [rm], "Remove it");
    const r2 = await raise(pm, id, [rm, addOp(ws)], "Remove it and add");
    await approveChangeRequest(sponsor, id, r1.id, {
      impactHash: (await viewOf(sponsor, id, 1)).impactHash,
    });
    await expect(refreshChangeRequest(pm, id, r2.id)).rejects.toThrow(
      /withdraw it and raise a new one/
    );
    const v = await viewOf(sponsor, id, 2);
    expect(v.needsRefresh).toBe(true);
    await expect(
      approveChangeRequest(sponsor, id, r2.id, { impactHash: v.impactHash })
    ).rejects.toBeInstanceOf(ChangeNeedsRefreshError);
    await withdrawChangeRequest(pm, id, r2.id);
  });

  it("a request whose numbers moved for another reason (a new day) is marked the same way", async () => {
    const id = await baselined("Moved");
    const ws = await workstream(id);
    const r = await raise(pm, id, [addOp(ws)]);
    const v = await viewOf(sponsor, id, 1);
    fixToday("2027-04-25");
    const err = await approveChangeRequest(sponsor, id, r.id, { impactHash: v.impactHash }).catch(
      (e) => e
    );
    expect(err).toBeInstanceOf(ChangeNeedsRefreshError);
    expect((await request(id, 1)).needsRefresh).toBe(true);
    await refreshChangeRequest(pm, id, r.id);
    const fresh = await viewOf(sponsor, id, 1);
    expect(fresh.needsRefresh).toBe(false);
    await approveChangeRequest(sponsor, id, r.id, { impactHash: fresh.impactHash });
    expect((await request(id, 1)).status).toBe("APPROVED");
  });
});

// -------------------------------------------------------------------------------------------
describe("the baseline readiness check on approval", () => {
  it("a gate with no approver is filled from the suggestion, or blocks approval and is listed", async () => {
    const id = await baselined("Gate approver");
    const ws = await workstream(id);
    const sts = (await loadChangeControl(pm, id)).form.stakeholders;
    const gate = addOp(ws, { id: "new-g", name: "Pilot approval", isGate: true, ownerRole: "" });

    // With a Project Sponsor in the register, the suggestion fills the approver.
    const ok = await previewChange(pm, id, [gate]);
    expect(
      ok.impact.repairs.some((x) => x.includes("Pilot approval") && x.includes("approver"))
    ).toBe(true);
    expect(ok.impact.blockers).toEqual([]);

    // Without a stakeholder named like the sponsor nothing can be suggested: approval is blocked and says which gate.
    const sponsorRow = sts.find((x) => x.name === "Project Sponsor")!;
    await prisma.stakeholder.update({
      where: { id: sponsorRow.id },
      data: { name: "Executive Champion" },
    });
    const r = await raise(pm, id, [gate]);
    const v = await viewOf(admin, id, 1);
    expect(
      v.impact.blockers.some(
        (x) => x.kind === "GATE_APPROVER" && x.message.includes("Pilot approval")
      )
    ).toBe(true);
    const err = await approveChangeRequest(admin, id, r.id, { impactHash: v.impactHash }).catch(
      (e) => e
    );
    expect(err).toBeInstanceOf(BaselineBlockedError);
    expect(
      (err as BaselineBlockedError).readiness.blockers.some((x) => x.kind === "GATE_APPROVER")
    ).toBe(true);
    expect(await prisma.baseline.count({ where: { projectId: id } })).toBe(1);
    await withdrawChangeRequest(pm, id, r.id);

    // Naming the approver in the request fixes it.
    const venue = sts.find((x) => x.name === "Venue Manager")!;
    const r2 = await raise(pm, id, [{ ...gate, approverStakeholderId: venue.id } as ChangeOp]);
    const v2 = await viewOf(admin, id, 2);
    expect(v2.impact.blockers).toEqual([]);
    const out = await approveChangeRequest(admin, id, r2.id, { impactHash: v2.impactHash });
    expect(out.version).toBe(2);
    const approver = (
      await prisma.activity.findFirstOrThrow({ where: { projectId: id, name: "Pilot approval" } })
    ).approverStakeholderId;
    expect(approver).toBe(venue.id);
  });

  it("RACI problems the defaults cannot fix block approval and are listed", async () => {
    const id = await baselined("Raci blocked");
    const ws = await workstream(id);
    // Leave a single stakeholder: nobody can be both Responsible and Accountable.
    const sts = await prisma.stakeholder.findMany({ where: { projectId: id } });
    const keep = sts.find((s) => s.name === "Project Manager")!;
    await prisma.stakeholder.deleteMany({ where: { projectId: id, id: { not: keep.id } } });
    const r = await raise(pm, id, [addOp(ws)]);
    const v = await viewOf(admin, id, 1);
    expect(
      v.impact.blockers.some((b) => b.kind === "RACI" && b.message.includes("Extra rehearsal"))
    ).toBe(true);
    const err = await approveChangeRequest(admin, id, r.id, { impactHash: v.impactHash }).catch(
      (e) => e
    );
    expect(err).toBeInstanceOf(BaselineBlockedError);
    expect((err as BaselineBlockedError).readiness.blockers.length).toBeGreaterThan(0);
    expect(await prisma.baseline.count({ where: { projectId: id } })).toBe(1);
    expect((await request(id, 1)).status).toBe("PENDING");
    expect((await loadPlan(pm, id)).activities.some((a) => a.name === "Extra rehearsal")).toBe(
      false
    );
  });

  it("a missed finish date needs a written acknowledgement, saved in the new baseline and audited", async () => {
    const id = await baselined("Late already", TIGHT, "The sponsor accepts a late finish.");
    const ws = await workstream(id);
    const r = await raise(pm, id, [addOp(ws, { duration: 5 })]);
    const v = await viewOf(sponsor, id, 1);
    expect(v.impact.missedFinish).toMatch(/after the requested finish/);
    for (const reason of [undefined, "", "late"])
      await expect(
        approveChangeRequest(sponsor, id, r.id, {
          impactHash: v.impactHash,
          acknowledgementReason: reason,
        })
      ).rejects.toBeInstanceOf(BaselineBlockedError);
    expect((await request(id, 1)).status).toBe("PENDING");
    const why = "More rehearsal time is worth a later finish.";
    await approveChangeRequest(sponsor, id, r.id, {
      impactHash: v.impactHash,
      acknowledgementReason: why,
    });
    expect((await request(id, 1)).acknowledgementReason).toBe(why);
    expect((await loadBaselineVersion(pm, id, 2)).snapshot.acknowledgement).toMatchObject({
      kind: "MISSED_FINISH",
      reason: why,
    });
  });
});

describe("the approval is all or nothing", () => {
  it("approving the same request twice at once creates one baseline version", async () => {
    const id = await baselined("Double click");
    const ws = await workstream(id);
    const r = await raise(pm, id, [addOp(ws)]);
    const h = (await viewOf(sponsor, id, 1)).impactHash;
    const res = await Promise.allSettled([
      approveChangeRequest(sponsor, id, r.id, { impactHash: h }),
      approveChangeRequest(admin, id, r.id, { impactHash: h }),
    ]);
    expect(res.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await prisma.baseline.count({ where: { projectId: id } })).toBe(2);
    expect(
      (await loadPlan(pm, id)).activities.filter((a) => a.name === "Extra rehearsal")
    ).toHaveLength(1);
    expect((await request(id, 1)).status).toBe("APPROVED");
  });

  it("two approvals racing for the same baseline version: one wins, the other leaves nothing behind", async () => {
    const id = await baselined("Atomic");
    const ws = await workstream(id);
    const r1 = await raise(pm, id, [addOp(ws, { id: "new-a", name: "Racer one" })], "Racer one");
    const r2 = await raise(pm, id, [addOp(ws, { id: "new-b", name: "Racer two" })], "Racer two");
    const h1 = (await viewOf(sponsor, id, 1)).impactHash;
    const h2 = (await viewOf(sponsor, id, 2)).impactHash;
    const res = await Promise.allSettled([
      approveChangeRequest(sponsor, id, r1.id, { impactHash: h1 }),
      approveChangeRequest(sponsor, id, r2.id, { impactHash: h2 }),
    ]);
    expect(res.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const names = (await loadPlan(pm, id)).activities.map((a) => a.name);
    expect(names.filter((n) => n === "Racer one" || n === "Racer two")).toHaveLength(1);
    expect(await prisma.baseline.count({ where: { projectId: id } })).toBe(2);
    const statuses = [(await request(id, 1)).status, (await request(id, 2)).status].sort();
    expect(statuses).toEqual(["APPROVED", "PENDING"]);
    // What the loser wanted is not half applied: its activity does not exist and the RACI has no orphan.
    expect((await loadRaci(pm, id)).violations).toEqual([]);
    expect(
      await prisma.raciAssignment.count({
        where: { projectId: id, activity: { name: { in: ["Racer one", "Racer two"] } } },
      })
    ).toBeGreaterThan(0);
  });
});

// -------------------------------------------------------------------------------------------
describe("stakeholders, RACI and gate approvers in a request", () => {
  const addSt = (id: string, name: string, over: Record<string, unknown> = {}): ChangeOp =>
    ({ op: "ADD_STAKEHOLDER", id, name, power: 5, interest: 5, ...over }) as ChangeOp;
  const stakeholderOf = (id: string, name: string) =>
    prisma.stakeholder.findFirstOrThrow({ where: { projectId: id, name } });

  it("adds a stakeholder and a RACI role, with the register, matrix and baseline all updated and audited", async () => {
    const id = await baselined("Add stakeholder");
    const view = await loadChangeControl(pm, id);
    const task = victimOf(view);
    const r = await raise(
      pm,
      id,
      [
        addSt("new-legal", "Legal Counsel", { power: 4, interest: 2, linkedUserId: member.userId }),
        { op: "SET_RACI", activityId: task.id, stakeholderId: "new-legal", role: "CONSULTED" },
      ],
      "Bring in legal"
    );
    const v = await viewOf(sponsor, id, 1);
    expect(v.impact.governance).toMatchObject({
      stakeholdersAdded: 1,
      stakeholdersRemoved: 0,
      raciChanges: 1,
    });
    expect(v.impact.summary.join(" ")).toMatch(/Add stakeholder "Legal Counsel"/);
    await approveChangeRequest(sponsor, id, r.id, { impactHash: v.impactHash });

    const legal = await stakeholderOf(id, "Legal Counsel");
    // The quadrant is derived with the organization's threshold, never taken from the request.
    expect(legal).toMatchObject({
      power: 4,
      interest: 2,
      linkedUserId: member.userId,
      quadrant: "KEEP_SATISFIED",
    });
    const raci = await loadRaciMatrix(pm, id);
    expect(
      raci.cells.find((c) => c.activityId === task.id && c.stakeholderId === legal.id)?.role
    ).toBe("CONSULTED");
    expect(raci.violations).toEqual([]);
    const v2 = await loadBaselineVersion(pm, id, 2);
    expect(v2.reason).toBe("Change request #1: Bring in legal");
    expect(v2.snapshot.stakeholders.some((x) => x.name === "Legal Counsel")).toBe(true);
    expect(v2.snapshot.raci.some((c) => c.stakeholderId === legal.id)).toBe(true);
    // The first baseline is as it was.
    expect(
      (await loadBaselineVersion(pm, id, 1)).snapshot.stakeholders.some(
        (x) => x.name === "Legal Counsel"
      )
    ).toBe(false);
    const audits = await prisma.auditLog.findMany({
      where: {
        organizationId: pm.organizationId,
        entityType: { in: ["StakeholderRegister", "RaciMatrix"] },
      },
      orderBy: { createdAt: "desc" },
      take: 10,
    });
    const register = audits.find(
      (a) =>
        a.entityType === "StakeholderRegister" &&
        a.entityId === id &&
        JSON.stringify(a.after).includes("change request #1")
    );
    expect(JSON.stringify(register?.after)).toContain("Legal Counsel");
    expect(
      audits.some(
        (a) =>
          a.entityType === "RaciMatrix" &&
          a.entityId === id &&
          JSON.stringify(a.after).includes("change request #1")
      )
    ).toBe(true);
  });

  it("edits a stakeholder; the quadrant is recomputed", async () => {
    const id = await baselined("Edit stakeholder");
    const venue = await stakeholderOf(id, "Venue Manager");
    const r = await raise(pm, id, [
      {
        op: "UPDATE_STAKEHOLDER",
        stakeholderId: venue.id,
        changes: { power: 5, interest: 5, roleTitle: "Venue lead" },
      },
    ]);
    const v = await viewOf(admin, id, 1);
    expect(v.impact.governance.stakeholdersEdited).toBe(1);
    await approveChangeRequest(admin, id, r.id, { impactHash: v.impactHash });
    expect(await stakeholderOf(id, "Venue Manager")).toMatchObject({
      power: 5,
      interest: 5,
      roleTitle: "Venue lead",
      quadrant: "MANAGE_CLOSELY",
    });
  });

  it("removing a gate approver or the only Accountable person is blocked until it is reassigned in the same request", async () => {
    const id = await baselined("Remove blocked");
    const view = await loadChangeControl(pm, id);
    const finance = await prisma.stakeholder.create({
      data: { projectId: id, name: "Finance Lead", roleTitle: "Finance", power: 3, interest: 3 },
    });
    const sponsorRow = await stakeholderOf(id, "Project Sponsor");
    const gate = view.form.activities.find((a) => a.kind === "gate")!;
    const task = victimOf(view);
    // Finance Lead approves one gate and is the only Accountable person on one task.
    await prisma.activity.update({
      where: { id: gate.id },
      data: { approverStakeholderId: finance.id },
    });
    await prisma.raciAssignment.deleteMany({ where: { activityId: task.id, role: "ACCOUNTABLE" } });
    await prisma.raciAssignment.deleteMany({
      where: { activityId: task.id, stakeholderId: finance.id },
    });
    await prisma.raciAssignment.create({
      data: { projectId: id, activityId: task.id, stakeholderId: finance.id, role: "ACCOUNTABLE" },
    });
    const rm: ChangeOp = { op: "REMOVE_STAKEHOLDER", stakeholderId: finance.id };
    const newApprover: ChangeOp = {
      op: "SET_GATE_APPROVER",
      activityId: gate.id,
      stakeholderId: sponsorRow.id,
    };
    const pmRow = await stakeholderOf(id, "Project Manager");
    const newAccountable: ChangeOp = {
      op: "SET_RACI",
      activityId: task.id,
      stakeholderId: pmRow.id,
      role: "ACCOUNTABLE",
    };

    const both = await raise(pm, id, [rm], "Drop finance").catch((e) => e);
    expect(both).toBeInstanceOf(ChangeError);
    expect((both as Error).message).toMatch(/approves the gate/);
    expect((both as Error).message).toMatch(/no Accountable person/);
    await expect(raise(pm, id, [rm, newApprover])).rejects.toThrow(/no Accountable person/);
    await expect(raise(pm, id, [rm, newAccountable])).rejects.toThrow(/approves the gate/);
    expect(await prisma.changeRequest.count({ where: { projectId: id } })).toBe(0);

    // Reassigned in the same request, in any order: allowed, and approved.
    const r = await raise(pm, id, [newAccountable, rm, newApprover], "Drop finance");
    const v = await viewOf(admin, id, 1);
    expect(v.impact.governance).toMatchObject({ stakeholdersRemoved: 1 });
    expect(v.impact.blockers).toEqual([]);
    await approveChangeRequest(admin, id, r.id, { impactHash: v.impactHash });
    expect(await prisma.stakeholder.count({ where: { projectId: id, name: "Finance Lead" } })).toBe(
      0
    );
    expect(
      (await prisma.activity.findUniqueOrThrow({ where: { id: gate.id } })).approverStakeholderId
    ).toBe(sponsorRow.id);
    const raci = await loadRaciMatrix(pm, id);
    expect(
      raci.cells
        .filter((c) => c.activityId === task.id && c.role === "ACCOUNTABLE")
        .map((c) => c.stakeholderId)
    ).toEqual([pmRow.id]);
    expect(raci.violations).toEqual([]);
  });

  it("shows how many communication-plan rows lose their stakeholder", async () => {
    const id = await baselined("Comm rows");
    const venue = await prisma.stakeholder.create({
      data: { projectId: id, name: "Finance Lead", roleTitle: "Finance", power: 3, interest: 3 },
    });
    await prisma.commPlanItem.create({
      data: {
        projectId: id,
        stakeholderId: venue.id,
        audienceLabel: "Venue",
        informationNeeded: "Setup status",
        format: "Email",
        frequency: "Weekly",
        channel: "Email",
        ownerRole: "Project Manager",
      },
    });
    const { impact } = await previewChange(pm, id, [
      { op: "REMOVE_STAKEHOLDER", stakeholderId: venue.id },
    ]);
    expect(impact.governance.commRowsUnlinked).toBe(1);
  });

  it("refuses ids from another project, a user from another organization, and anyone who cannot raise", async () => {
    const id = await baselined("Governance refusals");
    const other = await baselined("Governance other project");
    const foreign = await stakeholderOf(other, "Venue Manager");
    const view = await loadChangeControl(pm, id);
    const task = victimOf(view);
    for (const op of [
      { op: "UPDATE_STAKEHOLDER", stakeholderId: foreign.id, changes: { power: 1 } },
      { op: "REMOVE_STAKEHOLDER", stakeholderId: foreign.id },
      { op: "SET_RACI", activityId: task.id, stakeholderId: foreign.id, role: "INFORMED" },
      {
        op: "SET_GATE_APPROVER",
        activityId: view.form.activities.find((a) => a.kind === "gate")!.id,
        stakeholderId: foreign.id,
      },
    ] as ChangeOp[])
      await expect(previewChange(pm, id, [op])).rejects.toBeInstanceOf(ChangeError);
    await expect(
      previewChange(pm, id, [addSt("new-x", "Outsider", { linkedUserId: B.userId })])
    ).rejects.toThrow(/linked to a user that does not exist/);
    for (const who of [member, viewer, stranger])
      await expect(raise(who, id, [addSt("new-x", "Nope")])).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("flags a request that changes who counts as the project sponsor", async () => {
    const id = await baselined("Sponsor identity");
    const ops = [addSt("new-sp", "Project Sponsor", { linkedUserId: pm.userId })];
    const { impact } = await previewChange(pm, id, ops);
    expect(impact.governance.sponsorChanged).toBe(true);
    expect(impact.summary.join(" ")).toMatch(/who can approve change requests/);
    // The person who raised it still cannot approve it, sponsor or not.
    const r = await raise(pm, id, ops);
    const v = await viewOf(pm, id, 1);
    await expect(
      approveChangeRequest(pm, id, r.id, { impactHash: v.impactHash })
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("the sponsor must be able to open the project", () => {
  it("warns the PM when the sponsor is linked to someone who is not on the project, and one click adds them as a Viewer", async () => {
    const id = await baselined("Sponsor outside", WIDE, undefined, {
      sponsorUser: stranger,
      sponsorOnProject: false,
    });
    const view = await loadChangeControl(pm, id);
    expect(view.sponsorWarning).toEqual({
      users: [{ id: stranger.userId, name: expect.any(String) }],
      canFix: true,
    });
    // They cannot see the project at all yet.
    await expect(loadChangeControl(stranger, id)).rejects.toBeInstanceOf(ForbiddenError);
    // Someone without the right to manage members sees the warning but cannot fix it.
    expect((await loadChangeControl(member, id)).sponsorWarning?.canFix).toBe(false);
    await expect(addSponsorAsViewer(member, id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(addSponsorAsViewer(viewer, id)).rejects.toBeInstanceOf(ForbiddenError);
    expect(
      await prisma.projectMember.count({ where: { projectId: id, userId: stranger.userId } })
    ).toBe(0);

    const out = await addSponsorAsViewer(pm, id);
    expect(out.added).toHaveLength(1);
    const row = await prisma.projectMember.findFirstOrThrow({
      where: { projectId: id, userId: stranger.userId },
    });
    expect(row.role).toBe("VIEWER");
    const audit = await prisma.auditLog.findFirst({
      where: { entityType: "ProjectMember", entityId: row.id, action: "CREATE" },
    });
    expect(audit).not.toBeNull();
    expect((await loadChangeControl(pm, id)).sponsorWarning).toBeNull();
    // Now the sponsor can open the Changes tab, and decide a request.
    const ws = await workstream(id);
    const r = await raise(pm, id, [addOp(ws)]);
    const sponsorView = await loadChangeControl(stranger, id);
    const req = sponsorView.requests[0];
    expect(req.can.approve).toBe(true);
    await approveChangeRequest(stranger, id, r.id, { impactHash: req.impactHash });
    await expect(addSponsorAsViewer(pm, id)).rejects.toThrow(/already open/);
  });

  it("does not warn when the sponsor is an Org Admin, the project owner or already a member", async () => {
    const adminSponsor = await baselined("Admin sponsor", WIDE, undefined, {
      sponsorUser: admin,
      sponsorOnProject: false,
    });
    expect((await loadChangeControl(pm, adminSponsor)).sponsorWarning).toBeNull();
    const ownerSponsor = await baselined("Owner sponsor", WIDE, undefined, {
      sponsorUser: pm,
      sponsorOnProject: false,
    });
    expect((await loadChangeControl(pm, ownerSponsor)).sponsorWarning).toBeNull();
    const member1 = await baselined("Member sponsor");
    expect((await loadChangeControl(pm, member1)).sponsorWarning).toBeNull();
  });

  it("does not look at other organizations: a foreign user id linked to the sponsor is not reported", async () => {
    const id = await baselined("Sponsor foreign");
    const sponsorRow = await prisma.stakeholder.findFirstOrThrow({
      where: { projectId: id, name: "Project Sponsor" },
    });
    await prisma.stakeholder.update({
      where: { id: sponsorRow.id },
      data: { linkedUserId: B.userId },
    });
    expect((await loadChangeControl(pm, id)).sponsorWarning).toBeNull();
    await expect(addSponsorAsViewer(pm, id)).rejects.toBeInstanceOf(ChangeError);
    expect(await prisma.projectMember.count({ where: { projectId: id, userId: B.userId } })).toBe(
      0
    );
  });
});
