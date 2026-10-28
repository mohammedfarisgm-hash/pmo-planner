import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";
import { renumber } from "@/lib/plan/ops";
import { ensureStandardItems } from "@/lib/plan/standard";
import { templatePlan } from "@/lib/plan/templates";

/**
 * Phase 5 in a real browser: the timeline step, the schedule with its Gantt chart, the
 * feasibility warning and its options, and gate approvers. Needs the demo seed. Plans are
 * written straight to the database, so each test starts where Phase 5 starts and does not
 * depend on AI generation.
 */
const prisma = new PrismaClient();
const tag = Date.now();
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

/** Writes the built-in event plan, with PMBOK items and gates, into a project (same shape the wizard saves). */
async function seedPlan(projectId: string) {
  const plan = renumber(ensureStandardItems(templatePlan("EVENT_CONFERENCE")));
  const ws = new Map<string, string>();
  for (const [i, w] of plan.workstreams.entries()) {
    const c = await prisma.workstream.create({
      data: { projectId, name: w.name, description: w.description || null, order: i },
    });
    ws.set(w.id, c.id);
  }
  const ids = new Map<string, string>();
  for (const [i, a] of plan.activities.entries()) {
    const c = await prisma.activity.create({
      data: {
        projectId,
        workstreamId: ws.get(a.workstreamId)!,
        wbsCode: a.wbsCode,
        name: a.name,
        description: a.description || null,
        deliverable: a.deliverable || null,
        processGroup: a.processGroup,
        durationO: a.durationO,
        durationM: a.durationM,
        durationP: a.durationP,
        effortHours: a.effortHours,
        ownerRole: a.ownerRole || null,
        isMilestone: a.isMilestone,
        isGate: a.isGate,
        standardKey: a.standardKey,
        order: i,
      },
    });
    ids.set(a.id, c.id);
  }
  for (const a of plan.activities)
    if (a.parentId)
      await prisma.activity.update({
        where: { id: ids.get(a.id)! },
        data: { parentId: ids.get(a.parentId)! },
      });
  await prisma.dependency.createMany({
    data: plan.activities.flatMap((a) =>
      a.dependencies.map((d) => ({
        projectId,
        successorId: ids.get(a.id)!,
        predecessorId: ids.get(d.predecessorId)!,
        type: d.type,
        lagDays: d.lagDays,
      }))
    ),
  });
  return plan.activities.length;
}

async function project(
  label: string,
  opts: {
    dates?: [string, string] | null;
    step?: number;
    status?: "PLANNING" | "BASELINED";
    stakeholders?: boolean;
  } = {}
) {
  const owner = await prisma.user.findUniqueOrThrow({ where: { email: "pm@demo.test" } });
  const name = `E2E Schedule ${label} ${tag}`;
  projectNames.push(name);
  const dates = opts.dates === undefined ? ["2027-03-07", "2027-12-30"] : opts.dates;
  const p = await prisma.project.create({
    data: {
      organizationId: owner.organizationId!,
      ownerId: owner.id,
      name,
      description: "A two-day company conference for 300 employees.",
      type: "EVENT_CONFERENCE",
      scale: "MEDIUM",
      status: opts.status ?? "PLANNING",
      wizardStep: opts.step ?? 6,
      startDate: dates ? new Date(`${dates[0]}T00:00:00Z`) : null,
      finishDate: dates ? new Date(`${dates[1]}T00:00:00Z`) : null,
    },
  });
  await prisma.projectMember.create({ data: { projectId: p.id, userId: owner.id, role: "OWNER" } });
  const count = await seedPlan(p.id);
  if (opts.stakeholders !== false)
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
      ],
    });
  return { id: p.id, name, activities: count };
}

const weekdayOf = (d: Date | null) => (d ? d.getUTCDay() : -1);

