import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { createOrgUser, signupOrganization, type Actor } from "@/server/accounts";
import { createProjectFromIntake, generatePlan, type IntakeInput } from "@/server/wizard";
import { saveStakeholders } from "@/server/stakeholders";
import { generateRaci } from "@/server/governance";
import { commitSchedule, computeScheduleView, loadTimeline, saveTimeline } from "@/server/schedule";
import { approveAndBaseline } from "@/server/baseline";
import { loadTracking } from "@/server/tracking";
import { loadExportModel } from "@/server/exports";
import { bufferText } from "@/lib/progress/buffer";
import { snapshotSchema } from "@/lib/baseline/snapshot";
import { resetRateLimits } from "@/lib/ai/rate-limit";
import { fixToday, resetClock } from "@/lib/clock";
import type { StakeholderRowInput } from "@/lib/stakeholders/model";

/**
 * Contingency before Go-Live Approval (decision 21), through the application's own services and a real database:
 * a NEW project with a fixed event date holds its whole contingency in front of Go-Live Approval; a project that already
 * existed keeps the rule it was planned and baselined with, and its baseline does not move.
 */
const tag = `cp${Date.now()}`;
const orgIds: string[] = [];
let pm: Actor;

const START = "2027-03-07"; // a Sunday
const EVENT = { eventStartDate: "2028-03-05", eventFinishDate: "2028-03-06" };
const GO_LIVE = "Go-Live Approval";

