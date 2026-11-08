import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { writeFileSync } from "node:fs";
import { prisma } from "@/lib/db/prisma";
import { signupOrganization, type Actor } from "@/server/accounts";
import { createProjectFromIntake, generatePlan, loadPlan, savePlan } from "@/server/wizard";
import { addMissingOwnerRoles, generateStakeholders } from "@/server/stakeholders";
import { commitSchedule, computeScheduleView, saveTimeline } from "@/server/schedule";
import { loadTracking } from "@/server/tracking";
import { fixToday, resetClock } from "@/lib/clock";
import { resetRateLimits } from "@/lib/ai/rate-limit";
import type { Plan, PlanActivity } from "@/lib/plan/types";
import { bulkSetParents, bulkUpdateActivities } from "@/server/plan-write";

/**
 * Phase 10 performance budgets, on a real database with a plan of 1,000 activities:
 * the schedule is computed in under 1 s (server side, database reads included), Step 6's save of the schedule takes under
 * 5 s, and the plan editor's own save and the dashboard load stay within 5 s as well. Timings are written to
 * exports/performance.json so a slow run can be compared with the budget.
 */
const tag = `pf${Date.now()}`;
const originalProvider = process.env.AI_DEFAULT_PROVIDER;
let orgId = "";
let pm: Actor;
let id = "";
const timings: Record<string, number> = {};
const TARGET = 1000;

async function timed<T>(label: string, fn: () => Promise<T>): Promise<T> {
  const t0 = performance.now();
  const r = await fn();
  timings[label] = Math.round(performance.now() - t0);
  return r;
}

/** Grows the plan to `TARGET` activities: tasks under each workstream, chained and cross-linked like a real plan. */
function grow(plan: Plan): Plan {
  const out: PlanActivity[] = [...plan.activities];
  const streams = plan.workstreams;
  let n = 0;
  while (out.length < TARGET) {
    const w = streams[n % streams.length];
    const prev = out.filter((a) => a.workstreamId === w.id && !a.isGate && !a.isMilestone).at(-1);
    out.push({
      id: `new-perf-${n}`,
      workstreamId: w.id,
      parentId: null,
      wbsCode: "",
      name: `Work package ${n}`,
      description: "",
      deliverable: "",
      processGroup: "EXECUTING",
      durationO: 1,
      durationM: 2 + (n % 5),
      durationP: 8,
      effortHours: null,
      ownerRole: "",
      isMilestone: false,
      isGate: false,
      standardKey: null,
      dependencies:
        prev && prev.id !== `new-perf-${n}`
          ? [{ predecessorId: prev.id, type: "FS", lagDays: 0 }]
          : [],
    } as PlanActivity);
    n++;
  }
  return { ...plan, activities: out };
}

beforeAll(async () => {
  process.env.AI_DEFAULT_PROVIDER = "none";
  fixToday("2026-11-03");
  resetRateLimits();
  const { organization, user } = await signupOrganization({
    name: "pfpm",
    email: `pfpm-${tag}@example.test`,
    password: "password123",
    organizationName: `pf ${tag}`,
  });
  orgId = organization.id;
  pm = { userId: user.id, organizationId: organization.id, role: "ORG_ADMIN" };
  id = (
    await createProjectFromIntake(pm, {
      name: "Performance",
      description: "A very large programme with many work packages across all workstreams.",
      type: "IT_IMPLEMENTATION",
      currency: "USD",
      scale: "LARGE",
      pmPosition: "Project Manager",
    })
  ).id;
  await generatePlan(pm, id);
  await generateStakeholders(pm, id);
  await addMissingOwnerRoles(pm, id);
}, 240_000);

afterAll(async () => {
  resetClock();
  writeFileSync("exports/performance.json", JSON.stringify(timings, null, 1));
  if (originalProvider === undefined) delete process.env.AI_DEFAULT_PROVIDER;
  else process.env.AI_DEFAULT_PROVIDER = originalProvider;
  await prisma.project.deleteMany({ where: { organizationId: orgId } });
  await prisma.organization.delete({ where: { id: orgId } }).catch(() => {});
  await prisma.$disconnect();
});

