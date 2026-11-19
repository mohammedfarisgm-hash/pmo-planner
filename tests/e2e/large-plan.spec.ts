import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";
import { writeFileSync } from "node:fs";
import { hydrated } from "../helpers/e2e-ready";
import { seedPlan } from "../helpers/seed-plan";
import { uniqueTag } from "../helpers/unique-tag";

/**
 * Phase 10 performance, in the browser: a plan of 1,000 activities. The WBS editor (Step 3) must open and take typing, and
 * the Gantt must draw every row, within budgets that hold on a quiet machine. The plan is written straight to the
 * database (the template plan plus work packages in a chain per workstream); the schedule is saved through Step 6's button.
 * Timings go to exports/large-plan-timing.json.
 */
const prisma = new PrismaClient();
const tag = uniqueTag();
const name = `E2E Large ${tag}`;
const TARGET = 1000;
const timings: Record<string, number> = {};
const BUDGET_MS = { wbsReady: 8_000, typeEcho: 1_500, ganttReady: 10_000, ganttInteract: 3_000 };

test.afterAll(async () => {
  writeFileSync("exports/large-plan-timing.json", JSON.stringify(timings, null, 1));
  await prisma.project.deleteMany({ where: { name } });
  await prisma.$disconnect();
});

async function login(page: Page) {
  await page.goto("/login");
  await hydrated(page.getByLabel("Email"));
  await page.getByLabel("Email").fill("pm@demo.test");
  await page.getByLabel("Password").fill("Demo1234!");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/dashboard");
}

async function bigProject(): Promise<string> {
  const owner = await prisma.user.findUniqueOrThrow({ where: { email: "pm@demo.test" } });
  const p = await prisma.project.create({
    data: {
      organizationId: owner.organizationId!,
      ownerId: owner.id,
      name,
      description: "A very large programme with many work packages across all workstreams.",
      type: "IT_IMPLEMENTATION",
      scale: "LARGE",
      status: "PLANNING",
      wizardStep: 6,
      startDate: new Date("2027-04-18T00:00:00Z"),
      noFixedDate: true,
    },
  });
  await prisma.projectMember.create({ data: { projectId: p.id, userId: owner.id, role: "OWNER" } });
  const count = await seedPlan(prisma, p.id);
  const streams = await prisma.workstream.findMany({
    where: { projectId: p.id },
    orderBy: { order: "asc" },
  });
  const extra = TARGET - count;
  const lastOf = new Map<string, string>();
  let order = count;
  for (let i = 0; i < extra; i++) {
    const w = streams[i % streams.length];
    const a = await prisma.activity.create({
      data: {
        projectId: p.id,
        workstreamId: w.id,
        wbsCode: `9.${i + 1}`,
        name: `Work package ${i + 1}`,
        processGroup: "EXECUTING",
        durationO: 1,
        durationM: 2,
        durationP: 4,
        order: order++,
      },
    });
    const prev = lastOf.get(w.id);
    if (prev)
      await prisma.dependency.create({
        data: { projectId: p.id, predecessorId: prev, successorId: a.id, type: "FS", lagDays: 0 },
      });
    lastOf.set(w.id, a.id);
  }
  return p.id;
}

test("a plan of 1,000 activities opens in the WBS editor and the Gantt, and both stay usable", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const id = await bigProject();
  expect(await prisma.activity.count({ where: { projectId: id } })).toBeGreaterThanOrEqual(TARGET);
  await login(page);

  // Step 3: the editor.
  let t0 = Date.now();
  await page.goto(`/projects/${id}/wizard/3`);
  const names = page.getByLabel(/^Name of /);
  await expect(names.first()).toBeVisible({ timeout: 60_000 });
  await hydrated(names.first());
  timings.wbsReady = Date.now() - t0;
  expect(await names.count()).toBeGreaterThanOrEqual(TARGET);
  // Typing in a field echoes at once (every keystroke re-renders the plan).
  const field = names.nth(500);
  await field.scrollIntoViewIfNeeded();
  await field.click();
  t0 = Date.now();
  await page.keyboard.type("X", { delay: 0 });
  await expect(field).toHaveValue(/X$/);
  timings.typeEcho = Date.now() - t0;
  await expect(page.getByText("Draft saved")).toBeVisible({ timeout: 30_000 });

  // Step 6 saves the schedule; the Gantt then shows every row.
  await page.goto(`/projects/${id}/wizard/6`);
  await page.getByTestId("save-schedule").click();
  await page.waitForURL("**/wizard/7", { timeout: 120_000 });
  t0 = Date.now();
  await page.goto(`/projects/${id}/gantt`);
  const rows = page.getByTestId("gantt-list-row");
  await expect(rows.first()).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => rows.count(), { timeout: 60_000 }).toBeGreaterThanOrEqual(TARGET);
  timings.ganttReady = Date.now() - t0;
  // Choosing a task opens its panel without the page freezing.
  t0 = Date.now();
  await rows.nth(300).getByRole("button").last().click();
  await expect(page.getByTestId("activity-panel")).toBeVisible();
  timings.ganttInteract = Date.now() - t0;

  expect(timings.wbsReady, `WBS ready in ${timings.wbsReady} ms`).toBeLessThan(BUDGET_MS.wbsReady);
  expect(timings.typeEcho, `typing echo ${timings.typeEcho} ms`).toBeLessThan(BUDGET_MS.typeEcho);
  expect(timings.ganttReady, `Gantt ready in ${timings.ganttReady} ms`).toBeLessThan(
    BUDGET_MS.ganttReady
  );
  expect(timings.ganttInteract, `Gantt select ${timings.ganttInteract} ms`).toBeLessThan(
    BUDGET_MS.ganttInteract
  );
});