test("Step 5: dates, calendar, live working-day count, warnings, blackout dates, and Next", async ({
  page,
}) => {
  const { id } = await project("timeline", { dates: null, step: 5 });
  await login(page, "pm@demo.test");
  await page.goto(`/projects/${id}/wizard/5`);

  await expect(page.getByTestId("calendar-weekend")).toContainText("Fri and Sat");
  await expect(page.getByRole("button", { name: "Next: schedule" })).toBeDisabled(); // no dates yet

  // Sunday 7 March to Thursday 18 March: two full working weeks.
  await page.getByLabel("Start date").fill("2027-03-07");
  await page.getByLabel("Finish date").fill("2027-03-18");
  await expect(page.getByTestId("timeline-summary")).toContainText("10 working days");
  await expect(page.getByTestId("timeline-summary")).toContainText("12 calendar days");
  await expect(page.getByRole("button", { name: "Next: schedule" })).toBeEnabled();

  // A Friday start is not a working day: the page says where work really begins.
  await page.getByLabel("Start date").fill("2027-03-12");
  await expect(page.getByTestId("timeline-summary")).toContainText(
    "is not a working day, so work will begin on Sun, 14 Mar 2027"
  );
  // A finish before the start is an error and blocks Next.
  await page.getByLabel("Start date").fill("2027-03-20");
  await expect(page.getByTestId("timeline-summary").getByRole("alert")).toContainText(
    "finish date must be on or after"
  );
  await expect(page.getByRole("button", { name: "Next: schedule" })).toBeDisabled();
  await page.getByLabel("Start date").fill("2027-03-07");

  // A project blackout removes a working day from the window and can be removed again.
  await page.getByLabel("Blackout date", { exact: true }).fill("2027-03-10");
  await page.getByLabel("Blackout reason", { exact: true }).fill("Venue closed");
  await page.getByRole("button", { name: "Add blackout" }).click();
  await expect(page.getByTestId("project-blackouts")).toContainText("Venue closed");
  await expect(page.getByTestId("timeline-summary")).toContainText("9 working days");
  await expect(page.getByTestId("timeline-summary")).toContainText(
    "skipping 1 holiday or blackout day"
  );
  await page.getByRole("button", { name: "Remove blackout Venue closed" }).click();
  await expect(page.getByTestId("project-blackouts")).not.toContainText("Venue closed");
  await expect(page.getByTestId("timeline-summary")).toContainText("10 working days");

  // Estimates and buffer: an out-of-range buffer blocks Next.
  await page.getByLabel("PERT expected durations").check();
  await page.getByLabel(/Project buffer/).fill("60");
  await expect(page.getByRole("button", { name: "Next: schedule" })).toBeDisabled();
  await page.getByLabel(/Project buffer/).fill("15");
  await expect(page.getByText("Draft saved")).toBeVisible({ timeout: 10_000 });

  // Everything persisted.
  await page.reload();
  await expect(page.getByLabel("Start date")).toHaveValue("2027-03-07");
  await expect(page.getByLabel("Finish date")).toHaveValue("2027-03-18");
  await expect(page.getByLabel("PERT expected durations")).toBeChecked();
  await expect(page.getByLabel(/Project buffer/)).toHaveValue("15");

  await page.getByRole("button", { name: "Next: schedule" }).click();
  await page.waitForURL("**/wizard/6");
});

test("Step 6: the Gantt chart renders, and nothing is on a Friday or Saturday", async ({
  page,
}) => {
  const { id, activities } = await project("gantt");
  await login(page, "pm@demo.test");
  await page.goto(`/projects/${id}/wizard/6`);

  await expect(page.getByTestId("schedule-summary")).toBeVisible();
  await expect(page.getByTestId("feasibility-warning")).toHaveCount(0);
  const chart = page.getByTestId("gantt");
  await expect(chart).toBeVisible();
  await expect(page.getByTestId("gantt-list-row").first()).toBeVisible();
  // One row per activity, plus a row per workstream.
  expect(Number(await chart.getAttribute("data-task-count"))).toBeGreaterThan(activities);
  await expect(chart.locator("svg").first()).toBeVisible();
  await expect(chart.locator("svg rect").first()).toBeAttached();

  // The browser-level proof: read every Start and Finish cell on screen. None is a Friday or a Saturday.
  const cells = await page
    .getByTestId("gantt-list-row")
    .evaluateAll((rows) =>
      rows.flatMap((r) => [r.children[1]?.textContent ?? "", r.children[2]?.textContent ?? ""])
    );
  expect(cells.length).toBeGreaterThan(40);
  for (const c of cells) expect(c, c).toMatch(/^(Sun|Mon|Tue|Wed|Thu) \d{2} [A-Z][a-z]{2}$/);

  // Zoom.
  for (const z of ["Day", "Month", "Week"] as const) {
    await page.getByRole("button", { name: z, exact: true }).click();
    await expect(chart).toHaveAttribute("data-zoom", z.toLowerCase());
  }
  await expect(chart.locator("svg").first()).toBeVisible();

  // Groups can be collapsed.
  const rowsBefore = await page.getByTestId("gantt-list-row").count();
  await page
    .getByRole("button", { name: /^Collapse / })
    .first()
    .click();
  expect(await page.getByTestId("gantt-list-row").count()).toBeLessThan(rowsBefore);

  // The legend names critical path, gates and milestones.
  await expect(page.getByRole("list", { name: "Legend" })).toContainText("Critical path");
  await expect(page.getByRole("list", { name: "Legend" })).toContainText("Approval gate");
});

