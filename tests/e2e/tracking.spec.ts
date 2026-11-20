import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { seedPlan } from "../helpers/seed-plan";
import { backdate } from "../helpers/backdate";
import { uniqueTag } from "../helpers/unique-tag";

// A plan that has fallen behind needs a baseline that is older than the fixed clock (see tests/helpers/backdate.ts).
const WEEKS_AGO = 35;

/**
 * Phase 7 in a real browser: Approve & Baseline (what blocks it, the written reason for a missed finish),
 * progress tracking, the dashboard, the re-plan diff, drag-to-reschedule with its confirmation, and
 * re-baselining. The dev server runs with APP_FIXED_TODAY=2027-04-12 (see playwright.config.ts), so
 * overdue lists, the SPI, RAG and the Gantt today marker are the same on every run. Plans are written
 * straight to the database; AI is the Mock provider.
 */
const prisma = new PrismaClient();
const tag = uniqueTag();
const projectNames: string[] = [];
const TODAY = "2027-04-12";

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

async function project(
  label: string,
  opts: {
    finish?: string;
    governance?: boolean;
    member?: boolean;
    type?: "EVENT_CONFERENCE" | "PRODUCT_LAUNCH";
  } = {}
) {
  const owner = await prisma.user.findUniqueOrThrow({ where: { email: "pm@demo.test" } });
  const name = `E2E Tracking ${label} ${tag}`;
  projectNames.push(name);
  const p = await prisma.project.create({
    data: {
      organizationId: owner.organizationId!,
      ownerId: owner.id,
      name,
      description: "A two-day company conference for 300 employees.",
      // Not an event type: a plain finish date baselines as it always did (an event needs event dates, see below).
      type: opts.type ?? "PRODUCT_LAUNCH",
      scale: "MEDIUM",
      status: "PLANNING",
      wizardStep: 7,
      startDate: new Date("2027-03-07T00:00:00Z"),
      finishDate: new Date(`${opts.finish ?? "2028-12-30"}T00:00:00Z`),
    },
  });
  await prisma.projectMember.create({ data: { projectId: p.id, userId: owner.id, role: "OWNER" } });
  if (opts.member) {
    const m = await prisma.user.findUniqueOrThrow({ where: { email: "member@demo.test" } });
    await prisma.projectMember.create({
      data: { projectId: p.id, userId: m.id, role: "CONTRIBUTOR" },
    });
    // A project Viewer as well: they read the project, and work is never given to them (slice B2).
    const v = await prisma.user.findUniqueOrThrow({ where: { email: "viewer@demo.test" } });
    await prisma.projectMember.create({ data: { projectId: p.id, userId: v.id, role: "VIEWER" } });
  }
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
        name: "Venue Manager",
        roleTitle: "Venue",
        power: 3,
        interest: 4,
        attitude: "NEUTRAL" as const,
      },
    ],
  });
  if (opts.governance) await seedGovernance(p.id);
  return { id: p.id, name };
}

/** A complete RACI and an approver on every gate, so nothing but the schedule can block the baseline. */
async function seedGovernance(projectId: string) {
  const [sponsor, venue] = await prisma.stakeholder.findMany({
    where: { projectId },
    orderBy: { createdAt: "asc" },
  });
  const acts = await prisma.activity.findMany({ where: { projectId } });
  const parents = new Set(acts.map((a) => a.parentId).filter(Boolean));
  const leaves = acts.filter((a) => !parents.has(a.id));
  await prisma.raciAssignment.createMany({
    data: leaves.flatMap((a) => [
      { projectId, activityId: a.id, stakeholderId: sponsor.id, role: "ACCOUNTABLE" as const },
      { projectId, activityId: a.id, stakeholderId: venue.id, role: "RESPONSIBLE" as const },
    ]),
  });
  await prisma.activity.updateMany({
    where: { projectId, isGate: true },
    data: { approverStakeholderId: sponsor.id },
  });
}

async function openGatesTab(page: Page, id: string) {
  await page.goto(`/projects/${id}/wizard/7`);
  await page.getByRole("tab", { name: /Milestones and gates/ }).click();
}

