import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";
import { uniqueTag } from "../helpers/unique-tag";

/**
 * Phase 9, "Start from template" on Step 1, in a real browser (the dev server runs the Mock AI provider): choose a
 * built-in template, see its preview, let the AI adapt it, and land on the work breakdown with the plan filled in and no
 * date anywhere. Needs the demo seed.
 *
 * Starting a project from a template records a use of it ("Used N times" in the library), so the project is started in
 * an organization of this test's own, removed afterwards with everything in it: the demo organization's built-in Event
 * template had been "used" 52 times by this test alone (Phase 10, slice B2; the guard is tests/helpers/demo-guard.ts).
 */
const prisma = new PrismaClient();
const tag = uniqueTag();
const ownOrgEmail = `template-start-${tag}@example.test`;

test.afterAll(async () => {
  const owner = await prisma.user.findUnique({ where: { email: ownOrgEmail } });
  if (owner?.organizationId) {
    await prisma.project.deleteMany({ where: { organizationId: owner.organizationId } });
    await prisma.organization.delete({ where: { id: owner.organizationId } });
  }
  await prisma.$disconnect();
});

/** Signs up an organization of this test's own; its first user is its Org Admin, who may use templates. */
async function ownOrganization(page: Page) {
  await page.goto("/signup");
  await page.getByLabel("Organization name").fill(`Template Start Co ${tag}`);
  await page.getByLabel("Your name").fill("Owner");
  await page.getByLabel("Work email").fill(ownOrgEmail);
  await page.getByLabel(/^Password/).fill("password123");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("**/onboarding");
}

async function login(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("Demo1234!");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/dashboard");
}

test("a built-in template, adapted by the AI, fills the plan and goes straight to the work breakdown", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await ownOrganization(page);
  await page.getByRole("link", { name: "New project" }).click();
  await expect(page.getByTestId("template-picker")).toBeVisible();

  // Choosing a template shows what it contains and sets the project type.
  await page.getByTestId("template-select").selectOption("builtin:EVENT_CONFERENCE");
  const preview = page.getByTestId("template-picker-preview");
  await expect(preview).toContainText("2 event days");
  await expect(preview.getByRole("list", { name: "Template contents" })).toContainText(
    "Event Delivery"
  );
  await expect(page.getByTestId("template-tailor")).not.toBeChecked();
  await page.getByTestId("template-tailor").check();

  const name = `E2E From template ${tag}`;
  await page.getByLabel("Project or event name").fill(name);
  await page
    .getByLabel("What do you want to achieve?")
    .fill("A two-day partner conference for 300 attendees with venue, agenda and registration.");
  await page.getByRole("button", { name: "Next: review the work breakdown" }).click();

  // Straight to Step 3: the plan is there (and the questions step was not needed).
  await page.waitForURL("**/wizard/3", { timeout: 90_000 });
  await expect(page.getByTestId("activity-row").first()).toBeVisible({ timeout: 30_000 });
  expect(await page.getByTestId("activity-row").count()).toBeGreaterThan(30);
  await expect(page.locator('input[value="Execute Day 1"]')).toHaveCount(1);
  await expect(page.locator('input[value="Execute Day 2"]')).toHaveCount(1);
  // Step 3 says which template it came from and what the AI changed.
  await expect(page.getByTestId("template-applied")).toContainText("Started from the template");
  await expect(page.getByTestId("tailoring-notes")).toContainText("1 added");
  // The Mock provider's one proposed change was applied under the rules.
  await expect(page.locator('input[value="Review the plan with the team"]')).toHaveCount(1);

  // Nothing about dates came with it, and the use was counted.
  const p = await prisma.project.findFirstOrThrow({ where: { name } });
  expect(p.wizardStep).toBe(3);
  const acts = await prisma.activity.findMany({ where: { projectId: p.id } });
  expect(acts.every((a) => a.plannedStart === null && a.startNoEarlierThan === null)).toBe(true);
  expect(
    await prisma.templateUse.count({ where: { projectId: p.id, builtIn: "EVENT_CONFERENCE" } })
  ).toBe(1);
  expect(
    await prisma.aIGenerationLog.count({
      where: { projectId: p.id, capability: "TAILOR_TEMPLATE" },
    })
  ).toBeGreaterThan(0);
});

test("the new-project page offers a template by address, and a team member never sees the picker", async ({
  page,
  browser,
}) => {
  await login(page, "pm@demo.test");
  await page.goto("/projects/new?template=builtin:OFFICE_RELOCATION");
  await expect(page.getByTestId("template-select")).toHaveValue("builtin:OFFICE_RELOCATION");
  await expect(page.getByLabel("Project type")).toHaveValue("OFFICE_RELOCATION");
  // A template that does not exist (or that nobody may use) is simply not chosen.
  await page.goto("/projects/new?template=no-such-template");
  await expect(page.getByTestId("template-select")).toHaveValue("");
  const ctx = await browser.newContext();
  const other = await ctx.newPage();
  await login(other, "member@demo.test");
  expect((await other.goto("/projects/new"))?.status()).toBe(404); // no project:create
  await ctx.close();
});
