import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { uniqueTag } from "../helpers/unique-tag";

/**
 * Phase 4 in a real browser, against the Mock AI provider: stakeholder suggestions,
 * the editable register, the draggable power/interest grid (pointer and keyboard),
 * the org threshold, and the Org Admin stakeholder library. Needs the demo seed.
 */
const prisma = new PrismaClient();
const tag = uniqueTag();
const projectNames: string[] = [];
const libraryRoles: string[] = [];
const orgEmails: string[] = [];

test.afterAll(async () => {
  if (projectNames.length)
    await prisma.project.deleteMany({ where: { name: { in: projectNames } } });
  if (libraryRoles.length)
    await prisma.stakeholderLibraryEntry.deleteMany({ where: { roleName: { in: libraryRoles } } });
  for (const email of orgEmails) {
    const user = await prisma.user.findUnique({ where: { email } });
    if (user?.organizationId)
      await prisma.organization.delete({ where: { id: user.organizationId } }).catch(() => {});
  }
  await prisma.$disconnect();
});

async function login(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("Demo1234!");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/dashboard");
}

/** A project that has already reached Step 4, created directly so the test starts where Phase 4 starts. */
async function projectAtStep4(ownerEmail: string, label: string) {
  const owner = await prisma.user.findUniqueOrThrow({ where: { email: ownerEmail } });
  const name = `E2E Stakeholders ${label} ${tag}`;
  projectNames.push(name);
  const project = await prisma.project.create({
    data: {
      organizationId: owner.organizationId!,
      ownerId: owner.id,
      name,
      description: "A two-day company conference for 300 employees.",
      type: "CUSTOM",
      customType: "Company conference",
      scale: "MEDIUM",
      status: "PLANNING",
      wizardStep: 4,
    },
  });
  await prisma.projectMember.create({
    data: { projectId: project.id, userId: owner.id, role: "OWNER" },
  });
  return project.id;
}

const quadrant = (page: Page, q: string) => page.getByTestId(`grid-quadrant-${q}`);
const chip = (page: Page, name: string) =>
  page.locator(`[data-testid="grid-chip"][data-stakeholder="${name}"]`);

/** A real pointer drag: press, move in steps past the activation distance, release over the target. */
async function drag(page: Page, from: Locator, to: Locator) {
  const a = (await from.boundingBox())!;
  const b = (await to.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 12, a.y + a.height / 2 + 12, { steps: 4 });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 20 });
  await page.mouse.up();
}

test("step 4 suggests stakeholders on first visit and shows them in the register and the grid", async ({
  page,
}) => {
  const id = await projectAtStep4("pm@demo.test", "suggest");
  await login(page, "pm@demo.test");
  await page.goto(`/projects/${id}/wizard/4`);

  await expect(page.getByTestId("stakeholder-row").first()).toBeVisible({ timeout: 30_000 });
  const rows = await page.getByTestId("stakeholder-row").count();
  expect(rows).toBeGreaterThanOrEqual(5);
  await expect(page.getByRole("heading", { name: "Power / interest grid" })).toBeVisible();
  await expect(page.getByText("High means a score of 4 or more")).toBeVisible();
  await expect(page.getByTestId("grid-chip")).toHaveCount(rows);
  await expect(page.locator('input[value="Project Sponsor"]')).toBeVisible();

  // Each chip sits in the quadrant its scores imply (default threshold 4): the sponsor is 5/5.
  await expect(
    quadrant(page, "MANAGE_CLOSELY").locator('[data-stakeholder="Project Sponsor"]')
  ).toBeVisible();

  // The suggestions are stored: a reload shows the same register, with no second generation.
  await page.reload();
  await expect(page.getByTestId("stakeholder-row")).toHaveCount(rows);
});