async function approveThroughTheUi(page: Page, id: string) {
  await openGatesTab(page, id);
  await expect(page.getByTestId("blocker")).toHaveCount(0);
  await page.getByTestId("approve-button").click();
  await page.getByRole("button", { name: "Yes, set the baseline" }).click();
  await page.waitForURL(`**/projects/${id}`);
}

/** The first leaf task that has no predecessors / that has some, ignoring the given ids. */
async function leafTask(projectId: string, withDeps: boolean, not: string[] = []) {
  const acts = await prisma.activity.findMany({
    where: { projectId, isMilestone: false, isGate: false },
    include: { predecessors: true },
    orderBy: [{ order: "asc" }],
  });
  const parents = new Set(acts.map((a) => a.parentId).filter(Boolean));
  const found = acts.find(
    (a) => !parents.has(a.id) && !not.includes(a.id) && a.predecessors.length > 0 === withDeps
  );
  if (!found) throw new Error("no such task");
  return found;
}

// The library's own class name for a bar's background rectangle (gantt-task-react 0.3.9).
const BAR_BG = "svg rect._31ERP";

/** Drags the bar that sits on the same row as the activity's entry in the list beside the chart. */
async function dragBar(page: Page, taskId: string, wantedDx: number) {
  let dx = wantedDx;
  const row = page.locator(`[data-testid="gantt-list-row"][data-task-id="${taskId}"]`);
  await row.scrollIntoViewIfNeeded();
  const rowBox = (await row.boundingBox())!;
  const rowY = rowBox.y + rowBox.height / 2;
  const bars = page.locator(BAR_BG);
  const n = await bars.count();
  let bar = null;
  for (let i = 0; i < n && !bar; i++) {
    const box = await bars.nth(i).boundingBox();
    if (box && Math.abs(box.y + box.height / 2 - rowY) < 8) bar = bars.nth(i);
  }
  expect(bar, "the activity's bar is in the chart").not.toBeNull();
  // Bring the bar to the middle of the chart so there is room to drag either way, and keep the pointer
  // inside the chart: the library only hears the mouse-up over its own drawing, not over the list.
  await bar!.evaluate((el) => el.scrollIntoView({ block: "nearest", inline: "center" }));
  const box = (await bar!.boundingBox())!;
  const drawing = (await bar!.locator("xpath=ancestor::*[local-name()='svg'][1]").boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const left = Math.max(drawing.x, rowBox.x + rowBox.width) + 20;
  dx = Math.min(Math.max(dx, left - x), drawing.x + drawing.width - 20 - x);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y, { steps: 6 });
  await page.mouse.move(x + dx, y, { steps: 6 });
  await page.mouse.up();
}

test("Approve & Baseline lists what to fix, then baselines once it is fixed", async ({ page }) => {
  const { id } = await project("approve");
  await login(page, "pm@demo.test");
  await openGatesTab(page, id);

  // Nothing is set up yet: the RACI is empty and no gate has an approver.
  await expect(page.locator('[data-testid="blocker"][data-kind="RACI"]').first()).toBeVisible();
  await expect(
    page.locator('[data-testid="blocker"][data-kind="GATE_APPROVER"]').first()
  ).toBeVisible();
  await expect(page.getByTestId("approve-button")).toBeDisabled();
  await expect(page.getByTestId("approve-panel")).toContainText("to fix before you can baseline");

  // Fix the RACI in its own tab; the list updates when this tab is shown again.
  await page.getByRole("tab", { name: /RACI matrix/ }).click();
  await page.getByRole("button", { name: "Generate RACI matrix" }).click();
  // The empty grid is on the page before anything is generated: wait for the result (a valid matrix), not for the grid.
  await expect(
    page.getByText("Every activity has one Accountable and at least one Responsible person.")
  ).toBeVisible({ timeout: 60_000 });
  await page.getByRole("tab", { name: /Milestones and gates/ }).click();
  await expect(page.locator('[data-testid="blocker"][data-kind="RACI"]')).toHaveCount(0, {
    timeout: 20_000,
  });
  await expect(
    page.locator('[data-testid="blocker"][data-kind="GATE_APPROVER"]').first()
  ).toBeVisible();
  await expect(page.getByTestId("approve-button")).toBeDisabled();

  // Gate approvers: accept the suggestions.
  await page.getByRole("button", { name: /Use the suggested approvers/ }).click();
  await expect(page.getByTestId("blocker")).toHaveCount(0);
  await expect(page.getByTestId("approve-panel")).toContainText("Nothing is blocking the baseline");
  await expect(page.getByTestId("approve-button")).toBeEnabled();

  await page.getByTestId("approve-button").click();
  await expect(
    page.getByRole("alert").filter({ hasText: "locks baseline version 1" })
  ).toBeVisible();
  await page.getByRole("button", { name: "Yes, set the baseline" }).click();
  await page.waitForURL(`**/projects/${id}`);
  await expect(page.getByTestId("project-status")).toHaveText("Baselined");
  await expect(page.getByTestId("baseline-finish")).toContainText("version 1");
  expect(await prisma.baseline.count({ where: { projectId: id } })).toBe(1);
});

