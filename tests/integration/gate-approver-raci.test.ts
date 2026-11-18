import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { createOrgUser, signupOrganization, type Actor } from "@/server/accounts";
import { createProjectFromIntake, generatePlan, loadPlan, type IntakeInput } from "@/server/wizard";
import { addMissingOwnerRoles, loadStakeholders, saveStakeholders } from "@/server/stakeholders";
import { generateRaci, loadRaci, repairRaciAfterEventChange, saveRaci } from "@/server/governance";
import { commitSchedule, saveTimeline, setGateApprover } from "@/server/schedule";
import { BaselineBlockedError, approveAndBaseline, loadBaselineReadiness } from "@/server/baseline";
import { resetRateLimits } from "@/lib/ai/rate-limit";
import { fixToday, resetClock } from "@/lib/clock";
import { isAccountableRole, isResponsibleRole, type RaciCell } from "@/lib/raci/model";
import { reduceTransitive } from "@/lib/plan/reduce";
import type { StakeholderRowInput } from "@/lib/stakeholders/model";

/**
 * Two rules from the review of the sample project, through the services:
 *  - a gate's approver is its Accountable person in the RACI, whichever of the two is chosen first;
 *  - a day added to the event by the timeline is one more of the days the plan has (owner, RACI, number), and adding it
 *    brings no redundant link back.
 */
const tag = `ga${Date.now()}`;
const orgIds: string[] = [];
let pm: Actor;
let originalProvider: string | undefined;

const intake = (name: string): IntakeInput => ({
  name,
  description: "A partner conference with venue, agenda, registration and catering.",
  type: "EVENT_CONFERENCE",
  currency: "USD",
  scale: "MEDIUM",
  pmPosition: "Project Manager",
});
const sh = (id: string, name: string): StakeholderRowInput => ({
  id,
  name,
  roleTitle: "Role",
  isExternal: false,
  power: 5,
  interest: 5,
  attitude: "SUPPORTER",
  concerns: "",
  engagementStrategy: "",
  linkedUserId: null,
  contactEmail: null,
});
const timeline = (eventStartDate: string, eventFinishDate: string) => ({
  startDate: "2027-03-07",
  eventStartDate,
  eventFinishDate,
  calendarId: null,
  bufferPct: 10,
  basis: "MOST_LIKELY",
});

async function project(name: string) {
  resetRateLimits();
  const id = (await createProjectFromIntake(pm, intake(`${name} ${tag}`))).id;
  await generatePlan(pm, id);
  await saveStakeholders(pm, id, [sh("new-1", "Project Sponsor"), sh("new-2", "Venue Manager")]);
  await addMissingOwnerRoles(pm, id); // adds the Steering Committee (it approves the plan) among others
  return id;
}
const accountable = (cells: RaciCell[], activityId: string) =>
  cells
    .filter((c) => c.activityId === activityId && isAccountableRole(c.role))
    .map((c) => c.stakeholderId);

beforeAll(async () => {
  originalProvider = process.env.AI_DEFAULT_PROVIDER;
  process.env.AI_DEFAULT_PROVIDER = "none"; // the built-in plan and the default RACI
  fixToday("2027-03-07");
  const { organization, user } = await signupOrganization({
    name: "gaa",
    email: `gaa-${tag}@example.test`,
    password: "password123",
    organizationName: `gaa ${tag}`,
  });
  orgIds.push(organization.id);
  const admin: Actor = { userId: user.id, organizationId: organization.id, role: "ORG_ADMIN" };
  const made = await createOrgUser(admin, {
    name: "gapm",
    email: `gapm-${tag}@example.test`,
    password: "password123",
    role: "PROJECT_MANAGER",
  });
  pm = { userId: made.user.id, organizationId: organization.id, role: "PROJECT_MANAGER" };
}, 120_000);

afterAll(async () => {
  resetClock();
  if (originalProvider === undefined) delete process.env.AI_DEFAULT_PROVIDER;
  else process.env.AI_DEFAULT_PROVIDER = originalProvider;
  for (const id of orgIds) {
    await prisma.project.deleteMany({ where: { organizationId: id } });
    await prisma.organization.delete({ where: { id } }).catch(() => {});
  }
  await prisma.$disconnect();
});