test("dragging a stakeholder to another quadrant updates the register and persists", async ({
  page,
}) => {
  const id = await projectAtStep4("pm@demo.test", "drag");
  await login(page, "pm@demo.test");
  await page.goto(`/projects/${id}/wizard/4`);
  await expect(page.getByTestId("grid-chip").first()).toBeVisible({ timeout: 30_000 });

  // HR starts as 3/3, so Monitor under the default threshold of 4.
  await expect(quadrant(page, "MONITOR").locator('[data-stakeholder="HR"]')).toBeVisible();
  await drag(page, chip(page, "HR"), quadrant(page, "MANAGE_CLOSELY"));

  await expect(quadrant(page, "MANAGE_CLOSELY").locator('[data-stakeholder="HR"]')).toBeVisible();
  await expect(quadrant(page, "MONITOR").locator('[data-stakeholder="HR"]')).toHaveCount(0);
  // The register follows: scores moved to the threshold, and the quadrant select agrees.
  await expect(page.getByLabel("Power of HR")).toHaveValue("4");
  await expect(page.getByLabel("Interest of HR")).toHaveValue("4");
  await expect(page.getByLabel("Quadrant of HR")).toHaveValue("MANAGE_CLOSELY");
  await expect(page.getByText("Draft saved")).toBeVisible({ timeout: 10_000 });

  await page.reload();
  await expect(quadrant(page, "MANAGE_CLOSELY").locator('[data-stakeholder="HR"]')).toBeVisible();
  await expect(page.getByLabel("Power of HR")).toHaveValue("4");

  // And back down again, to a lower-power, high-interest quadrant.
  await drag(page, chip(page, "HR"), quadrant(page, "KEEP_INFORMED"));
  await expect(quadrant(page, "KEEP_INFORMED").locator('[data-stakeholder="HR"]')).toBeVisible();
  await expect(page.getByLabel("Power of HR")).toHaveValue("3");
  await expect(page.getByLabel("Interest of HR")).toHaveValue("4");
});

test("keyboard: arrow keys on a focused stakeholder change its scores and move it", async ({
  page,
}) => {
  const id = await projectAtStep4("pm@demo.test", "keys");
  await login(page, "pm@demo.test");
  await page.goto(`/projects/${id}/wizard/4`);
  await expect(page.getByTestId("grid-chip").first()).toBeVisible({ timeout: 30_000 });

  await chip(page, "HR").focus(); // 3/3: Monitor
  await page.keyboard.press("ArrowUp"); // power 4
  await expect(quadrant(page, "KEEP_SATISFIED").locator('[data-stakeholder="HR"]')).toBeVisible();
  await expect(page.getByLabel("Power of HR")).toHaveValue("4");
  // Focus stays on the chip after it moves, so keys can be pressed one after another.
  await page.keyboard.press("ArrowRight"); // interest 4
  await expect(quadrant(page, "MANAGE_CLOSELY").locator('[data-stakeholder="HR"]')).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowLeft");
  await expect(quadrant(page, "MONITOR").locator('[data-stakeholder="HR"]')).toBeVisible();
  // Scores stay within 1-5 however many times a key is pressed.
  for (let i = 0; i < 8; i++) await page.keyboard.press("ArrowDown");
  await expect(page.getByLabel("Power of HR")).toHaveValue("1");
  // The register offers the same move without a pointer: the quadrant select.
  await page.getByLabel("Quadrant of HR").selectOption("KEEP_INFORMED");
  await expect(quadrant(page, "KEEP_INFORMED").locator('[data-stakeholder="HR"]')).toBeVisible();
});