test("an event project with no event dates cannot be baselined, and the empty register and plan are warnings", async ({
  page,
}) => {
  const { id } = await project("event-no-dates", { type: "EVENT_CONFERENCE", governance: true });
  await login(page, "pm@demo.test");
  await openGatesTab(page, id);
  const panel = page.getByTestId("approve-panel");
  await expect(page.locator('[data-testid="blocker"][data-kind="NO_EVENT_DATES"]')).toContainText(
    "Set your event dates"
  );
  await expect(page.getByTestId("approve-button")).toBeDisabled();
  // Warnings, not blockers: they are listed but never stop anything.
  const warnings = page.getByTestId("warning-list");
  await expect(warnings).toContainText("risk register is empty");
  await expect(warnings).toContainText("communication plan is empty");
  await expect(warnings).toContainText("no budget");
  await expect(warnings).toContainText("no deliverables");
  await expect(panel).toContainText("do not stop the baseline");

  // The link goes to the timeline step, which asks for the dates.
  await page
    .locator('[data-testid="blocker"][data-kind="NO_EVENT_DATES"]')
    .getByRole("link", { name: /Fix in the timeline/ })
    .click();
  await page.waitForURL("**/wizard/5");
  await expect(page.getByTestId("set-dates-prompt")).toContainText("Set your event dates");
  await page.getByLabel("Event start date").fill("2028-03-02");
  await page.getByLabel("Event finish date").fill("2028-03-03");
  await expect(page.getByText("Draft saved")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId("set-dates-prompt")).toHaveCount(0);
  await page.goto(`/projects/${id}/wizard/7`);
  await page.getByRole("tab", { name: /Milestones and gates/ }).click();
  await expect(page.locator('[data-testid="blocker"][data-kind="NO_EVENT_DATES"]')).toHaveCount(0);
});

test("a missed finish date needs a written reason, which is kept in the baseline", async ({
  page,
}) => {
  const { id } = await project("late", { finish: "2027-03-25", governance: true });
  await login(page, "pm@demo.test");
  await openGatesTab(page, id);
  await expect(page.getByTestId("blocker")).toHaveCount(0); // only the finish date is the problem
  await expect(page.getByTestId("acknowledgement")).toContainText("The finish date is missed");
  await expect(page.getByTestId("approve-button")).toBeDisabled();

  await page.getByLabel("Why is this acceptable?").fill("too short");
  await expect(page.getByTestId("approve-button")).toBeDisabled();
  const reason = "The sponsor accepts a later finish because the venue is booked until then.";
  await page.getByLabel("Why is this acceptable?").fill(reason);
  await expect(page.getByTestId("approve-button")).toBeEnabled();
  await page.getByTestId("approve-button").click();
  await page.getByRole("button", { name: "Yes, set the baseline" }).click();
  await page.waitForURL(`**/projects/${id}`);

  await page.goto(`/projects/${id}/history`);
  await expect(page.getByTestId("baseline-acknowledgement")).toContainText(reason);
  await expect(page.getByTestId("baseline-acknowledgement")).toContainText("missed by");
  const row = await prisma.auditLog.findFirst({
    where: { entityType: "BaselineAcknowledgement", entityId: id },
  });
  expect(JSON.stringify(row?.after)).toContain(reason);
});