describe("a gate's approver is its Accountable person", () => {
  let id = "";
  let planApproval = "";
  let steering = "";
  let sponsor = "";
  let venue = "";

  beforeAll(async () => {
    id = await project("Approver");
    await saveTimeline(pm, id, timeline("2027-09-09", "2027-09-10"));
    const raci0 = await generateRaci(pm, id); // BEFORE any approver is chosen
    expect(raci0.added).toBeGreaterThan(10);
    const r = await loadRaci(pm, id);
    planApproval = r.activities.find((a) => a.name === "Plan Approval")!.id;
    steering = r.stakeholders.find((s) => s.name === "Steering Committee")!.id;
    sponsor = r.stakeholders.find((s) => s.name === "Project Sponsor")!.id;
    venue = r.stakeholders.find((s) => s.name === "Venue Manager")!.id;
  }, 120_000);

  it("the Steering Committee that was added sits at power 5, interest 4 and oversees the project", async () => {
    const row = (await loadStakeholders(pm, id)).rows.find((s) => s.name === "Steering Committee")!;
    expect([row.power, row.interest]).toEqual([5, 4]);
    expect(row.roleTitle).toBe("Oversees the project and approves key decisions");
  });

  it("before an approver is chosen the Sponsor stands behind every gate, and nothing is flagged", async () => {
    const r = await loadRaci(pm, id);
    expect(r.activities.find((a) => a.id === planApproval)!.approverStakeholderId).toBeNull();
    expect(accountable(r.cells, planApproval)).toEqual([sponsor]);
    expect(r.violations).toEqual([]);
  });

  it("saving the schedule chooses the approvers AND brings the matrix in line with them", async () => {
    await commitSchedule(pm, id);
    const r = await loadRaci(pm, id);
    const gates = r.activities.filter((a) => a.isGate);
    expect(gates.length).toBeGreaterThanOrEqual(4);
    for (const g of gates) {
      expect(g.approverStakeholderId, g.name).toBeTruthy();
      expect(accountable(r.cells, g.id), g.name).toEqual([g.approverStakeholderId]);
      expect(
        r.cells.some((c) => c.activityId === g.id && isResponsibleRole(c.role)),
        g.name
      ).toBe(true);
    }
    // the plan is approved by the Steering Committee: it is Accountable there, and the Sponsor is now Consulted
    expect(r.activities.find((a) => a.id === planApproval)!.approverStakeholderId).toBe(steering);
    expect(accountable(r.cells, planApproval)).toEqual([steering]);
    expect(
      r.cells.find((c) => c.activityId === planApproval && c.stakeholderId === sponsor)?.role
    ).toBe("CONSULTED");
    expect(r.violations).toEqual([]);
    // the change is in the audit log, with its reason
    const log = await prisma.auditLog.findFirst({
      where: { entityType: "RaciMatrix", entityId: id },
      orderBy: { createdAt: "desc" },
    });
    expect(log?.after).toMatchObject({ via: "gate-approver" });
  });

  it("choosing another approver moves the Accountable role with it", async () => {
    await setGateApprover(pm, id, planApproval, venue);
    const r = await loadRaci(pm, id);
    expect(accountable(r.cells, planApproval)).toEqual([venue]);
    expect(
      r.cells.find((c) => c.activityId === planApproval && c.stakeholderId === steering)?.role
    ).toBe("CONSULTED");
    expect(r.violations).toEqual([]);
    await setGateApprover(pm, id, planApproval, steering);
    expect(accountable((await loadRaci(pm, id)).cells, planApproval)).toEqual([steering]);
  });

  it("a matrix edited to name someone else is flagged, blocks the baseline, and is put right by hand", async () => {
    const good = (await loadRaci(pm, id)).cells;
    // the Sponsor made Accountable for the plan approval again, the Steering Committee only consulted
    const edited = good.map((c) =>
      c.activityId !== planApproval
        ? c
        : c.stakeholderId === steering
          ? { ...c, role: "CONSULTED" as const }
          : c.stakeholderId === sponsor
            ? { ...c, role: "ACCOUNTABLE" as const }
            : c
    );
    const saved = await saveRaci(pm, id, edited);
    expect(saved.violations.map((v) => v.kind)).toEqual(["APPROVER_NOT_ACCOUNTABLE"]);
    expect(saved.violations[0].message).toMatch(
      /Plan Approval: the gate's approver must be its Accountable person/
    );
    const readiness = await loadBaselineReadiness(pm, id);
    expect(readiness.canApprove).toBe(false);
    const blocker = readiness.blockers.find((b) => b.kind === "RACI")!;
    expect(blocker.message).toMatch(/Plan Approval: the gate's approver must be its Accountable/);
    expect(blocker.activityIds).toEqual([planApproval]);
    await expect(approveAndBaseline(pm, id)).rejects.toBeInstanceOf(BaselineBlockedError);
    // put right: the baseline goes through
    expect((await saveRaci(pm, id, good)).violations).toEqual([]);
    expect((await loadBaselineReadiness(pm, id)).blockers.filter((b) => b.kind === "RACI")).toEqual(
      []
    );
    expect(await approveAndBaseline(pm, id)).toEqual({ version: 1 });
  });
});

describe("a day the timeline adds to the event", () => {
  let id = "";
  beforeAll(async () => {
    id = await project("Third day");
    await saveTimeline(pm, id, timeline("2027-09-09", "2027-09-10")); // two days: the plan's own
    await generateRaci(pm, id);
    // The PM has edited the first day's row: the Venue Manager is Consulted on Execute Day 1. A new day must take the
    // row as it IS, not the default it would get on its own.
    const r = await loadRaci(pm, id);
    const day1 = r.activities.find((a) => a.name === "Execute Day 1")!.id;
    const venue = r.stakeholders.find((x) => x.name === "Venue Manager")!.id;
    await saveRaci(pm, id, [
      ...r.cells.filter((c) => !(c.activityId === day1 && c.stakeholderId === venue)),
      { activityId: day1, stakeholderId: venue, role: "CONSULTED" },
    ]);
    await saveTimeline(pm, id, timeline("2027-09-09", "2027-09-11")); // three days: Execute Day 3 is new
    await repairRaciAfterEventChange(pm, id); // what the timeline step's action does next
  }, 120_000);

  it("has the owner of Execute Day 1 and the number after Execute Day 2", async () => {
    const days = await prisma.activity.findMany({
      where: { projectId: id, eventDay: { not: null } },
      orderBy: { eventDay: "asc" },
    });
    expect(days.map((d) => d.name)).toEqual(["Execute Day 1", "Execute Day 2", "Execute Day 3"]);
    expect(days[0].ownerRole).toBeTruthy();
    expect(days[0].ownerRole).not.toBe("Project Manager");
    expect(days[2].ownerRole).toBe(days[0].ownerRole);
    const [ws, n] = days[1].wbsCode.split(".").map(Number);
    expect(days[2].wbsCode).toBe(`${ws}.${n + 1}`);
    expect(days[2].workstreamId).toBe(days[0].workstreamId);
  });

  it("has the RACI of Execute Day 1, person for person", async () => {
    const r = await loadRaci(pm, id);
    const dayId = (n: number) => r.activities.find((a) => a.name === `Execute Day ${n}`)!.id;
    const of = (activityId: string) =>
      r.cells
        .filter((c) => c.activityId === activityId)
        .map((c) => `${c.stakeholderId}:${c.role}`)
        .sort();
    expect(of(dayId(1)).length).toBeGreaterThan(1);
    expect(of(dayId(3))).toEqual(of(dayId(1)));
    // the edit made on day 1 is on day 3, and day 2 (which was not edited) differs from both
    expect(of(dayId(3)).some((x) => x.endsWith(":CONSULTED"))).toBe(true);
    expect(of(dayId(2))).not.toEqual(of(dayId(1)));
    expect(r.violations).toEqual([]);
  });

  it("brought no redundant link back: Go-Live Approval and Plan Approval keep a short list", async () => {
    const plan = await loadPlan(pm, id);
    expect(reduceTransitive(plan).removed).toBe(0);
    const preds = (name: string) => plan.activities.find((a) => a.name === name)!.dependencies;
    const nameOf = (pid: string) => plan.activities.find((a) => a.id === pid)!.name;
    expect(preds("Lessons Learned").map((d) => nameOf(d.predecessorId))).not.toContain(
      "Go-Live Approval"
    );
    expect(preds("Go-Live Approval").length).toBeLessThan(10);
    expect(preds("Plan Approval").length).toBeLessThan(8);
  });
});
