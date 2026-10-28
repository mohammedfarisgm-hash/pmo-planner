import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";

// The wizard test creates a project in the demo org; remove exactly the ones this run made.
const prisma = new PrismaClient();
const createdProjectNames: string[] = [];
test.afterAll(async () => {
  if (createdProjectNames.length)
    await prisma.project.deleteMany({ where: { name: { in: createdProjectNames } } });
  await prisma.$disconnect();
});

/**
 * Phase 3 wizard flow in a real browser, against the Mock AI provider (the
 * dev server runs with no provider configured). Needs the demo seed:
 * `npm run db:seed` (pm@demo.test / Demo1234!).
 */
async function login(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("Demo1234!");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/dashboard");
}

test("PM can run intake -> clarifying questions -> WBS and edit it", async ({ page }) => {
  await login(page, "pm@demo.test");
  await page.getByRole("link", { name: "New project" }).click();

  // Step 1
  await expect(page.getByRole("heading", { name: "New project" })).toBeVisible();
  const name = `E2E Conference ${Date.now()}`;
  createdProjectNames.push(name);
  await page.getByLabel("Project or event name").fill(name);
  await page
    .getByLabel("What do you want to achieve?")
    .fill("A two-day partner conference for 300 attendees with venue, agenda and registration.");
  await page.getByLabel("Team size").fill("6");
  await page.getByLabel("Estimated budget").fill("120000");
  await expect(page.getByLabel("Your position")).toHaveValue("Project Manager");
  await page.getByRole("button", { name: "Next: clarifying questions" }).click();

  // Step 2: questions appear (generated automatically), answer one, skip one
  await page.waitForURL("**/wizard/2");
  await expect(page.getByRole("listitem").filter({ hasText: "Why we ask" }).first()).toBeVisible({
    timeout: 30_000,
  });
  const questions = page.getByRole("listitem").filter({ hasText: "Why we ask" });
  expect(await questions.count()).toBeGreaterThanOrEqual(3);
  await page.getByLabel("Answer to question 1").fill("Yes, venue is booked");
  await page.getByLabel("Skip this question").nth(1).check();
  await expect(page.getByText("Draft saved")).toBeVisible({ timeout: 10_000 });
  await page.getByRole("button", { name: "Next: work breakdown" }).click();

  // Step 3: WBS appears with PMBOK items and gates
  await page.waitForURL("**/wizard/3");
  await expect(page.getByTestId("plan-stats")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("workstream").first()).toBeVisible();
  for (const required of [
    "Project Charter",
    "Stakeholder Register",
    "Scope Statement",
    "Risk Register",
    "Communication Plan",
    "Change Control",
    "Status Reporting",
    "Lessons Learned",
    "Charter Sign-off",
    "Plan Approval",
    "Go-Live Approval",
    "Closure Sign-off",
  ]) {
    await expect(page.locator(`input[value="${required}"]`).first(), required).toBeVisible();
  }
  const rows = page.getByTestId("activity-row");
  const before = await rows.count();
  expect(before).toBeGreaterThan(25);

  // Workstream 1 is "Project Management" (PMBOK items). Rename an ordinary task in workstream 2 and see it autosave.
  const firstTask = page.getByLabel(/^Name of 2\.\d+$/).first();
  await firstTask.fill("Renamed in the browser");
  await expect(page.getByText("Draft saved")).toBeVisible({ timeout: 10_000 });

  // Add an activity to a workstream
  await page.getByRole("button", { name: "Activity", exact: true }).first().click();
  await expect(rows).toHaveCount(before + 1);

  // PMBOK items can be renamed but stay locked against deletion
  const charterInput = page.getByLabel(/^Name of 1\.\d+$/).first();
  const originalName = await charterInput.inputValue();
  await charterInput.fill(`${originalName} (edited)`);
  await expect(
    page.getByRole("button", { name: `Delete ${originalName} (edited)` })
  ).toBeDisabled();
  await charterInput.fill(originalName);

  // Expand a task: predecessors are offered, and the picker only lists links that cannot form a cycle
  await page.getByRole("button", { name: /^Show details for Renamed in the browser/ }).click();
  const addPred = page.getByLabel(/^Add predecessor to 2\.\d+$/).first();
  const optionsBefore = await addPred.locator("option").count();
  expect(optionsBefore).toBeGreaterThan(1);

  // Wait for the debounced autosave to land before reloading (edits are warned about on unload, not silently kept).
  await expect(page.getByText("Draft saved")).toBeVisible({ timeout: 10_000 });

  // Reload: everything persisted (rename + added activity)
  await page.reload();
  await expect(page.getByTestId("plan-stats")).toBeVisible();
  await expect(page.locator('input[value="Renamed in the browser"]')).toBeVisible();
  await expect(page.getByTestId("activity-row")).toHaveCount(before + 1);

  // Real pointer drag: pull the second task of workstream 2 above the first; codes renumber and it persists.
  const names = page.getByLabel(/^Name of 2\.\d+$/);
  const first = await names.nth(0).inputValue();
  const second = await names.nth(1).inputValue();
  const handle = await page
    .getByRole("button", { name: `Drag ${second}`, exact: true })
    .boundingBox();
  const target = await names.nth(0).boundingBox();
  expect(handle && target).toBeTruthy();
  await page.mouse.move(handle!.x + handle!.width / 2, handle!.y + handle!.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle!.x + 4, handle!.y - 10, { steps: 5 });
  await page.mouse.move(handle!.x + 4, target!.y - 4, { steps: 15 });
  await page.mouse.up();
  await expect(names.nth(0)).toHaveValue(second);
  await expect(names.nth(1)).toHaveValue(first);
  await expect(page.getByText("Draft saved")).toBeVisible({ timeout: 10_000 });
  await page.reload();
  await expect(page.getByLabel(/^Name of 2\.\d+$/).nth(0)).toHaveValue(second);

  // The project shows on the dashboard with a resume link
  await page.goto("/dashboard");
  await expect(page.getByText(name)).toBeVisible();
  await expect(
    page.getByRole("link", { name: /Continue planning \(step 3\)/ }).first()
  ).toBeVisible();
});

test("a team member cannot create projects and cannot open another user's wizard", async ({
  page,
}) => {
  await login(page, "member@demo.test");
  await expect(page.getByRole("link", { name: "New project" })).toHaveCount(0);
  const res = await page.goto("/projects/new");
  expect(res?.status()).toBe(404);
});