test("tracking: progress, the dashboard, the re-plan diff, drag with confirmation, and a re-baseline", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const { id } = await project("track", { governance: true });
  await login(page, "pm@demo.test");
  await approveThroughTheUi(page, id);
  // ---- The contingency line: what the baseline set aside and what is left. Nothing has slipped yet: all of it is left.
  const line = page.getByTestId("contingency-line");
  await expect(line).toContainText("of contingency set aside");
  const said = (await line.innerText()).match(
    /^(\d+) working days? of contingency set aside, (\d+) left\. Set aside as \d+% of the /
  );
  expect(said, await line.innerText()).not.toBeNull();
  expect(said![2]).toBe(said![1]);
  const setAside = Number(said![1]);
  // ---- Once baselined, the timeline step can only be read: where the contingency is held cannot be changed any more.
  await page.goto(`/projects/${id}/wizard/5`);
  for (const radio of await page.getByTestId("contingency-rule").getByRole("radio").all())
    await expect(radio).toBeDisabled();
  expect(await page.getByTestId("contingency-rule").getByRole("radio").count()).toBe(2);
  await page.goto(`/projects/${id}`);
  // The baseline was set five weeks before the fixed clock: nothing is done, so the plan is behind.
  await backdate(prisma, id, WEEKS_AGO);
  await page.reload();
  // What was set aside is the baseline's and does not change; what is left can only be that much or less.
  const later = (await line.innerText()).match(
    /^(\d+) working days? of contingency set aside, (?:(\d+)|none) left\./
  );
  expect(later, await line.innerText()).not.toBeNull();
  expect(Number(later![1])).toBe(setAside);
  expect(Number(later![2] ?? 0)).toBeLessThanOrEqual(setAside);

  // ---- Dashboard: "today" is the fixed clock, nothing is done, so the plan is behind.
  await expect(page.getByTestId("project-status")).toHaveText("Baselined");
  await expect(page.getByTestId("rag")).toHaveAttribute("data-rag", "RED");
  await expect(page.getByTestId("stat-complete")).toContainText("0%");
  await expect(page.getByTestId("stat-spi")).toContainText("0.00");
  await expect(page.getByTestId("overdue")).toBeVisible();
  await expect(page.getByTestId("replan-banner")).toBeVisible();
  await expect(page.getByTestId("stream-progress").locator("li").first()).toBeVisible();

  // ---- Progress: report work, then accept the re-plan the facts imply.
  const worked = await leafTask(id, false);
  await page.goto(`/projects/${id}/progress`);
  await expect(page.getByTestId("replan-panel")).toContainText("The plan needs updating");
  const row = page.locator(`[data-activity="${worked.id}"]`);
  await row.getByRole("button", { name: "Update", exact: true }).click();
  const form = page.getByTestId("progress-form");
  await form.getByLabel("Status").selectOption("IN_PROGRESS");
  await form.getByLabel("Percent complete").fill("30");
  await form.getByLabel("Comment (optional)").fill("Kick-off meeting held.");
  await form.getByRole("button", { name: "Save progress" }).click();
  await expect(row).toContainText("In progress");
  await expect(row).toContainText("30%");
  await expect
    .poll(async () => (await prisma.project.findUniqueOrThrow({ where: { id } })).status)
    .toBe("EXECUTING");
  await row.getByRole("button", { name: /History for/ }).click();
  await expect(page.getByTestId("progress-history")).toContainText("Kick-off meeting held.");

  // A date in the future is refused with a message.
  await row.getByRole("button", { name: "Update", exact: true }).click();
  await page.getByTestId("progress-form").getByLabel("Actual start").fill("2027-04-20");
  await page.getByTestId("progress-form").getByRole("button", { name: "Save progress" }).click();
  await expect(page.getByTestId("progress-form").getByRole("alert")).toContainText("future");
  await page.getByTestId("progress-form").getByRole("button", { name: "Cancel" }).click();

  const before = await prisma.activity.findMany({
    where: { projectId: id },
    orderBy: { id: "asc" },
  });
  await page.getByRole("button", { name: "Accept the new plan" }).click();
  await expect(page.getByTestId("replan-panel")).toHaveCount(0);
  const after = await prisma.activity.findMany({
    where: { projectId: id },
    orderBy: { id: "asc" },
  });
  expect(
    after.some((a, i) => a.plannedStart!.getTime() !== before[i].plannedStart!.getTime())
  ).toBe(true);
  after.forEach((a, i) => {
    expect(a.baselineStart).toEqual(before[i].baselineStart); // the baseline never moves
    expect(a.baselineFinish).toEqual(before[i].baselineFinish);
  });

  // ---- Gantt: today marker, baseline and actual rows.
  await page.goto(`/projects/${id}/gantt`);
  await expect(page.getByTestId("gantt")).toHaveAttribute("data-today", TODAY);
  await expect(
    page.locator('[data-testid="gantt-list-row"][data-task-id="__today"]')
  ).toContainText(`Today (${TODAY})`);
  const ghosts = page.locator('[data-testid="gantt-list-row"][data-ghost="true"]');
  await expect(ghosts.filter({ hasText: "Baseline v1" }).first()).toBeVisible();
  await expect(ghosts.filter({ hasText: "Actual" }).first()).toBeVisible();
  await page.getByLabel(/Show baseline/).uncheck();
  await expect(ghosts.filter({ hasText: "Baseline" })).toHaveCount(0);
  await page.getByLabel(/Show baseline/).check();
  await page.getByRole("button", { name: "Days" }).click();

  // ---- A drag that would break a link is shown as a conflict and cannot be confirmed.
  const dependent = await leafTask(id, true, [worked.id]);
  await dragBar(page, dependent.id, -400);
  const review = page.getByTestId("reschedule-review");
  await expect(review).toBeVisible();
  await expect(review.locator('[data-kind="dependency_blocked"]')).toBeVisible();
  await expect(review).toHaveAttribute("data-applicable", "false");
  await expect(review.getByRole("button", { name: "Confirm change" })).toBeDisabled();
  await review.getByRole("button", { name: "Cancel" }).click();
  await expect(review).toHaveCount(0);
  expect(
    await prisma.activity.count({ where: { projectId: id, startNoEarlierThan: { not: null } } })
  ).toBe(0);

  // ---- A move later is reviewed (the diff is shown), then confirmed: it becomes a visible constraint.
  const free = await leafTask(id, false, [worked.id]);
  await dragBar(page, free.id, 116);
  await expect(review).toBeVisible();
  await expect(page.getByTestId("reschedule-summary")).toContainText("Move");
  await expect(review).toHaveAttribute("data-applicable", "true");
  await expect(review.getByTestId("change-row").first()).toBeVisible();
  expect(
    await prisma.activity.count({ where: { projectId: id, startNoEarlierThan: { not: null } } })
  ).toBe(0); // not yet
  await review.getByRole("button", { name: "Confirm change" }).click();
  await expect(review).toHaveCount(0);
  await expect
    .poll(() =>
      prisma.activity.count({ where: { projectId: id, startNoEarlierThan: { not: null } } })
    )
    .toBe(1);
  const pinned = await prisma.activity.findFirstOrThrow({
    where: { projectId: id, startNoEarlierThan: { not: null } },
  });
  expect(pinned.startNoEarlierThan!.getUTCDay()).not.toBe(5); // never a Friday
  expect(pinned.startNoEarlierThan!.getUTCDay()).not.toBe(6); // never a Saturday

  // ---- The constraint is visible in the activity editor, and removable (through the same review).
  await page.locator(`[data-testid="gantt-list-row"][data-task-id="${pinned.id}"]`).click();
  const panel = page.getByTestId("activity-panel");
  await expect(panel.getByLabel("Start no earlier than")).toHaveValue(
    pinned.startNoEarlierThan!.toISOString().slice(0, 10)
  );
  await panel.getByRole("button", { name: "Remove constraint" }).click();
  await expect(page.getByTestId("reschedule-summary")).toContainText("Remove the start constraint");
  await review.getByRole("button", { name: "Confirm change" }).click();
  await expect(review).toHaveCount(0);
  await expect
    .poll(() =>
      prisma.activity.count({ where: { projectId: id, startNoEarlierThan: { not: null } } })
    )
    .toBe(0);

  // ---- Re-baseline: needs a reason; version 1 is kept.
  await page.goto(`/projects/${id}/history`);
  await expect(page.getByTestId("rebaseline-button")).toBeDisabled();
  await page
    .getByLabel("Reason for the new baseline")
    .fill("The sponsor approved the new venue date.");
  await page.getByTestId("rebaseline-button").click();
  await page.getByRole("button", { name: "Yes, set the new baseline" }).click();
  const versions = page.getByTestId("baseline-versions").locator("li");
  await expect(versions).toHaveCount(2);
  await expect(versions.first()).toContainText("Version 2");
  await expect(versions.first().getByTestId("baseline-reason")).toContainText(
    "The sponsor approved the new venue date."
  );
  await expect(versions.last()).toContainText("The first baseline");
  expect(await prisma.baseline.count({ where: { projectId: id } })).toBe(2);
});

