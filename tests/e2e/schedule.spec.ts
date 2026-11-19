import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";
import { seedPlan as seedPlanInto } from "../helpers/seed-plan";
import { SERVER_ROUND_TRIP, gotoReady, hydrated } from "../helpers/e2e-ready";
import { uniqueTag } from "../helpers/unique-tag";

/**
 * Phase 5 in a real browser: the timeline step, the schedule with its Gantt chart, the
 * feasibility warning and its options, and gate approvers. Needs the demo seed. Plans are
 * written straight to the database, so each test starts where Phase 5 starts and does not
 * depend on AI generation.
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
  await gotoReady(page, "/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("Demo1234!");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/dashboard");
}

async function project(
  label: string,
  opts: {
    dates?: [string, string] | null;
    /** [earliest start, event start, event finish]: a project with an event instead of a finish date. */
    event?: [string, string, string];
    step?: number;
    /** The event date may move (offered as a way out). Off by default, as in the app. */
    flexible?: boolean;
    type?: "EVENT_CONFERENCE" | "PRODUCT_LAUNCH";
    status?: "PLANNING" | "BASELINED";
    stakeholders?: boolean;
  } = {}
) {
  const owner = await prisma.user.findUniqueOrThrow({ where: { email: "pm@demo.test" } });
  const name = `E2E Schedule ${label} ${tag}`;
  projectNames.push(name);
  const dates = opts.dates === undefined ? ["2027-04-18", "2027-12-30"] : opts.dates;
  const p = await prisma.project.create({
    data: {
      organizationId: owner.organizationId!,
      ownerId: owner.id,
      name,
      description: "A two-day company conference for 300 employees.",
      type: opts.type ?? "EVENT_CONFERENCE",
      scale: "MEDIUM",
      eventFlexible: !!opts.flexible,
      status: opts.status ?? "PLANNING",
      wizardStep: opts.step ?? 6,
      startDate: opts.event
        ? new Date(`${opts.event[0]}T00:00:00Z`)
        : dates
          ? new Date(`${dates[0]}T00:00:00Z`)
          : null,
      finishDate: opts.event || !dates ? null : new Date(`${dates[1]}T00:00:00Z`),
      eventStartDate: opts.event ? new Date(`${opts.event[1]}T00:00:00Z`) : null,
      eventFinishDate: opts.event ? new Date(`${opts.event[2]}T00:00:00Z`) : null,
    },
  });
  await prisma.projectMember.create({ data: { projectId: p.id, userId: owner.id, role: "OWNER" } });
  const count = await seedPlanInto(prisma, p.id);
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

test("Step 5: earliest start and event dates, calendar, live working-day count, warnings, blackout dates, and Next", async ({
  page,
}) => {
  const { id } = await project("timeline", { dates: null, step: 5 });
  await login(page, "pm@demo.test");
  await gotoReady(page, `/projects/${id}/wizard/5`);
  const earliest = page.getByLabel("Earliest day you can start working on the project");
  const eventStart = page.getByLabel("Event start date");
  const eventFinish = page.getByLabel("Event finish date");

  await expect(page.getByTestId("calendar-weekend")).toContainText("Fri and Sat");
  await expect(page.getByRole("button", { name: "Next: schedule" })).toBeDisabled(); // no dates yet
  // No project finish date is asked for: it follows from the plan and the event.
  await expect(page.getByLabel("Finish date", { exact: true })).toHaveCount(0);

  // Sunday 18 April, event Thursday 29 April to Saturday 1 May: nine working days to prepare.
  await earliest.fill("2027-04-18");
  await eventStart.fill("2027-04-29");
  await eventFinish.fill("2027-05-01");
  await expect(page.getByTestId("timeline-summary")).toContainText("9 working days");
  await expect(page.getByTestId("timeline-summary")).toContainText("11 calendar days");
  await expect(page.getByTestId("timeline-summary")).toContainText("event runs 3 calendar days");
  await expect(page.getByRole("button", { name: "Next: schedule" })).toBeEnabled();

  // A Friday start is not a working day: the page says where work really begins.
  await earliest.fill("2027-04-23");
  await expect(page.getByTestId("timeline-summary")).toContainText(
    "is not a working day, so work will begin on Sun, 25 Apr 2027"
  );
  // An event that starts on a Friday: the work that follows it starts on the next working day.
  await earliest.fill("2027-04-18");
  await eventStart.fill("2027-04-30");
  await expect(page.getByTestId("timeline-summary")).toContainText(
    "work that follows the event starts on Sun, 02 May 2027"
  );
  await eventStart.fill("2027-04-29");
  // An event before the earliest start is an error and blocks Next; so is one that ends before it starts.
  await earliest.fill("2027-05-01");
  await expect(page.getByTestId("timeline-summary").getByRole("alert")).toContainText(
    "cannot start before the earliest day"
  );
  await expect(page.getByRole("button", { name: "Next: schedule" })).toBeDisabled();
  await earliest.fill("2027-04-18");
  await eventFinish.fill("2027-04-27");
  await expect(page.getByTestId("timeline-summary").getByRole("alert")).toContainText(
    "cannot finish before it starts"
  );
  await expect(page.getByRole("button", { name: "Next: schedule" })).toBeDisabled();
  await eventFinish.fill("2027-05-01");

  // A project blackout removes a working day from the time to prepare and can be removed again.
  await page.getByLabel("Blackout date", { exact: true }).fill("2027-04-21");
  await page.getByLabel("Blackout reason", { exact: true }).fill("Venue closed");
  await page.getByRole("button", { name: "Add blackout" }).click();
  await expect(page.getByTestId("project-blackouts")).toContainText("Venue closed");
  await expect(page.getByTestId("timeline-summary")).toContainText("8 working days");
  await expect(page.getByTestId("timeline-summary")).toContainText(
    "skipping 1 holiday or blackout day"
  );
  await page.getByRole("button", { name: "Remove blackout Venue closed" }).click();
  await expect(page.getByTestId("project-blackouts")).not.toContainText("Venue closed");
  await expect(page.getByTestId("timeline-summary")).toContainText("9 working days");

  // Estimates and buffer: an out-of-range buffer blocks Next.
  await page.getByLabel("PERT expected durations").check();
  await page.getByLabel(/Project buffer/).fill("60");
  await expect(page.getByRole("button", { name: "Next: schedule" })).toBeDisabled();
  await page.getByLabel(/Project buffer/).fill("15");
  await expect(page.getByText("Draft saved")).toBeVisible({ timeout: 10_000 });

  // Everything persisted: the three dates, and no finish date (it is worked out later).
  await page.reload();
  await expect(earliest).toHaveValue("2027-04-18");
  await expect(eventStart).toHaveValue("2027-04-29");
  await expect(eventFinish).toHaveValue("2027-05-01");
  await expect(page.getByLabel("PERT expected durations")).toBeChecked();
  await expect(page.getByLabel(/Project buffer/)).toHaveValue("15");
  const saved = await prisma.project.findUniqueOrThrow({ where: { id } });
  expect(saved.eventStartDate?.toISOString().slice(0, 10)).toBe("2027-04-29");
  expect(saved.finishDate).toBeNull();

  await page.getByRole("button", { name: "Next: schedule" }).click();
  await page.waitForURL("**/wizard/6", { timeout: SERVER_ROUND_TRIP });
});

test("Step 6 with an event: ready in time shows how many working days are spare, and no warning", async ({
  page,
}) => {
  const { id } = await project("event-ok", { event: ["2027-04-18", "2028-03-05", "2028-03-07"] });
  await login(page, "pm@demo.test");
  await gotoReady(page, `/projects/${id}/wizard/6`);
  const summary = page.getByTestId("schedule-summary");
  await expect(summary).toContainText("Go-Live Approval");
  await expect(summary).toContainText("Event starts");
  await expect(summary).toContainText("Ready with");
  await expect(summary).toContainText("Sun, 05 Mar 2028");
  await expect(page.getByTestId("feasibility-warning")).toHaveCount(0);
  // The finish was never typed in, and the page does not ask for one.
  await expect(summary).not.toContainText("Requested finish");

  // A project made now holds its WHOLE contingency in front of Go-Live Approval: no other gate has any.
  await expect(page.getByTestId("gate-row").first()).toBeVisible();
  const gates = await page.getByTestId("gate-row").evaluateAll((rows) =>
    rows.map((r) => {
      const cells = (r as HTMLTableRowElement).cells;
      return { gate: cells[0].textContent ?? "", buffer: cells[2].textContent ?? "" };
    })
  );
  expect(gates.length).toBeGreaterThanOrEqual(4);
  const withBuffer = gates.filter((g) => g.buffer.trim() !== "none");
  expect(withBuffer).toHaveLength(1);
  expect(withBuffer[0].gate).toContain("Go-Live Approval");
  expect(withBuffer[0].buffer).toMatch(/^\d+ working days?$/);
  // ... and the step that asks for the buffer says so.
  await gotoReady(page, `/projects/${id}/wizard/5`);
  await expect(page.getByTestId("buffer-help")).toHaveText(
    "Contingency time, held before Go-Live Approval. Default 10%."
  );
});

test("a project that existed before the rule keeps its contingency in front of the approval gates", async ({
  page,
}) => {
  const { id } = await project("event-old-rule", {
    event: ["2027-04-18", "2028-03-05", "2028-03-07"],
  });
  // What the migration leaves on every project that was there before "contingency before Go-Live Approval".
  await prisma.project.update({ where: { id }, data: { contingencyBeforeGoLive: false } });
  await login(page, "pm@demo.test");
  await gotoReady(page, `/projects/${id}/wizard/6`);
  await expect(page.getByTestId("gate-row").first()).toBeVisible();
  const gates = await page.getByTestId("gate-row").evaluateAll((rows) =>
    rows.map((r) => {
      const cells = (r as HTMLTableRowElement).cells;
      return { gate: cells[0].textContent ?? "", buffer: cells[2].textContent ?? "" };
    })
  );
  const withBuffer = gates.filter((g) => g.buffer.trim() !== "none");
  // shared out: at least one gate other than Go-Live Approval carries some of it
  expect(withBuffer.length).toBeLessThan(gates.length);
  expect(withBuffer.some((g) => !g.gate.includes("Go-Live Approval"))).toBe(true);
  for (const g of withBuffer) expect(g.buffer).toMatch(/^[0-9]+ working days?$/);
  await gotoReady(page, `/projects/${id}/wizard/5`);
  await expect(page.getByTestId("buffer-help")).toHaveText(
    "Contingency time, placed before the approval gates. Default 10%."
  );
  // ... and the choice on that step shows the rule the project has.
  await expect(
    page.getByTestId("contingency-rule").getByRole("radio", { name: /^Before the early gates/ })
  ).toBeChecked();
});

test("Step 5: where the contingency is held can be chosen before the baseline; Step 6 follows, and the choice is audited", async ({
  page,
}) => {
  const { id } = await project("event-rule-choice", {
    event: ["2027-04-18", "2028-03-05", "2028-03-07"],
  });
  const ruleInDb = async () =>
    (await prisma.project.findUniqueOrThrow({ where: { id } })).contingencyBeforeGoLive;
  const gatesWithBuffer = async () => {
    await gotoReady(page, `/projects/${id}/wizard/6`);
    await expect(page.getByTestId("gate-row").first()).toBeVisible();
    const gates = await page.getByTestId("gate-row").evaluateAll((rows) =>
      rows.map((r) => {
        const cells = (r as HTMLTableRowElement).cells;
        return { gate: cells[0].textContent ?? "", buffer: cells[2].textContent ?? "" };
      })
    );
    return gates.filter((g) => g.buffer.trim() !== "none").map((g) => g.gate);
  };
  await login(page, "pm@demo.test");
  await gotoReady(page, `/projects/${id}/wizard/5`);
  const rule = page.getByTestId("contingency-rule");
  const goLive = rule.getByRole("radio", { name: /^Before Go-Live Approval/ });
  const early = rule.getByRole("radio", { name: /^Before the early gates/ });
  await hydrated(early);
  // A project made now: before Go-Live Approval.
  await expect(rule).toContainText("Where the contingency is held");
  await expect(goLive).toBeChecked();
  expect(await ruleInDb()).toBe(true);

  // Choose the other rule: the help text follows at once, the save follows by itself.
  await early.check();
  await expect(page.getByTestId("buffer-help")).toHaveText(
    "Contingency time, placed before the approval gates. Default 10%."
  );
  await expect.poll(ruleInDb, { timeout: SERVER_ROUND_TRIP }).toBe(false);
  // Audited: who, and the rule before and after.
  const pm = await prisma.user.findUniqueOrThrow({ where: { email: "pm@demo.test" } });
  const audit = await prisma.auditLog.findFirstOrThrow({
    where: { entityType: "ProjectTimeline", entityId: id },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  expect(audit.userId).toBe(pm.id);
  expect((audit.before as { contingencyBeforeGoLive?: boolean }).contingencyBeforeGoLive).toBe(
    true
  );
  expect((audit.after as { contingencyBeforeGoLive?: boolean }).contingencyBeforeGoLive).toBe(
    false
  );
  // Kept after a reload.
  await page.reload();
  await expect(early).toBeChecked();
  // Step 6: shared out, so a gate other than Go-Live Approval carries some of it.
  expect((await gatesWithBuffer()).some((g) => !g.includes("Go-Live Approval"))).toBe(true);

  // And back: the whole of it before Go-Live Approval again.
  await gotoReady(page, `/projects/${id}/wizard/5`);
  await hydrated(goLive);
  await goLive.check();
  await expect(page.getByTestId("buffer-help")).toHaveText(
    "Contingency time, held before Go-Live Approval. Default 10%."
  );
  await expect.poll(ruleInDb, { timeout: SERVER_ROUND_TRIP }).toBe(true);
  const only = await gatesWithBuffer();
  expect(only).toHaveLength(1);
  expect(only[0]).toContain("Go-Live Approval");

  // With no fixed date there is nothing to be ready for: the choice is not offered, and the project keeps its rule.
  await gotoReady(page, `/projects/${id}/wizard/5`);
  await hydrated(page.getByLabel("No fixed date"));
  await page.getByLabel("No fixed date").check();
  await expect(page.getByTestId("contingency-rule")).toHaveCount(0);
  await expect(page.getByTestId("buffer-help")).toHaveText(
    "Contingency time, placed before the approval gates. Default 10%."
  );
  await expect
    .poll(async () => (await prisma.project.findUniqueOrThrow({ where: { id } })).noFixedDate, {
      timeout: SERVER_ROUND_TRIP,
    })
    .toBe(true);
  expect(await ruleInDb()).toBe(true);
});

test("Step 6 with an event too soon: the warning names the event, and 'move the event later' fixes it", async ({
  page,
}) => {
  const { id } = await project("event-late", {
    event: ["2027-08-01", "2027-08-16", "2027-08-17"],
    flexible: true,
  });
  await login(page, "pm@demo.test");
  await gotoReady(page, `/projects/${id}/wizard/6`);
  const warning = page.getByTestId("feasibility-warning");
  await expect(warning).toContainText("not ready in time for the event");
  await expect(warning).toContainText("the event starts on");
  await expect(page.getByTestId("schedule-summary")).toContainText(
    "Preparation finishes after Event Day 1 by"
  );
  const extend = page.getByTestId("option-extend");
  await expect(extend).toContainText("Move the event later");
  await expect(extend).toContainText("The event moves later");
  const before = await prisma.project.findUniqueOrThrow({ where: { id } });

  await extend.getByRole("button", { name: "Apply this option" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Applied: Move the event later" })
  ).toBeVisible({ timeout: SERVER_ROUND_TRIP });
  await expect(page.getByTestId("feasibility-warning")).toHaveCount(0);
  const after = await prisma.project.findUniqueOrThrow({ where: { id } });
  expect(after.eventStartDate! > before.eventStartDate!).toBe(true);
  // The event's length is kept, and no finish date was written.
  expect(after.eventFinishDate!.getTime() - after.eventStartDate!.getTime()).toBe(
    before.eventFinishDate!.getTime() - before.eventStartDate!.getTime()
  );
  expect(after.finishDate).toBeNull();
});

test("a fixed event date never offers 'Move the event later'; 'Start earlier' resolves it instead", async ({
  page,
}) => {
  const { id } = await project("event-fixed", {
    event: ["2027-08-01", "2027-08-16", "2027-08-17"],
  });
  await login(page, "pm@demo.test");
  await gotoReady(page, `/projects/${id}/wizard/6`);
  await expect(page.getByTestId("feasibility-warning")).toContainText("not ready in time");
  await expect(page.getByTestId("option-extend")).toHaveCount(0);
  await expect(page.getByText("Move the event later")).toHaveCount(0);
  const earlier = page.getByTestId("option-start_earlier");
  await expect(earlier).toContainText("Start earlier");
  const before = await prisma.project.findUniqueOrThrow({ where: { id } });

  await earlier.getByRole("button", { name: "Apply this option" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Applied: Start earlier" })).toBeVisible({
    timeout: SERVER_ROUND_TRIP,
  });
  await expect(page.getByTestId("feasibility-warning")).toHaveCount(0);
  const after = await prisma.project.findUniqueOrThrow({ where: { id } });
  expect(after.startDate! < before.startDate!).toBe(true);
  expect(after.eventStartDate).toEqual(before.eventStartDate); // the event did not move
});

test("Step 5: no fixed date, the flexible tick, execution days and the latest safe start", async ({
  page,
}) => {
  const { id } = await project("modes", {
    event: ["2027-04-18", "2028-03-02", "2028-03-05"],
    step: 5,
  });
  await login(page, "pm@demo.test");
  await gotoReady(page, `/projects/${id}/wizard/5`);

  // The latest safe start comes from the plan.
  await expect(page.getByTestId("latest-safe-start")).toContainText("Latest safe start", {
    timeout: SERVER_ROUND_TRIP,
  });
  // A fixed date by default; ticking the box makes it flexible and is saved.
  const flexible = page.getByLabel("Event date is flexible");
  await expect(flexible).not.toBeChecked();
  await flexible.check();
  await expect(page.getByText("Draft saved")).toBeVisible({ timeout: 10_000 });
  expect((await prisma.project.findUniqueOrThrow({ where: { id } })).eventFlexible).toBe(true);
  // Saving the event gave the plan one "Execute Day N" for each of its four days (Thursday to Sunday).
  await expect
    .poll(() => prisma.activity.count({ where: { projectId: id, eventDay: { not: null } } }))
    .toBe(4);

  // No fixed date: the event fields go away and the dates are not saved (the plan keeps its execution days).
  await page.getByLabel("No fixed date").check();
  await expect(page.getByLabel("Event start date")).toHaveCount(0);
  await expect(page.getByLabel("Event date is flexible")).toHaveCount(0);
  await expect(page.getByTestId("latest-safe-start")).toHaveCount(0);
  await expect(page.getByTestId("timeline-summary")).toContainText("There is no date to meet");
  await expect(page.getByText("Draft saved")).toBeVisible({ timeout: 10_000 });
  const none = await prisma.project.findUniqueOrThrow({ where: { id } });
  expect(none.noFixedDate).toBe(true);
  expect(none.eventStartDate).toBeNull();
  await expect
    .poll(() => prisma.activity.count({ where: { projectId: id, eventDay: { not: null } } }))
    .toBe(4); // the plan keeps the days of its event

  await page.getByRole("button", { name: "Next: schedule" }).click();
  await page.waitForURL("**/wizard/6", { timeout: SERVER_ROUND_TRIP });
  await expect(page.getByTestId("schedule-summary")).toContainText("Calculated finish");
  await expect(page.getByTestId("feasibility-warning")).toHaveCount(0);
});

test("Step 5 asks an older project to set its event dates, and Step 4 offers the missing owner roles", async ({
  page,
}) => {
  const { id } = await project("migrated", { step: 5 });
  await login(page, "pm@demo.test");
  // An older project: a finish date and no event dates.
  await gotoReady(page, `/projects/${id}/wizard/5`);
  const prompt = page.getByTestId("set-dates-prompt");
  await expect(prompt).toContainText("Set your event dates");
  await expect(prompt).toContainText("old finish date");
  await page.getByLabel("No fixed date").check();
  await expect(prompt).toHaveCount(0);
  await page.getByLabel("Yes, the event has fixed dates").check();
  await expect(prompt).toBeVisible();

  // Step 4: the plan uses owner roles that are not in the register.
  await gotoReady(page, `/projects/${id}/wizard/4`);
  const box = page.getByTestId("missing-owner-roles");
  await expect(box).toContainText("Until they are, the Project Manager");
  const before = await prisma.stakeholder.count({ where: { projectId: id } });
  await box.getByRole("button", { name: "Add missing owner roles as stakeholders" }).click();
  await expect(page.getByTestId("missing-owner-roles")).toHaveCount(0, {
    timeout: SERVER_ROUND_TRIP,
  });
  expect(await prisma.stakeholder.count({ where: { projectId: id } })).toBeGreaterThan(before);
});

test("Step 5 for a project that is not an event asks for one go-live / deadline date", async ({
  page,
}) => {
  const { id } = await project("launch", {
    type: "PRODUCT_LAUNCH",
    event: ["2027-04-18", "2028-03-02", "2028-03-02"],
    step: 5,
  });
  await login(page, "pm@demo.test");
  await gotoReady(page, `/projects/${id}/wizard/5`);
  // Two dates only: the earliest start and the single go-live / deadline date.
  await expect(page.locator('input[type="date"]')).toHaveCount(3); // + the blackout date field
  await expect(page.locator('input[type="date"]').nth(1)).toHaveValue("2028-03-02");
  await expect(page.getByText("The day the result goes live, or the deadline.")).toBeVisible();
  await expect(page.getByLabel("Event start date")).toHaveCount(0);
  await expect(page.getByLabel("Event finish date")).toHaveCount(0);
  await expect(page.getByLabel("Go-live / deadline date is flexible")).not.toBeChecked();
  await expect(page.getByText("Event dates")).toHaveCount(0);
});

test("Step 6 shows the event on the Gantt chart and the latest safe start", async ({ page }) => {
  const { id } = await project("event-gantt", {
    event: ["2027-04-18", "2028-03-02", "2028-03-04"],
  });
  await login(page, "pm@demo.test");
  await gotoReady(page, `/projects/${id}/wizard/6`);
  await expect(page.getByTestId("schedule-summary")).toContainText("Latest safe start");
  const chart = page.getByTestId("gantt");
  await expect(chart).toHaveAttribute("data-event-days", "3");
  await expect(chart.getByTestId("gantt-list-row").first()).toBeVisible();
  await expect(chart.locator('[data-task-id="__event"]')).toContainText("Event: 3 days");
});

test("a fixed event the preparation cannot be ready for: the conflict is shown, never hidden", async ({
  page,
}) => {
  const { id } = await project("event-risk", { event: ["2027-08-01", "2027-09-02", "2027-09-03"] });
  // Execute Day 1 and 2, held to the event's days (the template has no delivery work of its own).
  const goLive = await prisma.activity.findFirstOrThrow({
    where: { projectId: id, standardKey: "GATE_GOLIVE" },
  });
  for (const n of [1, 2]) {
    const day = await prisma.activity.create({
      data: {
        projectId: id,
        workstreamId: goLive.workstreamId,
        wbsCode: `9.${n}`,
        name: `Execute Day ${n}`,
        processGroup: "EXECUTING",
        durationO: 1,
        durationM: 1,
        durationP: 1,
        eventDay: n,
        order: 900 + n,
      },
    });
    await prisma.dependency.create({
      data: {
        projectId: id,
        successorId: day.id,
        predecessorId: goLive.id,
        type: "FS",
        lagDays: 0,
      },
    });
  }
  await login(page, "pm@demo.test");
  await gotoReady(page, `/projects/${id}/wizard/6`);
  const banner = page.getByTestId("event-at-risk");
  await expect(banner).toContainText("Event at risk: preparation finishes");
  await expect(banner).toContainText(/\d+ working days? after Event Day 1/);
  // The feasibility options are still there, and moving a fixed event is not one of them.
  await expect(page.getByTestId("option-start_earlier")).toBeVisible();
  await expect(page.getByTestId("option-extend")).toHaveCount(0);
  // The chart marks the event days and what they wait for, and says what the mark means.
  const rows = page.getByTestId("gantt-list-row");
  await expect(rows.filter({ hasText: "Execute Day 1" }).first()).toContainText("⚠");
  await expect(rows.filter({ hasText: "Go-Live Approval" }).first()).toContainText("⚠");
  await expect(page.getByRole("list", { name: "Legend" })).toContainText(
    "At risk (negative float)"
  );
  // The event days are still on the event's own days.
  await expect(rows.filter({ hasText: "Execute Day 1" }).first()).toContainText("02 Sept");
});

test("Step 3 offers to clean up duplicate standard items, and does it", async ({ page }) => {
  const { id } = await project("cleanup", { step: 3 });
  const lessons = await prisma.activity.findFirstOrThrow({
    where: { projectId: id, standardKey: "LESSONS_LEARNED" },
  });
  const dup = await prisma.activity.create({
    data: {
      projectId: id,
      workstreamId: lessons.workstreamId,
      wbsCode: "9.9",
      name: "Formal Closure/Sign-off",
      processGroup: "CLOSING",
      durationO: 0,
      durationM: 0,
      durationP: 0,
      isGate: true,
      isMilestone: true,
      order: 999,
    },
  });
  await prisma.dependency.create({
    data: { projectId: id, successorId: dup.id, predecessorId: lessons.id, type: "FS", lagDays: 0 },
  });
  await login(page, "pm@demo.test");
  await gotoReady(page, `/projects/${id}/wizard/3`);
  const box = page.getByTestId("cleanup-standard-items");
  await expect(box).toContainText('"Formal Closure/Sign-off" was a second copy');
  await box.getByRole("button", { name: "Clean up standard items" }).click();
  await expect(page.getByTestId("cleanup-done")).toContainText("Cleaned up", {
    timeout: SERVER_ROUND_TRIP,
  });
  await expect(page.getByTestId("cleanup-standard-items")).toHaveCount(0);
  expect(
    await prisma.activity.count({ where: { projectId: id, name: "Formal Closure/Sign-off" } })
  ).toBe(0);
  expect(
    await prisma.activity.count({ where: { projectId: id, standardKey: "GATE_CLOSURE" } })
  ).toBe(1);
});

test("Step 6: the Gantt chart renders, and nothing is on a Friday or Saturday", async ({
  page,
}) => {
  const { id, activities } = await project("gantt");
  await login(page, "pm@demo.test");
  await gotoReady(page, `/projects/${id}/wizard/6`);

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
  const collapse = page.getByRole("button", { name: /^Collapse / }).first();
  await hydrated(collapse); // a click before React has hydrated the page does nothing
  await collapse.click();
  // The list re-renders after the click: wait for the condition, do not read the count once.
  await expect.poll(() => page.getByTestId("gantt-list-row").count()).toBeLessThan(rowsBefore);

  // The legend names critical path, gates and milestones.
  await expect(page.getByRole("list", { name: "Legend" })).toContainText("Critical path");
  await expect(page.getByRole("list", { name: "Legend" })).toContainText("Approval gate");
});

test("Step 6: approval gates get approvers from the stakeholders; saving stores the schedule", async ({
  page,
}) => {
  const { id, activities } = await project("approvers");
  await login(page, "pm@demo.test");
  await gotoReady(page, `/projects/${id}/wizard/6`);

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
  await page.waitForURL("**/wizard/7", { timeout: SERVER_ROUND_TRIP });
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
      date: new Date("2027-04-27T00:00:00Z"),
      isBlackout: true,
    },
  });
  await login(page, "pm@demo.test");
  await gotoReady(page, `/projects/${id}/wizard/6`);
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
  const { id } = await project("tight", { dates: ["2027-04-18", "2027-05-06"] });
  await login(page, "pm@demo.test");
  await gotoReady(page, `/projects/${id}/wizard/6`);

  const warning = page.getByTestId("feasibility-warning");
  await expect(warning).toBeVisible();
  await expect(warning).toContainText(/This scope needs ~\d+ working days; your window has 15/);
  await expect(warning).toContainText("after Thu, 06 May 2027");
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
  ).toBe("2027-05-06");
});

