import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { createOrgUser, signupOrganization, type Actor } from "@/server/accounts";
import { createProjectFromIntake, generatePlan, type IntakeInput } from "@/server/wizard";
import { saveStakeholders } from "@/server/stakeholders";
import { generateRaci } from "@/server/governance";
import {
  TimelineValidationError,
  commitSchedule,
  computeScheduleView,
  loadTimeline,
  saveTimeline,
} from "@/server/schedule";
import { approveAndBaseline, rebaseline } from "@/server/baseline";
import {
  approveChangeRequest,
  loadChangeControl,
  raiseChangeRequest,
} from "@/server/change-control";
import { loadTracking } from "@/server/tracking";
import { loadExportModel } from "@/server/exports";
import { bufferLeftText, bufferText } from "@/lib/progress/buffer";
import { buildTable } from "@/lib/exports/tables";
import { labeller } from "@/lib/exports/lang";
import { addWorkingDays, createCalendar } from "@/lib/scheduler";
import { ForbiddenError } from "@/lib/auth/permissions";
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
let admin: Actor;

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
  admin = { userId: user.id, organizationId: organization.id, role: "ORG_ADMIN" };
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
    // baselined: what was set aside and what is left (all of it: nothing has slipped), then where it was put
    expect(t.metrics.buffer?.leftDays).toBe(days);
    const sentence = `${days} working days of contingency set aside, ${days} left. Set aside as 10% of the preparation path, all of it before ${GO_LIVE}.`;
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

