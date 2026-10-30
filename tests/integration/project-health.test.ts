import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { createOrgUser, signupOrganization, type Actor } from "@/server/accounts";
import { createProjectFromIntake, generatePlan, type IntakeInput } from "@/server/wizard";
import { saveStakeholders } from "@/server/stakeholders";
import { generateRaci } from "@/server/governance";
import { commitSchedule, saveTimeline } from "@/server/schedule";
import { approveAndBaseline } from "@/server/baseline";
import { loadTracking, updateProgress } from "@/server/tracking";
import { listProjects } from "@/server/projects";
import { loadProjectHealth } from "@/server/project-health";
import { updateOrgSettings, getOrgSettings } from "@/server/org-settings";
import { resetRateLimits } from "@/lib/ai/rate-limit";
import { fixToday, resetClock } from "@/lib/clock";
import type { StakeholderRowInput } from "@/lib/stakeholders/model";

const tag = `ph${Date.now()}`;
const orgIds: string[] = [];
let admin: Actor;
let pm: Actor;
let B: Actor;

const intake = (name: string): IntakeInput => ({
  name,
  description: "Two-day company conference for 300 employees with venue, agenda and registration.",
  type: "PRODUCT_LAUNCH", // a non-event type: a plain finish date needs no event dates to baseline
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

async function project(name: string, finish: string, baseline: boolean) {
  resetRateLimits();
  const id = (await createProjectFromIntake(pm, intake(name))).id;
  await generatePlan(pm, id);
  await saveStakeholders(pm, id, [sh("new-1", "Project Sponsor"), sh("new-2", "Venue Manager")]);
  await saveTimeline(pm, id, {
    startDate: "2027-03-07",
    finishDate: finish,
    calendarId: null,
    bufferPct: 10,
    basis: "MOST_LIKELY",
  });
  if (baseline) {
    await generateRaci(pm, id);
    await commitSchedule(pm, id);
    await approveAndBaseline(pm, id);
  }
  return id;
}

const listed = async (actor: Actor) => {
  const projects = await listProjects(actor);
  return { projects, health: await loadProjectHealth(actor, projects) };
};
/** What the project's own dashboard says. */
const dashboard = async (id: string) => {
  const v = await loadTracking(pm, id);
  return { rag: v.metrics.rag, spi: v.metrics.spi, reasons: v.metrics.ragReasons };
};

let wide = "";
let tight = "";
let draft = "";

beforeAll(async () => {
  fixToday("2027-03-07");
  admin = await signup("pha");
  B = await signup("phb");
  const { user } = await createOrgUser(admin, {
    name: "phpm",
    email: `phpm-${tag}@example.test`,
    password: "password123",
    role: "PROJECT_MANAGER",
  });
  pm = { userId: user.id, organizationId: admin.organizationId, role: "PROJECT_MANAGER" };
  wide = await project("Wide window", "2027-12-30", true);
  tight = await project("Tight window", "2027-03-25", false);
  draft = await project("Not baselined", "2027-12-30", false);
  // The tight project is baselined with the missed finish acknowledged.
  await generateRaci(pm, tight);
  await commitSchedule(pm, tight);
  await approveAndBaseline(pm, tight, {
    acknowledgementReason: "The sponsor accepts a late finish.",
  });
});

afterEach(() => fixToday("2027-03-07"));

afterAll(async () => {
  resetClock();
  for (const id of orgIds) {
    await prisma.project.deleteMany({ where: { organizationId: id } });
    await prisma.organization.delete({ where: { id } }).catch(() => {});
  }
  await prisma.$disconnect();
});

describe("projects list health equals the dashboard's", () => {
  it("is the same RAG, SPI and reasons as each project's dashboard, on several days", async () => {
    for (const today of ["2027-03-07", "2027-04-15", "2027-07-01", "2027-11-30"]) {
      fixToday(today);
      const { health } = await listed(pm);
      for (const id of [wide, tight]) {
        const d = await dashboard(id);
        const h = health.get(id)!;
        expect(h, `${id} on ${today}`).not.toBeNull();
        expect({ rag: h.rag, spi: h.spi, reasons: h.reasons }).toEqual(d);
      }
    }
  });

  it("changes with progress, exactly as the dashboard does", async () => {
    fixToday("2027-04-15");
    const before = (await listed(pm)).health.get(wide)!;
    expect(before.rag).not.toBe("GREEN"); // a month in, nothing done
    const rows = (await loadTracking(pm, wide)).rows.filter(
      (r) => r.isLeaf && r.kind === "task" && r.baselineFinish && r.baselineFinish <= "2027-04-15"
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows)
      await updateProgress(pm, wide, r.id, {
        status: "DONE",
        percentComplete: 100,
        actualStart: r.baselineStart,
        actualFinish: r.baselineFinish,
      });
    const after = (await listed(pm)).health.get(wide)!;
    const d = await dashboard(wide);
    expect({ rag: after.rag, spi: after.spi }).toEqual({ rag: d.rag, spi: d.spi });
    expect(after.spi!).toBeGreaterThan(before.spi ?? 0);
  });

  it("a missed finish is red, as on the dashboard", async () => {
    const h = (await listed(pm)).health.get(tight)!;
    expect(h.rag).toBe("RED");
    expect(h.reasons.join(" ")).toMatch(/after the requested finish/);
  });

  it("follows the organization's thresholds", async () => {
    const s = await getOrgSettings(admin);
    const base = {
      name: s.name,
      defaultCurrency: s.defaultCurrency as "USD",
      quadrantThreshold: s.quadrantThreshold,
    };
    fixToday("2027-04-15");
    try {
      await updateOrgSettings(admin, { ...base, ragAmberPct: 2, ragRedPct: 1 });
      const lenient = (await listed(pm)).health.get(wide)!;
      expect((await dashboard(wide)).rag).toBe(lenient.rag);
      await updateOrgSettings(admin, { ...base, ragAmberPct: 150, ragRedPct: 149 });
      const strict = (await listed(pm)).health.get(wide)!;
      expect((await dashboard(wide)).rag).toBe(strict.rag);
      expect(strict.rag).toBe("RED");
    } finally {
      await updateOrgSettings(admin, { ...base, ragAmberPct: 95, ragRedPct: 85 });
    }
  });

  it("has no health for a project that is not baselined", async () => {
    const { health, projects } = await listed(pm);
    expect(projects.some((p) => p.id === draft)).toBe(true);
    expect(health.get(draft)).toBeNull();
  });

  it("never computes health for another organization's project", async () => {
    const theirs = await prisma.project.findUniqueOrThrow({ where: { id: wide } });
    const asB = await loadProjectHealth(B, [theirs]);
    expect(asB.get(wide)).toBeNull();
  });
});