async function asMember(browser: Browser) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await login(page, "member@demo.test");
  return { ctx, page };
}

test("a team member sees and updates only the work assigned to them", async ({ page, browser }) => {
  test.setTimeout(180_000);
  const { id } = await project("member", { governance: true, member: true });
  await login(page, "pm@demo.test");
  await approveThroughTheUi(page, id);
  await backdate(prisma, id, WEEKS_AGO); // the first tasks were due five weeks ago

  const mine = await leafTask(id, false);
  await page.goto(`/projects/${id}/progress`);
  const assignee = page.getByLabel(`Assigned to, ${mine.wbsCode} ${mine.name}`);
  // The project Viewer is not offered: they could never report on the work.
  await expect(assignee).toBeVisible();
  expect(await assignee.locator("option").allTextContents()).not.toContain("Vera Viewer");
  await assignee.selectOption({ label: "Tariq Member" });
  await expect
    .poll(
      async () => (await prisma.activity.findUniqueOrThrow({ where: { id: mine.id } })).assigneeId
    )
    .not.toBeNull();

  const { ctx, page: mp } = await asMember(browser);
  try {
    await mp.goto("/my-tasks");
    await expect(mp.getByTestId("my-overdue")).toContainText(mine.name);
    await mp.goto(`/projects/${id}/progress`);
    // The default view is their own work; they may update it, nothing else.
    await expect(mp.getByTestId("progress-row")).toHaveCount(1);
    await mp.getByRole("button", { name: "All work" }).click();
    expect(await mp.getByTestId("progress-row").count()).toBeGreaterThan(5);
    await expect(mp.getByRole("button", { name: "Update", exact: true })).toHaveCount(1);
    await mp.getByRole("button", { name: "Assigned to me" }).click();
    await mp.getByRole("button", { name: "Update", exact: true }).click();
    await mp.getByTestId("progress-form").getByLabel("Status").selectOption("IN_PROGRESS");
    await mp.getByTestId("progress-form").getByLabel("Percent complete").fill("50");
    await mp.getByTestId("progress-form").getByRole("button", { name: "Save progress" }).click();
    await expect(mp.getByTestId("progress-row")).toContainText("50%");
    // They cannot reschedule or re-baseline: no drag hint, no baseline form.
    await mp.goto(`/projects/${id}/gantt`);
    await expect(mp.getByText("Drag a bar to move it")).toHaveCount(0);
    await mp.goto(`/projects/${id}/history`);
    await expect(mp.getByTestId("rebaseline-panel")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
  const update = await prisma.progressUpdate.findFirst({ where: { activityId: mine.id } });
  expect(update?.percentComplete).toBe(50);
});
