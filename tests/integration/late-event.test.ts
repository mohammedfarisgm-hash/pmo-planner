import { afterAll, beforeAll, describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { prisma } from "@/lib/db/prisma";
import { createOrgUser, signupOrganization, type Actor } from "@/server/accounts";
import {
  cleanUpPlanStandardItems,
  createProjectFromIntake,
  generatePlan,
  loadPlan,
  savePlan,
  type IntakeInput,
} from "@/server/wizard";
import { saveStakeholders } from "@/server/stakeholders";
import { generateRaci } from "@/server/governance";
import {
  applyFeasibilityOption,
  commitSchedule,
  computeScheduleView,
  saveTimeline,
} from "@/server/schedule";
import { approveAndBaseline } from "@/server/baseline";
import { loadTracking } from "@/server/tracking";
import { loadProjectHealth } from "@/server/project-health";
import { createExport } from "@/server/exports";
import { loadExportModel } from "@/server/exports";
import { ForbiddenError } from "@/lib/auth/permissions";
import { resetRateLimits } from "@/lib/ai/rate-limit";
import { fixToday, resetClock } from "@/lib/clock";
import { STANDARD_KEYS } from "@/lib/plan/standard";
import type { PlanActivity } from "@/lib/plan/types";
import type { StakeholderRowInput } from "@/lib/stakeholders/model";
import { parsePdf } from "../helpers/pdf-text";
import { parsePptx } from "../helpers/pptx-text";

const tag = `le${Date.now()}`;
const orgIds: string[] = [];
let admin: Actor;
let pm: Actor;
let member: Actor;

const START = "2027-03-07"; // a Sunday; the week is Sunday to Thursday
const TOO_SOON = { eventStartDate: "2027-04-08", eventFinishDate: "2027-04-09" }; // Thursday, Friday
const IN_TIME = { eventStartDate: "2028-03-02", eventFinishDate: "2028-03-03" };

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
const timeline = (over: Record<string, unknown>) => ({
  startDate: START,
  calendarId: null,
  bufferPct: 10,
  basis: "MOST_LIKELY",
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
async function newProject(name: string) {
  resetRateLimits();
  const id = (await createProjectFromIntake(pm, intake(name))).id;
  await generatePlan(pm, id);
  await saveStakeholders(pm, id, [
    sh("new-1", "Project Sponsor"),
    sh("new-2", "Steering Committee"),
  ]);
  return id;
}

beforeAll(async () => {
  fixToday(START);
  admin = await signup("lea");
  const p = await createOrgUser(admin, {
    name: "lepm",
    email: `lepm-${tag}@example.test`,
    password: "password123",
    role: "PROJECT_MANAGER",
  });
  pm = { userId: p.user.id, organizationId: admin.organizationId, role: "PROJECT_MANAGER" };
  const m = await createOrgUser(admin, {
    name: "lemem",
    email: `lemem-${tag}@example.test`,
    password: "password123",
    role: "TEAM_MEMBER",
  });
  member = { userId: m.user.id, organizationId: admin.organizationId, role: "TEAM_MEMBER" };
});

afterAll(async () => {
  resetClock();
  for (const id of orgIds) {
    await prisma.project.deleteMany({ where: { organizationId: id } });
    await prisma.organization.delete({ where: { id } }).catch(() => {});
  }
  await prisma.$disconnect();
});

describe("a fixed event the preparation cannot be ready for", () => {
  it("keeps Execute Day N on the event days, shows the conflict, and offers the ways out", async () => {
    const id = await newProject("Late event");
    await saveTimeline(pm, id, timeline(TOO_SOON));
    // There is time before the earliest start (the clock is months earlier), so starting earlier is one of the ways out.
    fixToday("2026-11-01");
    const view = await computeScheduleView(pm, id).finally(() => fixToday(START));
    const row = (n: string) => view.rows.find((r) => r.name === n)!;
    // Still on the event's days ...
    expect(row("Execute Day 1").start).toBe("2027-04-08");
    expect(row("Execute Day 2").start).toBe("2027-04-09");
    // ... and the conflict is not hidden.
    expect(view.event!.ready).toBe(false);
    expect(view.event!.preparationLateDays).toBeGreaterThan(0);
    for (const n of ["Execute Day 1", "Execute Day 2", "Go-Live Approval"])
      expect(row(n).atRisk, n).toBe(true);
    // What does not lead to the event is not at risk (the closing items come after it).
    expect(row("Lessons Learned").atRisk).toBeFalsy();
    expect(row("Formal Closure & Handover").atRisk).toBeFalsy();
    expect(view.feasibility!.fits).toBe(false);
    // The ways out of a fixed date; moving the event is not among them.
    const ids = view.options.map((o) => o.id);
    expect(ids).toContain("start_earlier");
    expect(ids).not.toContain("extend");
  });

  it("nothing is at risk when the preparation is ready in time", async () => {
    const id = await newProject("In time");
    await saveTimeline(pm, id, timeline(IN_TIME));
    const view = await computeScheduleView(pm, id);
    expect(view.event!.preparationLateDays).toBe(0);
    expect(view.rows.some((r) => r.atRisk)).toBe(false);
    expect(view.event!.ready).toBe(true);
  });

  it("with 'Event date is flexible' ticked it offers the earliest date that fits, and taking it clears the conflict", async () => {
    const id = await newProject("Flexible late");
    await saveTimeline(pm, id, timeline({ ...TOO_SOON, eventFlexible: true }));
    const view = await computeScheduleView(pm, id);
    const extend = view.options.find((o) => o.id === "extend")!;
    expect(extend.title).toBe("Move the event later");
    expect(extend.description).toMatch(/earliest date that fits/);
    const moved = await applyFeasibilityOption(pm, id, "extend");
    expect(moved.feasibility!.fits).toBe(true);
    expect(moved.event!.preparationLateDays).toBe(0);
    expect(moved.rows.some((r) => r.atRisk)).toBe(false);
    // The earliest: a day sooner would still be late.
    const p = await prisma.project.findUniqueOrThrow({ where: { id } });
    const sooner = new Date(p.eventStartDate!.getTime() - 86_400_000).toISOString().slice(0, 10);
    const soonerEnd = new Date(p.eventFinishDate!.getTime() - 86_400_000)
      .toISOString()
      .slice(0, 10);
    await saveTimeline(
      pm,
      id,
      timeline({ eventStartDate: sooner, eventFinishDate: soonerEnd, eventFlexible: true })
    );
    expect((await computeScheduleView(pm, id)).feasibility!.fits).toBe(false);
  });
});

describe("a project baselined late is red, never green, everywhere", () => {
  let id = "";
  beforeAll(async () => {
    id = await newProject("Baselined late");
    await saveTimeline(pm, id, timeline(TOO_SOON));
    await generateRaci(pm, id);
    await commitSchedule(pm, id);
    await approveAndBaseline(pm, id, {
      acknowledgementReason: "Baselined late on purpose to test that the project is red.",
    });
  }, 120_000);

  it("the dashboard says RED, with the event at risk as the first reason", async () => {
    const t = await loadTracking(pm, id);
    expect(t.metrics.rag).toBe("RED");
    expect(t.metrics.eventAtRiskDays).toBeGreaterThan(0);
    expect(t.metrics.ragReasons[0]).toMatch(
      /^Event at risk: preparation finishes \d+ working days? after Event Day 1/
    );
    expect(t.rows.filter((r) => r.atRisk).map((r) => r.name)).toEqual(
      expect.arrayContaining(["Execute Day 1", "Go-Live Approval"])
    );
    // Still on the event's own days.
    expect(t.rows.find((r) => r.name === "Execute Day 1")!.plannedStart).toBe("2027-04-08");
  });

  it("the projects list says RED too", async () => {
    const row = await prisma.project.findUniqueOrThrow({
      where: { id },
      include: { members: true },
    });
    const health = await loadProjectHealth(pm, [row]);
    expect(health.get(id)!.rag).toBe("RED");
    expect(health.get(id)!.reasons.join(" ")).toMatch(/Event at risk/);
  });

  it("the export model, the PDF, the Excel file and the deck all say RED", async () => {
    const model = await loadExportModel(pm, id);
    expect(model.meta.rag).toBe("RED");
    expect(model.meta.eventAtRiskDays).toBeGreaterThan(0);
    // No finish target in a fixed-date project: nothing is "late against the requested finish".
    expect(model.meta.lateByDays).toBeNull();
    expect(model.meta.requestedFinish).toBeNull();

    const pdf = await parsePdf((await createExport(pm, id, "pdf")).body);
    expect(pdf.pages[0]).toMatch(/Schedule health\s+RED/);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await createExport(pm, id, "excel")).body as unknown as ExcelJS.Buffer);
    const about = new Map<string, unknown>();
    wb.getWorksheet("About")!.eachRow((r) =>
      about.set(String(r.getCell(1).value), r.getCell(2).value)
    );
    expect(about.get("Schedule health (RAG)")).toBe("RED");

    const deck = await parsePptx((await createExport(pm, id, "pptx")).body);
    const text = deck.slides.join("\n");
    expect(text).toMatch(/Red: off track/);
    // "Decisions needed" lists it.
    const decisions = deck.slides.find((s) => s.startsWith("Decisions needed"))!;
    expect(decisions).toMatch(
      /Event at risk: preparation finishes \d+ working days? after Event Day 1/
    );
    expect(decisions).not.toMatch(/requested finish/);
  }, 120_000);

  it("the decision is a fact the export model carries", async () => {
    const model = await loadExportModel(pm, id);
    const late = model.decisions.find((d) => d.kind === "PLAN_LATE")!;
    expect(late).toBeDefined();
    expect(late.text).toContain("The project is red until this is decided");
  });

  it("a plan that meets its date is not red for this reason", async () => {
    const ok = await newProject("Baselined in time");
    await saveTimeline(pm, ok, timeline(IN_TIME));
    await generateRaci(pm, ok);
    await commitSchedule(pm, ok);
    await approveAndBaseline(pm, ok);
    const t = await loadTracking(pm, ok);
    expect(t.metrics.eventAtRiskDays).toBe(0);
    expect(t.metrics.ragReasons.join(" ")).not.toMatch(/Event at risk/);
    const model = await loadExportModel(pm, ok);
    expect(model.decisions.some((d) => d.kind === "PLAN_LATE")).toBe(false);
  }, 120_000);
});

describe("clean up standard items (a plan that is not baselined yet)", () => {
  /** An older plan: a second, unmarked closing gate the model wrote, waited for by an ordinary activity. */
  async function withDuplicate(name: string) {
    const id = await newProject(name);
    const plan = await loadPlan(pm, id);
    const ws = plan.workstreams[0].id;
    const lessons = plan.activities.find((a) => a.standardKey === "LESSONS_LEARNED")!;
    const dup: PlanActivity = {
      id: "new-dup",
      workstreamId: ws,
      parentId: null,
      wbsCode: "",
      name: "Formal Closure/Sign-off",
      description: "",
      deliverable: "",
      processGroup: "CLOSING",
      durationO: 0,
      durationM: 0,
      durationP: 0,
      effortHours: null,
      ownerRole: "Project Sponsor",
      isMilestone: true,
      isGate: true,
      standardKey: null,
      dependencies: [{ predecessorId: lessons.id, type: "FS", lagDays: 0 }],
    };
    const thanks: PlanActivity = {
      ...dup,
      id: "new-thanks",
      name: "Send thank-you notes",
      isMilestone: false,
      isGate: false,
      durationO: 1,
      durationM: 1,
      durationP: 1,
      ownerRole: "Project Manager",
      processGroup: "EXECUTING",
      dependencies: [{ predecessorId: "new-dup", type: "FS", lagDays: 0 }],
    };
    await savePlan(pm, id, { ...plan, activities: [...plan.activities, dup, thanks] });
    return id;
  }

  it("merges the duplicate into the standard gate and keeps what waited for it", async () => {
    const id = await withDuplicate("Cleanup");
    const before = await loadPlan(pm, id);
    expect(before.activities.filter((a) => a.isGate && /closure/i.test(a.name))).toHaveLength(2);
    const r = await cleanUpPlanStandardItems(pm, id);
    expect(r.changed).toBe(true);
    expect(r.merged[0]).toContain("Formal Closure/Sign-off");
    const after = await loadPlan(pm, id);
    for (const key of STANDARD_KEYS)
      expect(
        after.activities.filter((a) => a.standardKey === key),
        key
      ).toHaveLength(1);
    expect(after.activities.filter((a) => a.isGate && /closure/i.test(a.name))).toHaveLength(1);
    const gate = after.activities.find((a) => a.standardKey === "GATE_CLOSURE")!;
    const thanks = after.activities.find((a) => a.name === "Send thank-you notes")!;
    expect(thanks.dependencies.map((d) => d.predecessorId)).toEqual([gate.id]);
    // Doing it again changes nothing.
    expect((await cleanUpPlanStandardItems(pm, id)).changed).toBe(false);
    // It is audited.
    const log = await prisma.auditLog.findFirst({
      where: { entityType: "PlanCleanup", entityId: id },
    });
    expect(JSON.stringify(log?.after)).toContain("Formal Closure/Sign-off");
  });

  it("is refused once the project is baselined, for a viewer, and for another organization", async () => {
    const id = await withDuplicate("Cleanup refused");
    await expect(cleanUpPlanStandardItems(member, id)).rejects.toBeInstanceOf(ForbiddenError);
    const other = await signup("leother");
    await expect(cleanUpPlanStandardItems(other, id)).rejects.toBeInstanceOf(ForbiddenError);
    await prisma.project.update({ where: { id }, data: { status: "BASELINED" } });
    await expect(cleanUpPlanStandardItems(pm, id)).rejects.toBeInstanceOf(ForbiddenError);
    expect(
      (await loadPlan(pm, id)).activities.filter((a) => a.isGate && /closure/i.test(a.name))
    ).toHaveLength(2);
  });

  it("a clean plan is left alone", async () => {
    const id = await newProject("Already clean");
    const r = await cleanUpPlanStandardItems(pm, id);
    expect(r.changed).toBe(false);
    expect(r.merged).toEqual([]);
  });
});

describe("a fixed event that is ready in time but cannot hold the whole contingency (amber)", () => {
  const addDays = (d: string, n: number) =>
    new Date(new Date(`${d}T00:00:00Z`).getTime() + n * 86_400_000).toISOString().slice(0, 10);

  it("is amber with the contingency wording, has no finish target, and baselines without a reason", async () => {
    const id = await newProject("Amber event");
    // Walk the event date forward from "too late" until the preparation is in time but the contingency is not whole.
    let found: Awaited<ReturnType<typeof computeScheduleView>> | null = null;
    for (let i = 0; i < 160 && !found; i++) {
      const start = addDays(TOO_SOON.eventStartDate, i);
      await saveTimeline(
        pm,
        id,
        timeline({ eventStartDate: start, eventFinishDate: addDays(start, 1) })
      );
      const v = await computeScheduleView(pm, id);
      const f = v.feasibility!;
      if (f.bareFits && !f.fits) found = v;
    }
    expect(found, "a date where the contingency is short").not.toBeNull();
    const f = found!.feasibility!;
    expect(f.preparationLateDays).toBe(0);
    expect(f.contingencyShortDays).toBeGreaterThan(0);
    expect(f.spareDays + f.contingencyShortDays).toBeGreaterThanOrEqual(0);
    // The latest safe start is a pair, and the one without contingency is not earlier than the one with it.
    const { withoutContingency: bare, withContingency: full } = found!.latestSafeStart;
    expect(bare.status).toBe("ok");
    if (full.status === "ok") expect(full.day! <= bare.day!).toBe(true);

    await generateRaci(pm, id);
    await commitSchedule(pm, id);
    await approveAndBaseline(pm, id); // no acknowledgement reason needed
    const t = await loadTracking(pm, id);
    expect(t.metrics.rag).toBe("AMBER");
    expect(t.metrics.requestedFinish).toBeNull();
    expect(t.metrics.eventAtRiskDays).toBe(0);
    expect(t.metrics.ragReasons.join(" ")).toContain("but the contingency needs");
    const model = await loadExportModel(pm, id);
    expect(model.meta.requestedFinish).toBeNull();
    expect(model.meta.rag).toBe("AMBER");
  }, 180_000);
});