describe("a plan of 1,000 activities", () => {
  it("is saved by the plan editor within 5 s", async () => {
    const big = grow(await loadPlan(pm, id));
    expect(big.activities.length).toBeGreaterThanOrEqual(TARGET);
    await timed("savePlan (first, creates ~900 rows)", () => savePlan(pm, id, big));
    await timed("savePlan (again, updates 1,000 rows)", async () =>
      savePlan(pm, id, await loadPlan(pm, id))
    );
    expect(timings["savePlan (first, creates ~900 rows)"]).toBeLessThan(5000);
    expect(timings["savePlan (again, updates 1,000 rows)"]).toBeLessThan(5000);
  }, 120_000);

  it("is scheduled within 1 s, and the schedule saved within 5 s", async () => {
    await saveTimeline(pm, id, {
      startDate: "2026-11-08",
      calendarId: null,
      bufferPct: 10,
      basis: "MOST_LIKELY",
      noFixedDate: true,
      finishDate: "2031-12-30",
    } as never);
    await computeScheduleView(pm, id); // warm: connection, module load
    await timed("computeScheduleView", () => computeScheduleView(pm, id));
    await timed("commitSchedule", () => commitSchedule(pm, id));
    await timed("loadTracking", () => loadTracking(pm, id));
    expect(timings.computeScheduleView).toBeLessThan(1000);
    expect(timings.commitSchedule).toBeLessThan(5000);
    expect(timings.loadTracking).toBeLessThan(5000);
  }, 120_000);
});

describe("the bulk schedule write puts every value on the right activity", () => {
  it("each activity gets ITS dates, float and critical flag, and nothing else changes", async () => {
    const view = await computeScheduleView(pm, id);
    const before = await prisma.activity.findMany({ where: { projectId: id } });
    await commitSchedule(pm, id);
    const rows = await prisma.activity.findMany({ where: { projectId: id } });
    const day = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;
    const byId = new Map(view.rows.map((r) => [r.id, r]));
    let checked = 0;
    for (const a of rows) {
      const r = byId.get(a.id);
      if (!r || r.kind === "workstream") continue;
      expect(day(a.plannedStart), a.name).toBe(r.start);
      expect(day(a.plannedFinish), a.name).toBe(r.end);
      expect(day(a.earlyStart)).toBe(day(a.plannedStart));
      expect(day(a.earlyFinish)).toBe(day(a.plannedFinish));
      expect(a.isCritical, a.name).toBe(r.isCritical);
      expect(a.totalFloat, a.name).not.toBeNull();
      expect(day(a.lateStart)).not.toBeNull();
      expect(day(a.lateFinish)).not.toBeNull();
      checked++;
    }
    expect(checked).toBeGreaterThanOrEqual(TARGET);
    // Nothing but the schedule columns moved: names, order, parents, baselines and progress are as they were.
    const was = new Map(before.map((a) => [a.id, a]));
    for (const a of rows) {
      const b = was.get(a.id)!;
      expect([a.name, a.order, a.parentId, a.baselineStart, a.percentComplete, a.status]).toEqual([
        b.name,
        b.order,
        b.parentId,
        b.baselineStart,
        b.percentComplete,
        b.status,
      ]);
    }
  }, 60_000);
});

describe("the bulk plan writes stay inside their project", () => {
  it("an id of another project is not touched by the update or the parent link", async () => {
    const other = await prisma.project.create({
      data: {
        organizationId: orgId,
        ownerId: pm.userId,
        name: "Bystander",
        description: "Another project in the same organization, not to be touched.",
        type: "IT_IMPLEMENTATION",
        scale: "SMALL",
        status: "PLANNING",
      },
    });
    const victim = await prisma.activity.create({
      data: { projectId: other.id, wbsCode: "1", name: "Victim", processGroup: "PLANNING" },
    });
    const mine = await prisma.activity.findFirstOrThrow({ where: { projectId: id } });
    await prisma.$transaction(async (tx) => {
      await bulkUpdateActivities(tx, id, [
        {
          id: victim.id,
          workstreamId: null as never,
          wbsCode: "HACKED",
          name: "Hacked",
          description: null,
          deliverable: null,
          processGroup: "CLOSING",
          durationO: 1,
          durationM: 1,
          durationP: 1,
          effortHours: null,
          ownerRole: null,
          isMilestone: false,
          isGate: false,
          order: 9,
        },
      ]);
      await bulkSetParents(tx, id, [{ id: victim.id, parentId: mine.id }]);
    });
    const after = await prisma.activity.findUniqueOrThrow({ where: { id: victim.id } });
    expect([after.name, after.wbsCode, after.processGroup, after.parentId]).toEqual([
      "Victim",
      "1",
      "PLANNING",
      null,
    ]);
  });
});
