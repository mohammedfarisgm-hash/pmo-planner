import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";
import { SERVER_ROUND_TRIP, gotoReady } from "../helpers/e2e-ready";
import { seedPlan } from "../helpers/seed-plan";
import { uniqueTag } from "../helpers/unique-tag";

/**
 * Phase 9, the whole point of a template, in a real browser: a project shaped like "test run 5" (a two-day event, Thu 4 -
 * Fri 5 Feb 2027, planned from Sun 8 Nov 2026, set-up and readiness review as late as possible, tear-down on the last
 * event day) is saved as a template; a NEW project is started from it with DIFFERENT event dates (a three-day event,
 * Mon 8 - Wed 10 Mar 2027, from Sun 15 Nov 2026); the scheduler makes every date again. Needs the demo seed.
 */
const prisma = new PrismaClient();
const tag = uniqueTag();
const projectNames: string[] = [];
const templateNames: string[] = [];

test.afterAll(async () => {
  if (templateNames.length)
    await prisma.template.deleteMany({ where: { name: { in: templateNames } } });
  if (projectNames.length)
    await prisma.project.deleteMany({ where: { name: { in: projectNames } } });
  await prisma.$disconnect();
});

async function login(page: Page, email: string) {
  await gotoReady(page, "/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("Demo1234!");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/dashboard");
}

const day = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;
const weekday = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();

async function testRunFive() {
  const owner = await prisma.user.findUniqueOrThrow({ where: { email: "pm@demo.test" } });
  const name = `E2E test run 5 pattern ${tag}`;
  projectNames.push(name);
  const p = await prisma.project.create({
    data: {
      organizationId: owner.organizationId!,
      ownerId: owner.id,
      name,
      description:
        "Two-day partner conference for 300 attendees with venue, agenda and registration.",
      type: "EVENT_CONFERENCE",
      scale: "MEDIUM",
      status: "PLANNING",
      wizardStep: 7,
      startDate: new Date("2026-11-08T00:00:00Z"),
      eventStartDate: new Date("2027-02-04T00:00:00Z"),
      eventFinishDate: new Date("2027-02-05T00:00:00Z"),
    },
  });
  await prisma.projectMember.create({ data: { projectId: p.id, userId: owner.id, role: "OWNER" } });
  await seedPlan(prisma, p.id, { eventFlags: true });
  await prisma.stakeholder.createMany({
    data: [
      {
        projectId: p.id,
        name: "Project Sponsor",
        roleTitle: "Sponsor",
        power: 5,
        interest: 5,
        attitude: "SUPPORTER" as const,
      },
      {
        projectId: p.id,
        name: "Steering Committee",
        roleTitle: "Governance",
        power: 5,
        interest: 4,
        attitude: "NEUTRAL" as const,
      },
      {
        projectId: p.id,
        name: "Logistics Lead",
        roleTitle: "Logistics",
        power: 3,
        interest: 4,
        attitude: "NEUTRAL" as const,
      },
    ],
  });
  const sponsor = await prisma.stakeholder.findFirstOrThrow({
    where: { projectId: p.id, name: "Project Sponsor" },
  });
  await prisma.activity.updateMany({
    where: { projectId: p.id, isGate: true },
    data: { approverStakeholderId: sponsor.id },
  });
  return { id: p.id, name };
}

