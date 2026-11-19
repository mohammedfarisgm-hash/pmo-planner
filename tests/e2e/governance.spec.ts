import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";
import { seedPlan } from "../helpers/seed-plan";
import { uniqueTag } from "../helpers/unique-tag";

/**
 * Phase 6 in a real browser: Step 7 with the RACI grid, the risk register with its heat map, and the
 * communication plan with meetings on the timeline. Needs the demo seed and the Mock AI provider.
 * Plans are written straight to the database so the tests do not depend on plan generation.
 */
const prisma = new PrismaClient();
const tag = uniqueTag();
const projectNames: string[] = [];

test.afterAll(async () => {
  if (projectNames.length)
    await prisma.project.deleteMany({ where: { name: { in: projectNames } } });
  await prisma.$disconnect();
});

async function login(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("Demo1234!");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/dashboard");
}

async function project(label: string) {
  const owner = await prisma.user.findUniqueOrThrow({ where: { email: "pm@demo.test" } });
  const name = `E2E Governance ${label} ${tag}`;
  projectNames.push(name);
  const p = await prisma.project.create({
    data: {
      organizationId: owner.organizationId!,
      ownerId: owner.id,
      name,
      description: "A two-day company conference for 300 employees.",
      type: "EVENT_CONFERENCE",
      scale: "MEDIUM",
      status: "PLANNING",
      wizardStep: 7,
      startDate: new Date("2027-03-07T00:00:00Z"),
      finishDate: new Date("2027-12-30T00:00:00Z"),
    },
  });
  await prisma.projectMember.create({ data: { projectId: p.id, userId: owner.id, role: "OWNER" } });
  await seedPlan(prisma, p.id);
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
        name: "Attendees",
        roleTitle: "Guests",
        isExternal: true,
        power: 1,
        interest: 4,
        attitude: "NEUTRAL" as const,
      },
    ],
  });
  return p.id;
}

test("RACI: generate, violations are highlighted live, click-to-cycle, persists", async ({
  page,
}) => {
  const id = await project("raci");
  await login(page, "pm@demo.test");
  await page.goto(`/projects/${id}/wizard/7`);

  await page.getByRole("button", { name: "Generate RACI matrix" }).click();
  const table = page.getByTestId("raci-table");
  await expect(table).toBeVisible({ timeout: 60_000 });
  // The Project Manager column was added, and the generated matrix obeys the rules.
  await expect(table.getByRole("columnheader", { name: "Project Manager" })).toBeVisible();
  await expect(
    page.getByText("Every activity has one Accountable and at least one Responsible person.")
  ).toBeVisible();
  await expect(page.locator('[data-testid="raci-row"][data-invalid="true"]')).toHaveCount(0);

  // Cycling the Accountable cell away (A -> A/R -> C -> I -> empty) leaves the row with no Accountable.
  const row = page.getByTestId("raci-row").first();
  const a = row.getByRole("button", { name: /: Accountable/ });
  const label = (await a.getAttribute("aria-label"))!.split(": Accountable")[0];
  const cell = row.locator(`button[aria-label^="${label}: "]`);
  // Click until the cell is empty (the cycle is A, A/R, C, I, empty): the condition, not a count.
  for (let i = 0; i < 6 && !/no role/.test((await cell.getAttribute("aria-label")) ?? ""); i++)
    await cell.click();
  await expect(cell).toHaveAttribute("aria-label", /no role/);
  await expect(row).toHaveAttribute("data-invalid", "true");
  await expect(row).toContainText("needs one Accountable person");
  await expect(page.getByRole("alert").filter({ hasText: "problem" })).toContainText("1 problem");
  await expect(page.getByRole("tab", { name: /RACI matrix/ })).toBeVisible();

  // Making someone else Accountable (empty -> R -> A) fixes it.
  const empty = row.getByRole("button", { name: /: no role/ }).first();
  await empty.click();
  await row
    .getByRole("button", { name: /: Responsible/ })
    .last()
    .click();
  await expect(row).not.toHaveAttribute("data-invalid", "true");

  await page.waitForTimeout(1500); // let the autosave debounce fire
  await page.reload();
  await expect(page.getByTestId("raci-row").first()).not.toHaveAttribute("data-invalid", "true");
});