test("Step 6: approval gates get approvers from the stakeholders; saving stores the schedule", async ({
  page,
}) => {
  const { id, activities } = await project("approvers");
  await login(page, "pm@demo.test");
  await page.goto(`/projects/${id}/wizard/6`);

  const gates = page.getByTestId("gate-row");
  await expect(gates).toHaveCount(4);
  // Suggested approvers are pre-selected (and marked "suggested") until saved.
  for (let i = 0; i < 4; i++) await expect(gates.nth(i).locator("select")).not.toHaveValue("");
  await expect(gates.nth(0)).toContainText("suggested");

  await page
    .getByLabel("Approver for Go-Live Approval")
    .selectOption({ label: "Steering Committee" });
  await expect(page.getByLabel("Approver for Go-Live Approval")).toHaveValue(
    (
      await prisma.stakeholder.findFirstOrThrow({
        where: { projectId: id, name: "Steering Committee" },
      })
    ).id
  );
  await page.reload();
  await expect(
    page.getByLabel("Approver for Go-Live Approval").locator("option:checked")
  ).toHaveText("Steering Committee");

  // Saving writes planned dates onto every activity and moves on to the next step.
  await page.getByTestId("save-schedule").click();
  await page.waitForURL("**/wizard/7");
  const rows = await prisma.activity.findMany({ where: { projectId: id } });
  expect(rows).toHaveLength(activities);
  for (const r of rows) {
    expect(r.plannedStart && r.plannedFinish, r.name).toBeTruthy();
    expect([5, 6], `${r.name} starts on a weekend day`).not.toContain(weekdayOf(r.plannedStart));
    expect([5, 6], `${r.name} finishes on a weekend day`).not.toContain(weekdayOf(r.plannedFinish));
  }
  expect(rows.some((r) => r.isCritical)).toBe(true);
});

test("Step 6: a project blackout date is never used", async ({ page }) => {
  const { id } = await project("blackout");
  const cal = await prisma.calendar.findFirstOrThrow({
    where: { organization: { users: { some: { email: "pm@demo.test" } } } },
  });
  await prisma.holiday.create({
    data: {
      calendarId: cal.id,
      projectId: id,
      name: "Venue closed",
      date: new Date("2027-03-16T00:00:00Z"),
      isBlackout: true,
    },
  });
  await login(page, "pm@demo.test");
  await page.goto(`/projects/${id}/wizard/6`);
  await expect(page.getByTestId("gantt-list-row").first()).toBeVisible();
  const cells = await page
    .getByTestId("gantt-list-row")
    .evaluateAll((rows) =>
      rows.flatMap((r) => [r.children[1]?.textContent ?? "", r.children[2]?.textContent ?? ""])
    );
  expect(cells.length).toBeGreaterThan(40);
  for (const c of cells) expect(c).not.toBe("Tue 16 Mar");
  await expect(page.getByText(/holiday or blackout date/)).toBeVisible();
});

test("Step 6: a window that is too short shows the feasibility warning and every option with its effect", async ({
  page,
}) => {
  const { id } = await project("tight", { dates: ["2027-03-07", "2027-03-25"] });
  await login(page, "pm@demo.test");
  await page.goto(`/projects/${id}/wizard/6`);

  const warning = page.getByTestId("feasibility-warning");
  await expect(warning).toBeVisible();
  await expect(warning).toContainText(/This scope needs ~\d+ working days; your window has 15/);
  await expect(warning).toContainText("after Thu, 25 Mar 2027");
  for (const o of ["extend", "parallelize", "resources", "remove_buffer"]) {
    await expect(page.getByTestId(`option-${o}`), o).toBeVisible();
    await expect(page.getByTestId(`option-${o}-preview`), o).not.toBeEmpty();
    await expect(page.getByTestId(`option-${o}`)).toContainText("Risk:");
  }
  await expect(page.getByTestId("conflicts")).toContainText("negative float");
  await expect(page.getByRole("button", { name: "Save anyway and continue" })).toBeVisible();

  // Previewing changes nothing: the project is untouched until an option is applied.
  expect(
    (await prisma.project.findUniqueOrThrow({ where: { id } })).finishDate
      ?.toISOString()
      .slice(0, 10)
  ).toBe("2027-03-25");
});

test("Step 6: applying 'extend the finish date' resolves the warning and updates the project", async ({
  page,
}) => {
  const { id } = await project("extend", { dates: ["2027-03-07", "2027-03-25"] });
  await login(page, "pm@demo.test");
  await page.goto(`/projects/${id}/wizard/6`);
  await expect(page.getByTestId("feasibility-warning")).toBeVisible();
  await page
    .getByTestId("option-extend")
    .getByRole("button", { name: "Apply this option" })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "Applied: Extend the finish date" })
  ).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("feasibility-warning")).toHaveCount(0);
  await expect(page.getByTestId("schedule-summary")).toContainText("Slack");
  const finish = (await prisma.project.findUniqueOrThrow({ where: { id } }))
    .finishDate!.toISOString()
    .slice(0, 10);
  expect(finish > "2027-03-25").toBe(true);
  // It was saved as well as applied.
  expect(
    (await prisma.activity.findFirstOrThrow({ where: { projectId: id } })).plannedStart
  ).not.toBeNull();
});