test("the register is editable: change scores, remove, add, link a person; all of it persists", async ({
  page,
}) => {
  const id = await projectAtStep4("pm@demo.test", "edit");
  await login(page, "pm@demo.test");
  await page.goto(`/projects/${id}/wizard/4`);
  await expect(page.getByTestId("stakeholder-row").first()).toBeVisible({ timeout: 30_000 });
  const before = await page.getByTestId("stakeholder-row").count();

  // Scores change the quadrant on the grid straight away.
  await page.getByLabel("Power of HR").selectOption("5");
  await page.getByLabel("Interest of HR").selectOption("5");
  await expect(quadrant(page, "MANAGE_CLOSELY").locator('[data-stakeholder="HR"]')).toBeVisible();

  // Remove one.
  await page.getByRole("button", { name: "Remove Procurement" }).click();
  await expect(page.getByTestId("stakeholder-row")).toHaveCount(before - 1);

  // Add one and fill it in, including a link to a real user.
  await page.getByRole("button", { name: "Add stakeholder" }).click();
  const fresh = page.getByTestId("stakeholder-row").last();
  await fresh.getByLabel("Stakeholder name").fill("Venue operator");
  await page.getByLabel("Role on this project for Venue operator").fill("Hosts the event");
  await page.getByLabel("Power of Venue operator").selectOption("2");
  await page.getByLabel("Interest of Venue operator").selectOption("5");
  await page.getByLabel("Attitude of Venue operator").selectOption("RESISTANT");
  await expect(
    quadrant(page, "KEEP_INFORMED").locator('[data-stakeholder="Venue operator"]')
  ).toBeVisible();
  // A newly added row opens its details automatically (and stays open after the autosave gives it a real id).
  await fresh.getByLabel("Key concerns").fill("Late payment");
  await fresh
    .getByLabel("Linked person (optional)")
    .selectOption({ label: "Tariq Member (member@demo.test)" });
  await expect(page.getByText("Draft saved")).toBeVisible({ timeout: 10_000 });

  await page.reload();
  await expect(page.getByTestId("stakeholder-row")).toHaveCount(before);
  await expect(page.locator('input[value="Procurement"]')).toHaveCount(0);
  await expect(page.getByLabel("Power of HR")).toHaveValue("5");
  await expect(page.getByLabel("Attitude of Venue operator")).toHaveValue("RESISTANT");
  const row = page
    .getByTestId("stakeholder-row")
    .filter({ has: page.locator('input[value="Venue operator"]') });
  await row.getByRole("button", { name: "Details" }).click();
  await expect(row.getByLabel("Key concerns")).toHaveValue("Late payment");
  await expect(row.getByLabel("Linked person (optional)")).toHaveValue(
    (await prisma.user.findUniqueOrThrow({ where: { email: "member@demo.test" } })).id
  );

  // "Suggest more" restores the removed role and leaves every edit alone.
  await page.getByRole("button", { name: "Suggest more" }).click();
  await expect(page.locator('input[value="Procurement"]')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByLabel("Power of HR")).toHaveValue("5");
  await expect(page.locator('input[value="Venue operator"]')).toBeVisible();
});