test("Step 6: applying 'extend the finish date' resolves the warning and updates the project", async ({
  page,
}) => {
  const { id } = await project("extend", { dates: ["2027-04-18", "2027-05-06"] });
  await login(page, "pm@demo.test");
  await gotoReady(page, `/projects/${id}/wizard/6`);
  await expect(page.getByTestId("feasibility-warning")).toBeVisible();
  await page
    .getByTestId("option-extend")
    .getByRole("button", { name: "Apply this option" })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "Applied: Extend the finish date" })
  ).toBeVisible({ timeout: SERVER_ROUND_TRIP });
  await expect(page.getByTestId("feasibility-warning")).toHaveCount(0);
  await expect(page.getByTestId("schedule-summary")).toContainText("Slack");
  const finish = (await prisma.project.findUniqueOrThrow({ where: { id } }))
    .finishDate!.toISOString()
    .slice(0, 10);
  expect(finish > "2027-05-06").toBe(true);
  // It was saved as well as applied.
  expect(
    (await prisma.activity.findFirstOrThrow({ where: { projectId: id } })).plannedStart
  ).not.toBeNull();
});

test("Step 6: 'add resources' and 'increase parallelization' change the plan by exactly what was previewed", async ({
  page,
}) => {
  const { id } = await project("resources", { dates: ["2027-04-18", "2027-05-06"] });
  await login(page, "pm@demo.test");
  await gotoReady(page, `/projects/${id}/wizard/6`);
  const before = await prisma.activity.findMany({ where: { projectId: id } });
  const opt = page.getByTestId("option-resources");
  const checks = opt.getByRole("checkbox");
  const n = await checks.count();
  expect(n).toBeGreaterThan(1);
  // Untick all but the first change: only one task is shortened.
  for (let i = 1; i < n; i++) await checks.nth(i).uncheck();
  await opt.getByRole("button", { name: /^Apply 1 selected change$/ }).click();
  await expect(page.getByRole("status").filter({ hasText: "Applied: Add resources" })).toBeVisible({
    timeout: SERVER_ROUND_TRIP,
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
  ).toBeVisible({ timeout: SERVER_ROUND_TRIP });
  expect(await prisma.dependency.count({ where: { projectId: id, type: "SS" } })).toBeGreaterThan(
    0
  );
});

test("Step 6: reducing scope needs a confirmation and never removes a PMBOK item", async ({
  page,
}) => {
  const { id, activities } = await project("defer", { dates: ["2027-04-18", "2027-05-06"] });
  await login(page, "pm@demo.test");
  await gotoReady(page, `/projects/${id}/wizard/6`);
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
    timeout: SERVER_ROUND_TRIP,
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
  await gotoReady(page, `/projects/${id}/wizard/6`);
  await expect(page.getByTestId("schedule-not-ready")).toContainText("earliest start");
  await page.getByText("Go to the timeline").click();
  await page.waitForURL("**/wizard/5", { timeout: SERVER_ROUND_TRIP });
});

test("a baselined project's schedule is read-only", async ({ page }) => {
  const { id } = await project("baselined", {
    dates: ["2027-04-18", "2027-05-06"],
    status: "BASELINED",
  });
  await login(page, "pm@demo.test");
  await gotoReady(page, `/projects/${id}/wizard/6`);
  await expect(page.getByTestId("feasibility-warning")).toBeVisible();
  await expect(page.getByRole("button", { name: "Apply this option" })).toHaveCount(0);
  await expect(page.getByTestId("save-schedule")).toBeDisabled();
  await expect(page.getByLabel("Approver for Go-Live Approval")).toBeDisabled();
  await gotoReady(page, `/projects/${id}/wizard/5`);
  await expect(page.getByLabel("Earliest day you can start working on the project")).toBeDisabled();
});

test("an earliest start that has passed is counted from today, and Steps 5 and 6 say so", async ({
  page,
}) => {
  // The test clock is Mon 12 Apr 2027; this project's earliest start was Sun 7 Mar 2027.
  const { id } = await project("start-passed", {
    event: ["2027-03-07", "2028-03-02", "2028-03-05"],
    step: 5,
  });
  await login(page, "pm@demo.test");
  await gotoReady(page, `/projects/${id}/wizard/5`);
  const note = page.getByTestId("start-passed");
  await expect(note).toContainText(
    "The earliest start (Sun, 07 Mar 2027) has passed, so work is counted from today (Mon, 12 Apr 2027)."
  );
  // The working days to prepare run from today (Mon 12 Apr 2027 to Thu 2 Mar 2028), not from the passed start.
  const fromToday = await page.getByTestId("timeline-summary").innerText();
  await page.getByLabel("Earliest day you can start working on the project").fill("2027-04-18");
  await expect(page.getByTestId("start-passed")).toHaveCount(0); // a start in the future needs no note
  const fromFuture = await page.getByTestId("timeline-summary").innerText();
  expect(fromToday).not.toBe(fromFuture);

  // Step 6 says it too, for the same project.
  await prisma.project.update({
    where: { id },
    data: { wizardStep: 6, startDate: new Date("2027-03-07T00:00:00Z") },
  });
  await gotoReady(page, `/projects/${id}/wizard/6`);
  await expect(page.getByTestId("start-passed")).toContainText(
    "has passed, so work is counted from today"
  );
});