const intake = (name: string): IntakeInput => ({
  name,
  description: "Two-day company conference for 300 employees with venue, agenda and registration.",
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
const timeline = {
  startDate: START,
  calendarId: null,
  bufferPct: 10,
  basis: "MOST_LIKELY",
  ...EVENT,
};

/** A planned project. `existing` is what the migration leaves on every project that was there before the rule. */
async function planned(name: string, existing: boolean) {
  resetRateLimits();
  const id = (await createProjectFromIntake(pm, intake(name))).id;
  if (existing)
    await prisma.project.update({ where: { id }, data: { contingencyBeforeGoLive: false } });
  await generatePlan(pm, id);
  await saveStakeholders(pm, id, [sh("new-1", "Project Sponsor"), sh("new-2", "Venue Manager")]);
  await saveTimeline(pm, id, timeline);
  return id;
}
async function baselined(name: string, existing: boolean) {
  const id = await planned(name, existing);
  await generateRaci(pm, id);
  await commitSchedule(pm, id);
  await approveAndBaseline(pm, id);
  return id;
}
const withBuffer = async (id: string) =>
  (await computeScheduleView(pm, id)).gates
    .filter((g) => g.bufferBefore > 0)
    .map((g) => ({ name: g.name, days: g.bufferBefore }));
const snapshotOf = async (id: string) =>
  snapshotSchema.parse(
    (
      await prisma.baseline.findFirstOrThrow({
        where: { projectId: id },
        orderBy: { version: "desc" },
      })
    ).snapshot
  );
const dates = (t: Awaited<ReturnType<typeof loadTracking>>) =>
  t.rows.map((r) => [r.code, r.forecastStart, r.forecastFinish, r.baselineStart, r.baselineFinish]);

beforeAll(async () => {
  fixToday(START);
  const { organization, user } = await signupOrganization({
    name: "cpa",
    email: `cpa-${tag}@example.test`,
    password: "password123",
    organizationName: `cp ${tag}`,
  });
  orgIds.push(organization.id);
  const admin: Actor = { userId: user.id, organizationId: organization.id, role: "ORG_ADMIN" };
  const made = await createOrgUser(admin, {
    name: "cppm",
    email: `cppm-${tag}@example.test`,
    password: "password123",
    role: "PROJECT_MANAGER",
  });
  pm = { userId: made.user.id, organizationId: organization.id, role: "PROJECT_MANAGER" };
});

afterAll(async () => {
  resetClock();
  for (const id of orgIds) {
    await prisma.project.deleteMany({ where: { organizationId: id } });
    await prisma.organization.delete({ where: { id } }).catch(() => {});
  }
  await prisma.$disconnect();
});

describe("a new project with a fixed event date", () => {
  it("is planned with the rule, and the whole contingency is in front of Go-Live Approval", async () => {
    const id = await planned("New rule", false);
    expect(
      (await prisma.project.findUniqueOrThrow({ where: { id } })).contingencyBeforeGoLive
    ).toBe(true);
    const view = await computeScheduleView(pm, id);
    const f = view.feasibility!;
    expect(f.contingencyDays).toBeGreaterThan(0);
    expect(await withBuffer(id)).toEqual([{ name: GO_LIVE, days: f.contingencyDays }]);
    // the step that asks for the buffer says where it goes
    expect((await loadTimeline(pm, id)).contingencyBeforeGoLive).toBe(true);
  });

  it("the same plan under the old rule has the same preparation figures and later early gates", async () => {
    const now = await computeScheduleView(pm, await planned("Compare new", false));
    const old = await computeScheduleView(pm, await planned("Compare old", true));
    expect(now.feasibility!.preparation).toEqual(old.feasibility!.preparation);
    expect(now.feasibility!.spareDays).toBe(old.feasibility!.spareDays);
    expect(now.feasibility!.fits).toBe(old.feasibility!.fits);
    expect(now.feasibility!.contingencyDays).toBe(old.feasibility!.contingencyDays);
    const early = (v: typeof now) => v.gates.filter((g) => g.name !== GO_LIVE).slice(0, 2);
    const oldEarly = early(old);
    expect(oldEarly.some((g) => g.bufferBefore > 0)).toBe(true);
    early(now).forEach((g, i) => {
      expect(g.bufferBefore).toBe(0);
      expect(g.date <= oldEarly[i].date, `${g.name}: ${g.date} vs ${oldEarly[i].date}`).toBe(true);
    });
    // the event, and so the finish, is where it was
    expect(now.feasibility!.projectedFinish).toBe(old.feasibility!.projectedFinish);
  });

  it("its baseline freezes the reserve there, and the buffer line of every export says so", async () => {
    const id = await baselined("New rule baselined", false);
    const snap = await snapshotOf(id);
    const goLive = snap.activities.find((a) => a.name === GO_LIVE)!;
    const days = snap.buffer.bufferBefore[goLive.id];
    expect(snap.buffer.bufferBefore).toEqual({ [goLive.id]: days });
    expect(days).toBeGreaterThan(0);
    const t = await loadTracking(pm, id);
    expect(t.metrics.buffer?.heldBefore).toBe(GO_LIVE);
    expect(t.metrics.buffer?.totalDays).toBe(days);
    const sentence = `${days} working days of contingency (10% of the preparation path), all of it before ${GO_LIVE}.`;
    expect(bufferText(t.metrics.buffer ?? null)).toBe(sentence);
    expect((await loadExportModel(pm, id, "en")).meta.buffer).toEqual(t.metrics.buffer);
    // nothing to re-plan: the forecast is the baseline
    expect(t.rows.every((r) => r.forecastFinish === r.baselineFinish)).toBe(true);
  });
});

describe("a project that existed before the rule", () => {
  it("keeps the old rule while it is planned: the contingency is shared out over the approval gates", async () => {
    const id = await planned("Old rule", true);
    const gates = await withBuffer(id);
    // more than one gate carries some of it (in this plan Plan Approval and Go-Live Approval), not one gate all of it
    expect(gates.length).toBeGreaterThan(1);
    expect(gates.map((g) => g.name)).toContain("Plan Approval");
    expect((await loadTimeline(pm, id)).contingencyBeforeGoLive).toBe(false);
  });

  it("its baseline does not change: not when it is read again, and not if the setting is switched on later", async () => {
    const id = await baselined("Old rule baselined", true);
    const snap = await snapshotOf(id);
    const goLive = snap.activities.find((a) => a.name === GO_LIVE)!;
    expect(Object.keys(snap.buffer.bufferBefore).length).toBeGreaterThan(1);
    expect(Object.keys(snap.buffer.bufferBefore)).not.toEqual([goLive.id]);
    const before = await loadTracking(pm, id);
    expect(before.metrics.buffer?.heldBefore ?? null).toBeNull();
    expect(bufferText(before.metrics.buffer ?? null)).toMatch(/before approval gates \(/);
    expect(before.rows.every((r) => r.forecastFinish === r.baselineFinish)).toBe(true);

    await prisma.project.update({ where: { id }, data: { contingencyBeforeGoLive: true } });
    const after = await loadTracking(pm, id);
    expect(dates(after)).toEqual(dates(before));
    expect(after.metrics.buffer).toEqual(before.metrics.buffer);
    expect(after.metrics.forecastFinish).toBe(before.metrics.forecastFinish);
    expect(await snapshotOf(id)).toEqual(snap);
  });
});

describe("the migration", () => {
  it("leaves the old rule on every project that exists and gives new projects the new one", () => {
    const dir = fs
      .readdirSync("prisma/migrations")
      .find((d) => d.endsWith("_contingency_before_go_live"))!;
    const sql = fs.readFileSync(path.join("prisma/migrations", dir, "migration.sql"), "utf8");
    const add = sql.indexOf('ADD COLUMN "contingencyBeforeGoLive" BOOLEAN NOT NULL DEFAULT false');
    const flip = sql.indexOf('ALTER COLUMN "contingencyBeforeGoLive" SET DEFAULT true');
    expect(add).toBeGreaterThan(-1);
    expect(flip).toBeGreaterThan(add);
    expect(fs.readFileSync("prisma/schema.prisma", "utf8")).toMatch(
      /contingencyBeforeGoLive\s+Boolean\s+@default\(true\)/
    );
  });
});