test("a project that cannot be edited shows the register read-only", async ({ page }) => {
  const id = await projectAtStep4("pm@demo.test", "readonly");
  await login(page, "pm@demo.test");
  await page.goto(`/projects/${id}/wizard/4`);
  await expect(page.getByTestId("grid-chip").first()).toBeVisible({ timeout: 30_000 });
  await prisma.project.update({ where: { id }, data: { status: "BASELINED" } });
  await page.reload();
  await expect(page.getByLabel("Power of HR")).toBeDisabled();
  await expect(page.getByRole("button", { name: "Add stakeholder" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Suggest more" })).toHaveCount(0);
});

test("Org Admin settings: the high/low threshold drives the grid (default 4, then 5)", async ({
  page,
}) => {
  // A brand-new organization, so changing its threshold cannot disturb tests running in parallel.
  const email = `threshold-${tag}@example.test`;
  orgEmails.push(email);
  await page.goto("/signup");
  await page.getByLabel("Organization name").fill(`Threshold Co ${tag}`);
  await page.getByLabel("Your name").fill("Owner");
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel(/^Password/).fill("password123");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("**/onboarding");
  const owner = await prisma.user.findUniqueOrThrow({ where: { email } });
  const project = await prisma.project.create({
    data: {
      organizationId: owner.organizationId!,
      ownerId: owner.id,
      name: `E2E threshold ${tag}`,
      description: "A company conference for 300 employees.",
      type: "CUSTOM",
      scale: "MEDIUM",
      status: "PLANNING",
      wizardStep: 4,
    },
  });
  await prisma.projectMember.create({
    data: { projectId: project.id, userId: owner.id, role: "OWNER" },
  });

  await page.goto(`/projects/${project.id}/wizard/4`);
  await expect(page.getByTestId("grid-chip").first()).toBeVisible({ timeout: 30_000 });
  // The Steering Committee is 5 power / 4 interest: high on both at threshold 4.
  await expect(page.getByText("High means a score of 4 or more")).toBeVisible();
  await expect(
    quadrant(page, "MANAGE_CLOSELY").locator('[data-stakeholder="Steering Committee"]')
  ).toBeVisible();

  await page.goto("/admin/settings");
  await page.getByLabel(/high.*threshold/i).fill("5");
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByRole("status")).toHaveText("Saved.");

  await page.goto(`/projects/${project.id}/wizard/4`);
  await expect(page.getByText("High means a score of 5 or more")).toBeVisible();
  // Interest 4 is no longer "high": same scores, different quadrant.
  await expect(
    quadrant(page, "KEEP_SATISFIED").locator('[data-stakeholder="Steering Committee"]')
  ).toBeVisible();
  await expect(
    quadrant(page, "MANAGE_CLOSELY").locator('[data-stakeholder="Project Sponsor"]')
  ).toBeVisible();

  // Dragging uses the new threshold too: moving to "Manage closely" now needs a score of 5 on both axes.
  await drag(page, chip(page, "Steering Committee"), quadrant(page, "MANAGE_CLOSELY"));
  await expect(page.getByLabel("Interest of Steering Committee")).toHaveValue("5");
  await expect(page.getByLabel("Power of Steering Committee")).toHaveValue("5");
});

test("Org Admin can manage the stakeholder library; other roles cannot see it", async ({
  page,
}) => {
  const role = `E2E Works Council ${tag}`;
  libraryRoles.push(role, `${role} (renamed)`);
  await login(page, "admin@demo.test");
  await page.getByRole("link", { name: "Stakeholder library" }).click();
  await expect(page.getByRole("heading", { name: "Stakeholder library" })).toBeVisible();
  // The demo organization is seeded with the spec's defaults.
  await expect(
    page
      .getByTestId("library-entry")
      .filter({ has: page.locator('input[value="Project Sponsor"]') })
  ).toBeVisible();
  expect(await page.getByTestId("library-entry").count()).toBeGreaterThanOrEqual(19);

  await page.getByLabel("New role").fill(role);
  await page.getByPlaceholder("What they typically care about").fill("Consultation rights");
  await page.getByRole("button", { name: "Add role" }).click();
  await expect(page.getByRole("status")).toHaveText("Saved.");
  const entry = () =>
    page.getByTestId("library-entry").filter({ has: page.locator(`input[value="${role}"]`) });
  await expect(entry()).toBeVisible();

  // A duplicate (any spelling) is refused with a message.
  await page.getByLabel("New role").fill(role.toLowerCase());
  await page.getByRole("button", { name: "Add role" }).click();
  await expect(page.locator('p[role="alert"]')).toContainText("already in the library");

  // Edit: rename, mark external, change the concerns.
  await entry().getByLabel(`Role name: ${role}`).fill(`${role} (renamed)`);
  await entry()
    .getByLabel(/^Usual concerns of/)
    .fill("Updated concerns");
  await entry().getByRole("checkbox").check();
  await entry().getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status")).toHaveText("Saved.");
  const renamed = () =>
    page
      .getByTestId("library-entry")
      .filter({ has: page.locator(`input[value="${role} (renamed)"]`) });
  await expect(renamed()).toBeVisible();
  await expect(renamed().getByRole("checkbox")).toBeChecked();
  await expect(renamed().getByLabel(/^Usual concerns of/)).toHaveValue("Updated concerns");

  // Deleting asks first (slice B2): Cancel keeps the role, "Yes, delete" removes it.
  await renamed()
    .getByRole("button", { name: /^Delete / })
    .click();
  await expect(renamed()).toContainText(`Delete ${role} (renamed) from the library?`);
  await renamed().getByRole("button", { name: "Cancel" }).click();
  await expect(renamed().getByRole("button", { name: "Yes, delete" })).toHaveCount(0);
  await expect(renamed()).toBeVisible();
  await renamed()
    .getByRole("button", { name: /^Delete / })
    .click();
  await renamed().getByRole("button", { name: "Yes, delete" }).click();
  await expect(page.getByRole("status")).toHaveText("Saved.");
  await expect(renamed()).toHaveCount(0);
});

test("a Project Manager cannot open the stakeholder library", async ({ page }) => {
  await login(page, "pm@demo.test");
  expect((await page.goto("/admin/library"))?.status()).toBe(404);
  await expect(page.getByRole("link", { name: "Stakeholder library" })).toHaveCount(0);
});