describe("choosing the rule on the timeline step", () => {
  const ruleOf = async (id: string) =>
    (await prisma.project.findUniqueOrThrow({ where: { id } })).contingencyBeforeGoLive;
  const lastAudit = async (id: string) =>
    prisma.auditLog.findFirstOrThrow({
      where: { entityType: "ProjectTimeline", entityId: id },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
  type RuleAudit = { contingencyBeforeGoLive?: boolean };

  it("a project that is still being planned can be switched either way, and the choice is audited", async () => {
    const id = await planned("Choose the rule", false);
    const first = await computeScheduleView(pm, id);
    expect(await withBuffer(id)).toEqual([
      { name: GO_LIVE, days: first.feasibility!.contingencyDays },
    ]);

    await saveTimeline(pm, id, { ...timeline, contingencyBeforeGoLive: false });
    expect(await ruleOf(id)).toBe(false);
    expect((await loadTimeline(pm, id)).contingencyBeforeGoLive).toBe(false);
    // shared out over the approval gates again
    const shared = await withBuffer(id);
    expect(shared.length).toBeGreaterThan(1);
    expect(shared.map((g) => g.name)).toContain("Plan Approval");
    // who, what, before and after
    const off = await lastAudit(id);
    expect(off.userId).toBe(pm.userId);
    expect(off.organizationId).toBe(pm.organizationId);
    expect(off.action).toBe("UPDATE");
    expect((off.before as RuleAudit).contingencyBeforeGoLive).toBe(true);
    expect((off.after as RuleAudit).contingencyBeforeGoLive).toBe(false);
    // the choice moves where the contingency is, never the figures
    const second = await computeScheduleView(pm, id);
    expect(second.feasibility!.preparation).toEqual(first.feasibility!.preparation);
    expect(second.feasibility!.contingencyDays).toBe(first.feasibility!.contingencyDays);
    expect(second.feasibility!.projectedFinish).toBe(first.feasibility!.projectedFinish);

    await saveTimeline(pm, id, { ...timeline, contingencyBeforeGoLive: true });
    expect(await ruleOf(id)).toBe(true);
    expect(await withBuffer(id)).toEqual([
      { name: GO_LIVE, days: first.feasibility!.contingencyDays },
    ]);
    const on = await lastAudit(id);
    expect((on.before as RuleAudit).contingencyBeforeGoLive).toBe(false);
    expect((on.after as RuleAudit).contingencyBeforeGoLive).toBe(true);
  });

  it("a save that does not mention the rule keeps the one the project has, and the audit row says which", async () => {
    const old = await planned("Keeps the old rule", true);
    await saveTimeline(pm, old, { ...timeline, bufferPct: 12 });
    expect(await ruleOf(old)).toBe(false);
    expect(((await lastAudit(old)).after as RuleAudit).contingencyBeforeGoLive).toBe(false);
    const fresh = await planned("Keeps the new rule", false);
    await saveTimeline(pm, fresh, { ...timeline, bufferPct: 12 });
    expect(await ruleOf(fresh)).toBe(true);
    expect(((await lastAudit(fresh)).after as RuleAudit).contingencyBeforeGoLive).toBe(true);
  });

  it("only yes or no is accepted", async () => {
    const id = await planned("Odd value", false);
    for (const bad of ["false", 0, null, "before the early gates"])
      await expect(
        saveTimeline(pm, id, { ...timeline, contingencyBeforeGoLive: bad })
      ).rejects.toBeInstanceOf(TimelineValidationError);
    expect(await ruleOf(id)).toBe(true);
  });

  it("after the first baseline the rule cannot be changed, and nothing moves", async () => {
    const id = await baselined("Rule is frozen", false);
    const before = await loadTracking(pm, id);
    const audits = await prisma.auditLog.count({
      where: { entityType: "ProjectTimeline", entityId: id },
    });
    await expect(
      saveTimeline(pm, id, { ...timeline, contingencyBeforeGoLive: false })
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(await ruleOf(id)).toBe(true);
    expect((await loadTimeline(pm, id)).canEdit).toBe(false);
    const after = await loadTracking(pm, id);
    expect(dates(after)).toEqual(dates(before));
    expect(after.metrics.buffer).toEqual(before.metrics.buffer);
    // a refused change leaves no audit row
    expect(
      await prisma.auditLog.count({ where: { entityType: "ProjectTimeline", entityId: id } })
    ).toBe(audits);
  });

  it("someone who cannot edit the project, or is in another organization, cannot change it", async () => {
    const id = await planned("Not theirs", false);
    const made = await createOrgUser(admin, {
      name: "cpviewer",
      email: `cpviewer-${tag}@example.test`,
      password: "password123",
      role: "VIEWER",
    });
    const viewer: Actor = {
      userId: made.user.id,
      organizationId: pm.organizationId,
      role: "VIEWER",
    };
    const other = await signupOrganization({
      name: "cpb",
      email: `cpb-${tag}@example.test`,
      password: "password123",
      organizationName: `cp other ${tag}`,
    });
    orgIds.push(other.organization.id);
    const outsider: Actor = {
      userId: other.user.id,
      organizationId: other.organization.id,
      role: "ORG_ADMIN",
    };
    for (const who of [viewer, outsider])
      await expect(
        saveTimeline(who, id, { ...timeline, contingencyBeforeGoLive: false })
      ).rejects.toBeInstanceOf(ForbiddenError);
    expect(await ruleOf(id)).toBe(true);
  });
});

describe("after a baseline: what is left of the contingency", () => {
  /** Moves "today" forward until the preparation has `short` working days of contingency fewer than it was given. */
  async function shortBy(id: string, short: number) {
    const t = await loadTracking(pm, id);
    const p = t.metrics.preparation!;
    const total = t.metrics.buffer!.totalDays;
    const spare = p.availableDays - p.neededDays;
    // Work that has not started cannot start before today: every working day that passes takes one day of room away.
    const calendar = createCalendar({ weekendDays: t.weekendDays, holidays: t.holidayDates });
    fixToday(addWorkingDays(calendar, START, spare - total + short));
    return { total, onPlan: t };
  }

  it("nothing has slipped: all of it is left, and the dashboard's line and every export's line say so", async () => {
    const id = await baselined("All left", false);
    const t = await loadTracking(pm, id);
    const b = t.metrics.buffer!;
    expect(b.leftDays).toBe(b.totalDays);
    expect(bufferLeftText(b)).toBe(
      `${b.totalDays} working days of contingency set aside, ${b.totalDays} left`
    );
    const en = await loadExportModel(pm, id, "en");
    expect(en.meta.buffer).toEqual(b);
    const note = buildTable(en, "timeline").rows.find((r) => r.item === "Contingency buffer")!.note;
    expect(note).toBe(bufferText(b));
    // the baseline's own buffer is a snapshot: nothing is "left" of it
    expect(t.metrics.baselineBuffer?.leftDays ?? null).toBeNull();
  });

  it("before a baseline nothing has been set aside: the line does not say 'left'", async () => {
    const id = await planned("Not yet baselined", false);
    const t = await loadTracking(pm, id);
    expect(t.metrics.buffer?.leftDays ?? null).toBeNull();
    expect(bufferText(t.metrics.buffer ?? null)).not.toMatch(/set aside| left/);
  });

  it.each([
    ["before Go-Live Approval", false],
    ["before the early gates", true],
  ])(
    "contingency %s: time lost uses the float first, then the contingency",
    async (_n, existing) => {
      const id = await baselined(`Left ${_n}`, existing);
      try {
        const { total } = await shortBy(id, 2);
        const t = await loadTracking(pm, id);
        const b = t.metrics.buffer!;
        // what was set aside is the baseline's and does not change; two days of it are gone
        expect(b.totalDays).toBe(total);
        expect(b.leftDays).toBe(total - 2);
        // the same fact as the amber warning, read the other way
        expect(t.metrics.contingencyShort).toMatchObject({ neededDays: total, shortDays: 2 });
        expect(
          bufferText(b).startsWith(
            `${total} working days of contingency set aside, ${total - 2} left. Set aside as 10% of the preparation path`
          )
        ).toBe(true);
        // the export model carries the same line, in Arabic too
        expect((await loadExportModel(pm, id, "en")).meta.buffer).toEqual(b);
        const ar = bufferText((await loadExportModel(pm, id, "ar")).meta.buffer, labeller("ar"));
        expect(ar).toContain(`والمتبقي منها ${total - 2}`);

        // all of it gone, the preparation still in time
        fixToday(START); // the helper counts from the day of the baseline
        const { total: again } = await shortBy(id, total);
        expect(again).toBe(total);
        const none = (await loadTracking(pm, id)).metrics;
        expect(none.buffer!.leftDays).toBe(0);
        expect(none.eventAtRiskDays).toBe(0);
        expect(bufferLeftText(none.buffer)).toBe(
          `${total} working days of contingency set aside, none left`
        );
      } finally {
        fixToday(START);
      }
    }
  );

  it("once the event has begun there is no preparation left to protect: nothing is left", async () => {
    const id = await baselined("Event has begun", false);
    try {
      const total = (await loadTracking(pm, id)).metrics.buffer!.totalDays;
      // Everything up to the end of the event happened as planned; the closing work has not started yet.
      const acts = await prisma.activity.findMany({ where: { projectId: id } });
      const parents = new Set(acts.map((a) => a.parentId).filter(Boolean));
      const eventEnd = new Date(`${EVENT.eventFinishDate}T00:00:00Z`);
      await prisma.$transaction(
        acts
          .filter((a) => !parents.has(a.id) && a.baselineFinish && a.baselineFinish <= eventEnd)
          .map((a) =>
            prisma.activity.update({
              where: { id: a.id },
              data: {
                status: "DONE",
                percentComplete: 100,
                actualStart: a.baselineStart,
                actualFinish: a.baselineFinish,
              },
            })
          )
      );
      await prisma.project.update({ where: { id }, data: { status: "EXECUTING" } });
      fixToday("2028-03-07"); // the working day after the event
      const t = await loadTracking(pm, id);
      // the engine counts no preparation any more, and the days it does count belong to the closing work
      expect(t.metrics.preparation).toBeNull();
      expect(t.metrics.buffer!.totalDays).toBe(total);
      expect(t.metrics.buffer!.leftDays).toBe(0);
      expect(bufferLeftText(t.metrics.buffer)).toBe(
        `${total} working days of contingency set aside, none left`
      );
    } finally {
      fixToday(START);
    }
  });
});

describe("a baseline records the contingency the plan asked for", () => {
  /** Plans the project, lets time pass until the contingency is `short` working days short, then baselines it. */
  async function baselinedShort(name: string, existing: boolean, short: number) {
    const id = await planned(name, existing);
    const first = await computeScheduleView(pm, id);
    const f = first.feasibility!;
    const spare = f.preparation!.availableDays - f.preparation!.neededDays;
    // Before a baseline, work that cannot begin in the past is counted from today: each working day takes one day of room.
    const calendar = createCalendar({
      weekendDays: first.weekendDays,
      holidays: first.holidayDates,
    });
    fixToday(addWorkingDays(calendar, START, spare - f.contingencyDays + short));
    const told = (await computeScheduleView(pm, id)).feasibility!;
    await generateRaci(pm, id);
    await commitSchedule(pm, id);
    await approveAndBaseline(pm, id);
    return { id, told };
  }

  it("with room for all of it: the snapshot holds the number the plan was told, under both rules", async () => {
    for (const existing of [false, true]) {
      const id = await planned(`Recorded ${existing}`, existing);
      const told = (await computeScheduleView(pm, id)).feasibility!;
      await generateRaci(pm, id);
      await commitSchedule(pm, id);
      await approveAndBaseline(pm, id);
      expect((await snapshotOf(id)).buffer.contingencyDays).toBe(told.contingencyDays);
      const t = await loadTracking(pm, id);
      expect(t.metrics.buffer!.totalDays).toBe(told.contingencyDays);
      expect(t.metrics.baselineBuffer!.totalDays).toBe(told.contingencyDays);
      expect(t.metrics.preparation).toEqual(told.preparation);
    }
  });

  it.each([
    ["before Go-Live Approval", false],
    ["before the early gates", true],
  ])(
    "baselined while the contingency is short (%s): what a person is told is the same before and after",
    async (_n, existing) => {
      try {
        const { id, told } = await baselinedShort(`Short ${_n}`, existing, 3);
        // the case itself: ready in time, the contingency three working days short
        expect(told.bareFits).toBe(true);
        expect(told.contingencyShortDays).toBe(3);
        const asked = told.contingencyDays;
        const snap = await snapshotOf(id);
        expect(snap.buffer.contingencyDays).toBe(asked);
        // where it was put does NOT add up to it, either way: that is why it is written down
        const before = Object.values(snap.buffer.bufferBefore).reduce((a, b) => a + b, 0);
        if (existing) expect(before).toBe(asked);
        else expect(before).toBe(asked - 3);
        const t = await loadTracking(pm, id);
        // the dashboard's figures are the plan's figures
        expect(t.metrics.preparation).toEqual(told.preparation);
        expect(t.metrics.contingencyShort).toEqual({
          spareDays: told.spareDays,
          neededDays: asked,
          shortDays: 3,
        });
        expect(t.metrics.ragReasons.join(" ")).toContain(
          `but the contingency needs ${asked}. Short by 3.`
        );
        // and the buffer line agrees with them: set aside = left + short
        const b = t.metrics.buffer!;
        expect(b.totalDays).toBe(asked);
        expect(b.leftDays).toBe(asked - 3);
        // (the baseline's own line, which is what the exports take the baseline's end-of-project days from, too)
        expect(t.metrics.baselineBuffer!.totalDays).toBe(asked);
        expect(bufferLeftText(b)).toBe(
          `${asked} working days of contingency set aside, ${asked - 3} left`
        );
        const line = bufferText(b);
        if (existing) {
          // shared out over the gates: every day of it is in front of a gate
          expect(b.noRoomDays).toBe(0);
          expect(line).toContain(`${asked} working days before approval gates (`);
          if (b.tailDays > 0) {
            expect(b.tailWithinGates).toBe(true);
            expect(line).toContain("carried at the end of the project as well");
          }
        } else {
          // a reserve: what the date leaves room for is held, the rest is named
          expect(b.noRoomDays).toBe(3);
          expect(line).toContain(`(${asked - 3} before ${GO_LIVE})`);
          expect(line).toContain("3 working days that the fixed date leaves no room for");
        }
        expect((await loadExportModel(pm, id, "en")).meta.buffer).toEqual(b);

        // Later baselines carry the same number: it is the plan's, not something to work out again from where it was put.
        // A re-baseline with nothing changed ...
        await rebaseline(pm, id, { reason: "Re-baselined to check the contingency is kept." });
        const second = await snapshotOf(id);
        expect(second.buffer.contingencyDays).toBe(asked);
        // ... and a baseline written by an approved change request (raised by the PM, approved by the Org Admin).
        const form = (await loadChangeControl(pm, id)).form;
        const raised = await raiseChangeRequest(pm, id, {
          title: "Add a rehearsal",
          reason: "The client asked for one more rehearsal before the event.",
          operations: [
            {
              op: "ADD_ACTIVITY",
              id: "new-a",
              workstreamId: form.workstreams[0].id,
              parentId: null,
              name: "Extra rehearsal",
              description: "",
              deliverable: "",
              processGroup: "EXECUTING",
              duration: 1,
              isMilestone: false,
              isGate: false,
              ownerRole: "",
              approverStakeholderId: null,
              dependencies: [],
            },
          ],
        });
        const shown = (await loadChangeControl(admin, id)).requests.find(
          (r) => r.number === raised.number
        )!;
        await approveChangeRequest(admin, id, raised.id, { impactHash: shown.impactHash });
        const third = await snapshotOf(id);
        expect(third.buffer.contingencyDays).toBe(asked);
        const later = await loadTracking(pm, id);
        expect(later.baseline?.version).toBe(3);
        expect(later.metrics.buffer!.totalDays).toBe(asked);
        expect(later.metrics.contingencyShort?.neededDays ?? asked).toBe(asked);
      } finally {
        fixToday(START);
      }
    }
  );
});