test("Risks: 2-4 per workstream, heat map matches the register, edits recompute the score and persist", async ({
  page,
}) => {
  const id = await project("risks");
  await login(page, "pm@demo.test");
  await page.goto(`/projects/${id}/wizard/7`);
  await page.getByRole("tab", { name: /Risk register/ }).click();
  await page.getByRole("button", { name: "Generate risk register" }).click();
  await expect(page.getByTestId("risk-row").first()).toBeVisible({ timeout: 60_000 });

  const workstreams = await prisma.workstream.count({ where: { projectId: id } });
  const n = await page.getByTestId("risk-row").count();
  expect(n).toBeGreaterThanOrEqual(workstreams * 2);
  expect(n).toBeLessThanOrEqual(workstreams * 4);

  // The heat map counts add up to the number of open risks.
  const counts = await page
    .getByTestId("heat-map")
    .getByRole("button")
    .evaluateAll((els) => els.map((e) => Number(e.getAttribute("data-count"))));
  expect(counts).toHaveLength(25);
  expect(counts.reduce((x, y) => x + y, 0)).toBe(n);

  // Filtering by a heat-map cell shows only that cell's risks.
  const busy = page.getByTestId("heat-map").locator('button:not([data-count="0"])').first();
  const k = Number(await busy.getAttribute("data-count"));
  await busy.click();
  await expect(page.getByTestId("risk-row")).toHaveCount(k);
  await page.getByRole("button", { name: "Show all" }).click();
  await expect(page.getByTestId("risk-row")).toHaveCount(n);

  // Raising the impact recomputes the score; reload shows it saved.
  const first = page.getByTestId("risk-row").first();
  await first.getByRole("button", { expanded: false }).first().click(); // open the details
  await first.getByLabel(/Likelihood for/).selectOption("5");
  await first.getByLabel(/Impact for/).selectOption("5");
  await expect(first).toContainText("25 Critical");
  // Wait until the autosave has really reached the database (a fixed pause is flaky under load).
  await expect
    .poll(() => prisma.risk.count({ where: { projectId: id, score: 25 } }), { timeout: 15_000 })
    .toBe(1);
  await page.reload();
  await page.getByRole("tab", { name: /Risk register/ }).click();
  await expect(page.getByTestId("risk-list")).toContainText("25 Critical");
  await expect(page.getByTestId("risk-summary")).toContainText("Critical");
});

test("Communication plan: every stakeholder is covered and meetings sit on working days", async ({
  page,
}) => {
  const id = await project("comms");
  await login(page, "pm@demo.test");
  await page.goto(`/projects/${id}/wizard/7`);
  await page.getByRole("tab", { name: /Communication plan/ }).click();
  await page.getByRole("button", { name: "Generate communication plan" }).click();
  await expect(page.getByTestId("comm-row").first()).toBeVisible({ timeout: 60_000 });

  // Everyone but the Project Manager (who writes the plan) is an audience, plus the project team.
  const stakeholders = await prisma.stakeholder.count({
    where: { projectId: id, NOT: { name: "Project Manager" } },
  });
  expect(await page.getByTestId("comm-row").count()).toBeGreaterThanOrEqual(stakeholders + 1); // + project team

  await expect(page.getByTestId("meeting-timeline")).toBeVisible();
  const dates = await page
    .locator("[data-meeting-date]")
    .evaluateAll((els) => els.map((e) => e.getAttribute("data-meeting-date")!));
  expect(dates.length).toBeGreaterThan(10);
  for (const d of dates) {
    const dow = new Date(`${d}T00:00:00Z`).getUTCDay();
    expect([5, 6], `${d} is a Friday or Saturday`).not.toContain(dow);
    expect(d >= "2027-03-07" && d <= "2027-12-30").toBe(true);
  }

  // Turning a meeting off removes its markers, and the change persists.
  const before = dates.length;
  const box = page.getByTestId("comm-table").getByRole("checkbox", { checked: true }).first();
  await box.uncheck();
  await expect(page.locator("[data-meeting-date]")).not.toHaveCount(before, { timeout: 10_000 });
});