test("Step 6: 'add resources' and 'increase parallelization' change the plan by exactly what was previewed", async ({
  page,
}) => {
  const { id } = await project("resources", { dates: ["2027-03-07", "2027-03-25"] });
  await login(page, "pm@demo.test");
  await page.goto(`/projects/${id}/wizard/6`);
  const before = await prisma.activity.findMany({ where: { projectId: id } });
  const opt = page.getByTestId("option-resources");
  const checks = opt.getByRole("checkbox");
  const n = await checks.count();
  expect(n).toBeGreaterThan(1);
  // Untick all but the first change: only one task is shortened.
  for (let i = 1; i < n; i++) await checks.nth(i).uncheck();
  await opt.getByRole("button", { name: /^Apply 1 selected change$/ }).click();
  await expect(page.getByRole("status").filter({ hasText: "Applied: Add resources" })).toBeVisible({
    timeout: 20_000,
  });
  const after = await prisma.activity.findMany({ where: { projectId: id } });
  const shorter = after.filter(
    (a) => Number(a.durationM) < Number(before.find((b) => b.id === a.id)!.durationM)
  );
  expect(shorter).toHaveLength(1);

  await page
    .getByTestId("option-parallelize")
    .getByRole("button", { name: "Apply this option" })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "Applied: Increase parallelization" })
  ).toBeVisible({ timeout: 20_000 });
  expect(await prisma.dependency.count({ where: { projectId: id, type: "SS" } })).toBeGreaterThan(
    0
  );
});

test("Step 6: reducing scope needs a confirmation and never removes a PMBOK item", async ({
  page,
}) => {
  const { id, activities } = await project("defer", { dates: ["2027-03-07", "2027-03-25"] });
  await login(page, "pm@demo.test");
  await page.goto(`/projects/${id}/wizard/6`);
  const opt = page.getByTestId("option-defer");
  if ((await opt.count()) === 0)
    test.skip(true, "this plan's critical path has nothing deferrable");
  await opt.getByRole("button", { name: "Apply this option" }).click();
  const confirm = opt.getByRole("button", { name: /^Confirm: delete \d+ activit/ });
  await expect(confirm).toBeVisible();
  // Cancelling deletes nothing.
  await opt.getByRole("button", { name: "Cancel" }).click();
  await expect(opt.getByRole("button", { name: "Apply this option" })).toBeVisible();
  expect(await prisma.activity.count({ where: { projectId: id } })).toBe(activities);
  // Confirming deletes only what was listed, and every PMBOK item and gate survives.
  const standardBefore = await prisma.activity.count({
    where: { projectId: id, standardKey: { not: null } },
  });
  await opt.getByRole("button", { name: "Apply this option" }).click();
  await confirm.click();
  await expect(page.getByRole("status").filter({ hasText: "Applied: Reduce scope" })).toBeVisible({
    timeout: 20_000,
  });
  expect(await prisma.activity.count({ where: { projectId: id } })).toBeLessThan(activities);
  expect(
    await prisma.activity.count({ where: { projectId: id, standardKey: { not: null } } })
  ).toBe(standardBefore);
});

test("Step 6 without dates explains what is missing and links to the timeline", async ({
  page,
}) => {
  const { id } = await project("nodates", { dates: null });
  await login(page, "pm@demo.test");
  await page.goto(`/projects/${id}/wizard/6`);
  await expect(page.getByTestId("schedule-not-ready")).toContainText("start and finish dates");
  await page.getByText("Go to the timeline").click();
  await page.waitForURL("**/wizard/5");
});

test("a baselined project's schedule is read-only", async ({ page }) => {
  const { id } = await project("baselined", {
    dates: ["2027-03-07", "2027-03-25"],
    status: "BASELINED",
  });
  await login(page, "pm@demo.test");
  await page.goto(`/projects/${id}/wizard/6`);
  await expect(page.getByTestId("feasibility-warning")).toBeVisible();
  await expect(page.getByRole("button", { name: "Apply this option" })).toHaveCount(0);
  await expect(page.getByTestId("save-schedule")).toBeDisabled();
  await expect(page.getByLabel("Approver for Go-Live Approval")).toBeDisabled();
  await page.goto(`/projects/${id}/wizard/5`);
  await expect(page.getByLabel("Start date")).toBeDisabled();
});