test("a template made from a two-day event gives a three-day event on other dates, scheduled again", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const source = await testRunFive();
  const TEMPLATE = `Test run 5 template ${tag}`;
  templateNames.push(TEMPLATE);
  await login(page, "pm@demo.test");

  // --- Save the project as a template.
  await page.goto(`/projects/${source.id}`);
  await page.getByTestId("save-as-template").locator("summary").click();
  await page.getByLabel("Template name").fill(TEMPLATE);
  await page.getByRole("button", { name: "Save template" }).click();
  await page.waitForURL(/saved=/);

  // --- Start a project from it (from the library) with a description of its own.
  await page.goto("/templates");
  const row = page
    .getByTestId("template-row")
    .filter({ has: page.getByRole("link", { name: TEMPLATE, exact: true }) });
  await expect(row.getByTestId("template-counts")).toContainText("2 event days");
  await row.getByRole("link", { name: "Start a project" }).click();
  await expect(page.getByTestId("template-select")).not.toHaveValue("");
  const NEW = `E2E from test run 5 ${tag}`;
  projectNames.push(NEW);
  await page.getByLabel("Project or event name").fill(NEW);
  await page
    .getByLabel("What do you want to achieve?")
    .fill("A three-day industry summit for 400 attendees in March.");
  await page.getByRole("button", { name: "Next: review the work breakdown" }).click();
  await page.waitForURL("**/wizard/3", { timeout: SERVER_ROUND_TRIP * 3 });
  const created = await prisma.project.findFirstOrThrow({ where: { name: NEW } });
  // The template brought the plan, the roles and the gate approvers, and no date at all.
  const fresh = await prisma.activity.findMany({ where: { projectId: created.id } });
  expect(fresh.every((a) => a.plannedStart === null && a.startNoEarlierThan === null)).toBe(true);
  expect(
    fresh
      .filter((a) => a.eventDay)
      .map((a) => a.eventDay)
      .sort()
  ).toEqual([1, 2]);
  expect(created.startDate).toBeNull();
  expect(created.eventStartDate).toBeNull();
  const sponsor = await prisma.stakeholder.findFirstOrThrow({
    where: { projectId: created.id, name: "Project Sponsor" },
  });
  const gates = fresh.filter((a) => a.isGate);
  expect(gates.length).toBeGreaterThanOrEqual(4);
  expect(gates.every((g) => g.approverStakeholderId === sponsor.id)).toBe(true);

  // --- Step 5: other dates, and an event of three days.
  await prisma.project.update({ where: { id: created.id }, data: { wizardStep: 5 } });
  await gotoReady(page, `/projects/${created.id}/wizard/5`);
  await page.getByLabel("Earliest day you can start working on the project").fill("2027-04-18");
  await page.getByLabel("Event start date").fill("2027-08-09");
  await page.getByLabel("Event finish date").fill("2027-08-11");
  await expect(page.getByTestId("timeline-summary")).toContainText("event runs 3 calendar days");
  await page.getByRole("button", { name: "Next: schedule" }).click();
  await page.waitForURL("**/wizard/6", { timeout: SERVER_ROUND_TRIP });

  // The new third event day got its responsibilities when the event grew: one Accountable and a Responsible person.
  const day3 = await prisma.activity.findFirstOrThrow({
    where: { projectId: created.id, name: "Execute Day 3" },
  });
  const day3Cells = await prisma.raciAssignment.findMany({ where: { activityId: day3.id } });
  expect(
    day3Cells.filter((c) => c.role === "ACCOUNTABLE" || c.role === "ACCOUNTABLE_RESPONSIBLE")
  ).toHaveLength(1);
  expect(
    day3Cells.some((c) => c.role === "RESPONSIBLE" || c.role === "ACCOUNTABLE_RESPONSIBLE")
  ).toBe(true);

  // --- Step 6: the approvers came with the template; saving writes the schedule.
  await expect(
    page.getByLabel("Approver for Go-Live Approval").locator("option:checked")
  ).toHaveText("Project Sponsor");
  await page.getByTestId("save-schedule").click();
  await page.waitForURL("**/wizard/7", { timeout: SERVER_ROUND_TRIP * 3 });

  // --- The scheduler made every date again, for the new project's own start and event.
  const rows = await prisma.activity.findMany({ where: { projectId: created.id } });
  const by = (n: string) => rows.find((r) => r.name === n)!;
  // The event length added a third Execute Day, and each day is pinned to its own calendar day.
  expect(
    rows
      .filter((r) => r.eventDay)
      .map((r) => r.eventDay)
      .sort()
  ).toEqual([1, 2, 3]);
  expect(day(by("Execute Day 1").plannedStart)).toBe("2027-08-09");
  expect(day(by("Execute Day 2").plannedStart)).toBe("2027-08-10");
  expect(day(by("Execute Day 3").plannedStart)).toBe("2027-08-11");
  // The tear-down is on the LAST event day, not after it and not on the old one.
  expect(day(by("Venue tear-down and equipment return").plannedStart)).toBe("2027-08-11");
  expect(day(by("Venue tear-down and equipment return").plannedFinish)).toBe("2027-08-11");
  // Set-up and the readiness review are as late as possible: they end the working day before Event Day 1.
  for (const n of ["Venue set-up and technical rehearsal", "Final readiness review"]) {
    expect(day(by(n).plannedFinish), n).toBe("2027-08-08"); // Sunday 8 August is the last working day before Monday 9
  }
  // Nothing of the old event's dates is left anywhere.
  for (const r of rows) {
    for (const d of [day(r.plannedStart), day(r.plannedFinish)]) {
      expect(d, r.name).toBeTruthy();
      expect(d!.startsWith("2027-02-0"), `${r.name} still on the old event (${d})`).toBe(false);
    }
  }
  // Nothing is on a Friday or a Saturday except the pinned event-day work.
  for (const r of rows) {
    if (r.eventDay || r.heldToLastEventDay) continue;
    for (const d of [day(r.plannedStart)!, day(r.plannedFinish)!])
      expect([5, 6], `${r.name} on ${d}`).not.toContain(weekday(d));
  }
  // The source project is untouched (still two days, no dates written by the new one).
  const src = await prisma.activity.findMany({ where: { projectId: source.id } });
  expect(
    src
      .filter((a) => a.eventDay)
      .map((a) => a.eventDay)
      .sort()
  ).toEqual([1, 2]);
  expect(src.every((a) => a.plannedStart === null)).toBe(true);
  const tpl = await prisma.template.findFirstOrThrow({ where: { name: TEMPLATE } });
  expect(JSON.stringify(tpl.structure)).not.toMatch(/\d{4}-\d{2}-\d{2}/);
});
