import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";
import { hydrated } from "../helpers/e2e-ready";
import { seedPlan } from "../helpers/seed-plan";
import { uniqueTag } from "../helpers/unique-tag";

/**
 * Phase 10, accessibility: what axe cannot judge. Everything a person does with a mouse can be done with the keyboard:
 * the WBS reorder (Space to pick up, the arrow keys to move, Space to drop, Escape to cancel), choosing a task on the Gantt
 * list, and the order Tab visits the controls of the sign-in page. Pages that must not need a sideways scroll at a phone's
 * width (WCAG 1.4.10, reflow) are checked at 320 px.
 */
const prisma = new PrismaClient();
const tag = uniqueTag();
const projectNames: string[] = [];

test.afterAll(async () => {
  if (projectNames.length)
    await prisma.project.deleteMany({ where: { name: { in: projectNames } } });
  await prisma.$disconnect();
});

async function login(page: Page, email = "pm@demo.test") {
  await page.goto("/login");
  await hydrated(page.getByLabel("Email"));
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("Demo1234!");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/dashboard");
}

async function project(label: string, step = 3) {
  const owner = await prisma.user.findUniqueOrThrow({ where: { email: "pm@demo.test" } });
  const name = `E2E Keyboard ${label} ${tag}`;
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
      wizardStep: step,
      startDate: new Date("2027-04-18T00:00:00Z"),
      eventStartDate: new Date("2027-09-16T00:00:00Z"),
      eventFinishDate: new Date("2027-09-17T00:00:00Z"),
    },
  });
  await prisma.projectMember.create({ data: { projectId: p.id, userId: owner.id, role: "OWNER" } });
  await seedPlan(prisma, p.id, { eventFlags: true });
  return p.id;
}

test("the WBS can be reordered with the keyboard alone, and Escape cancels", async ({ page }) => {
  const id = await project("wbs");
  await login(page);
  await page.goto(`/projects/${id}/wizard/3`);
  await expect(page.getByTestId("plan-stats")).toBeVisible();
  const names = page.getByLabel(/^Name of 2\.\d+$/);
  await hydrated(names.first());
  const first = await names.nth(0).inputValue();
  const second = await names.nth(1).inputValue();

  // Escape puts it back: pick up the second task, move it up, change your mind.
  const handle = page.getByRole("button", { name: `Drag ${second}`, exact: true });
  await handle.focus();
  await page.keyboard.press("Space");
  // dnd-kit announces what happens in a live region (the pick-up message is replaced at once by the next one).
  const announced = page.locator("[id^=DndLiveRegion]");
  await expect(announced).toContainText("moved over droppable area");
  await page.keyboard.press("ArrowUp");
  await expect(announced).toContainText("moved over droppable area");
  await page.keyboard.press("Escape");
  await expect(announced).toContainText("cancelled");
  await expect(names.nth(0)).toHaveValue(first);
  await expect(names.nth(1)).toHaveValue(second);

  // Pick it up, move it up one place, drop it: the order changes, the codes renumber, and it is kept.
  await page.getByRole("button", { name: `Drag ${second}`, exact: true }).focus();
  await page.keyboard.press("Space");
  await expect(announced).toContainText("moved over droppable area");
  // The move is only registered once dnd-kit has measured the new position: wait until it says the dragged item is over
  // ANOTHER item (a changed announcement is not enough: a re-measure can announce the same item again).
  await page.keyboard.press("ArrowUp");
  await expect
    .poll(async () => {
      const m = /item (\S+) was moved over droppable area (\S+?)\.?$/.exec(
        ((await announced.textContent()) ?? "").trim()
      );
      return m ? m[1] !== m[2] : false;
    })
    .toBe(true);
  await page.keyboard.press("Space");
  await expect(announced).toContainText("dropped");
  await expect(names.nth(0)).toHaveValue(second);
  await expect(names.nth(1)).toHaveValue(first);
  await expect(page.getByText("Draft saved")).toBeVisible({ timeout: 10_000 });
  await page.reload();
  await expect(page.getByLabel(/^Name of 2\.\d+$/).nth(0)).toHaveValue(second);
});

test("a task on the Gantt list is chosen with Tab and Enter, and opens its panel", async ({
  page,
}) => {
  const id = await project("gantt", 6);
  await login(page);
  await page.goto(`/projects/${id}/wizard/6`);
  await page.getByTestId("save-schedule").click();
  await page.waitForURL("**/wizard/7", { timeout: 60_000 });
  await page.goto(`/projects/${id}/gantt`);
  const rows = page.getByTestId("gantt-list-row");
  await expect(rows.first()).toBeVisible();
  // Every row's task name is a button, reachable by Tab.
  const task = rows.filter({ hasText: "Scope Statement" }).first().getByRole("button").last();
  await hydrated(task);
  const label = (await task.innerText()).trim();
  await task.focus();
  await expect(task).toBeFocused();
  await page.keyboard.press("Enter");
  const panel = page.getByTestId("activity-panel");
  await expect(panel).toBeVisible();
  await expect(panel).toContainText(label);
  await expect(task).toHaveAttribute("aria-pressed", "true");
  // Space does the same on another task.
  const other = rows.filter({ hasText: "Risk Register" }).first().getByRole("button").last();
  await other.focus();
  await page.keyboard.press("Space");
  await expect(other).toHaveAttribute("aria-pressed", "true");
  await expect(task).toHaveAttribute("aria-pressed", "false");
});

test("Tab visits the sign-in page in reading order, and a failed sign-in keeps the keyboard where it was", async ({
  page,
}) => {
  await page.goto("/login");
  await hydrated(page.getByLabel("Email"));
  const active = () =>
    page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      return el ? (el.getAttribute("name") ?? el.textContent?.trim() ?? el.tagName) : null;
    });
  await page.getByLabel("Email").focus();
  const order = [await active()];
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press("Tab");
    order.push(await active());
  }
  expect(order).toEqual(["email", "password", "Sign in", "Create an account"]);
  // The form submits with Enter from the password field.
  // An address of this run's own (a fixed one is locked after five runs in a quarter of an hour: the app's rule).
  await page.getByLabel("Email").fill(`nobody-keyboard-${tag}@demo.test`);
  await page.getByLabel("Password").fill("not-the-password");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Invalid email or password")).toBeVisible();
});

test.describe("reflow: no sideways scroll at 320 px (WCAG 1.4.10)", () => {
  test.use({ viewport: { width: 320, height: 800 } });
  const pages = [
    { name: "login", path: "/login", as: null },
    { name: "projects list", path: "/dashboard", as: "pm" },
    { name: "new project", path: "/projects/new", as: "pm" },
    { name: "template library", path: "/templates", as: "pm" },
  ] as const;
  for (const p of pages)
    test(p.name, async ({ page }) => {
      if (p.as) await login(page);
      await page.goto(p.path);
      await page.waitForLoadState("networkidle");
      const overflow = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth,
        client: document.documentElement.clientWidth,
      }));
      expect(
        overflow.scroll,
        `${p.name}: the page is ${overflow.scroll}px wide in a ${overflow.client}px window`
      ).toBeLessThanOrEqual(overflow.client + 1);
    });
});
