import "dotenv/config";
import { mkdirSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";
import { SERVER_ROUND_TRIP, hydrated } from "../helpers/e2e-ready";
import { uniqueTag } from "../helpers/unique-tag";

/**
 * The acceptance criterion in one test: a project manager goes from a one-paragraph description to a baselined plan, tracks
 * progress on it and exports it, using nothing but the pages: intake, clarifying questions, work breakdown, stakeholders,
 * timeline, schedule, RACI / risks / communication plan, approve and baseline, progress, dashboard, exports.
 *
 * The AI is the Mock provider and the machine is a test machine, so the time measured here is the application's own: the
 * pages, the services, the scheduler and the database. It is printed per phase and written to exports/full-flow-timing.json.
 * The criterion says "under 10 minutes"; the Mock provider answers at once, so the figure to watch for regressions is the
 * total, and a real provider's answers are added on top of it.
 */
const prisma = new PrismaClient();
const name = `E2E Full flow ${uniqueTag()}`;
const BUDGET_MS = 10 * 60 * 1000;

test.afterAll(async () => {
  await prisma.project.deleteMany({ where: { name } });
  await prisma.$disconnect();
});

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill("pm@demo.test");
  await page.getByLabel("Password").fill("Demo1234!");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/dashboard");
}

/** Clicks a download link and returns the file's name and bytes. */
async function download(page: Page, testId: string) {
  const [d] = await Promise.all([page.waitForEvent("download"), page.getByTestId(testId).click()]);
  return { name: d.suggestedFilename(), bytes: await readFile(await d.path()) };
}

test("description to wizard to baseline to progress to export, in under ten minutes", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const phases: { phase: string; ms: number }[] = [];
  let mark = Date.now();
  const done = (phase: string) => {
    const now = Date.now();
    phases.push({ phase, ms: now - mark });
    mark = now;
  };
  const started = Date.now();
  await login(page);
  done("sign in");

  // ---- Step 1: the description.
  await page.getByRole("link", { name: "New project" }).click();
  await hydrated(page.getByLabel("Project or event name"));
  await page.getByLabel("Project or event name").fill(name);
  await page
    .getByLabel("What do you want to achieve?")
    .fill("A two-day partner conference for 300 attendees with venue, agenda and registration.");
  await page.getByRole("button", { name: "Next: clarifying questions" }).click();
  done("1 intake");

  // ---- Step 2: clarifying questions (generated), one answered, one skipped.
  await page.waitForURL("**/wizard/2");
  await expect(page.getByRole("listitem").filter({ hasText: "Why we ask" }).first()).toBeVisible({
    timeout: 30_000,
  });
  await page.getByLabel("Answer to question 1").fill("Yes, the venue is booked");
  await page.getByLabel("Skip this question").nth(1).check();
  await expect(page.getByText("Draft saved")).toBeVisible({ timeout: 10_000 });
  await page.getByRole("button", { name: "Next: work breakdown" }).click();
  done("2 questions");

  // ---- Step 3: the work breakdown (generated), with the PMBOK items and gates.
  await page.waitForURL("**/wizard/3");
  await expect(page.getByTestId("plan-stats")).toBeVisible({ timeout: 60_000 });
  for (const gate of ["Charter Sign-off", "Plan Approval", "Go-Live Approval", "Closure Sign-off"])
    await expect(page.locator(`input[value="${gate}"]`).first(), gate).toBeVisible();
  await page.getByRole("button", { name: "Next: stakeholders" }).click();
  done("3 work breakdown");

  // ---- Step 4: stakeholders (suggested on the first visit).
  await page.waitForURL("**/wizard/4");
  await expect(page.getByTestId("stakeholder-row").first()).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Next: timeline" }).click();
  done("4 stakeholders");

  // ---- Step 5: the earliest start and the event (after the test clock, 12 Apr 2027).
  await page.waitForURL("**/wizard/5");
  const earliest = page.getByLabel("Earliest day you can start working on the project");
  await hydrated(earliest);
  await earliest.fill("2027-04-18");
  await page.getByLabel("Event start date").fill("2027-09-16");
  await page.getByLabel("Event finish date").fill("2027-09-17");
  await expect(page.getByTestId("timeline-summary")).toContainText("working days");
  await page.getByRole("button", { name: "Next: schedule" }).click();
  done("5 timeline");

  // ---- Step 6: the schedule fits; saving writes every date.
  await page.waitForURL("**/wizard/6", { timeout: SERVER_ROUND_TRIP });
  await expect(page.getByTestId("save-schedule")).toBeEnabled({ timeout: 30_000 });
  await expect(page.getByTestId("feasibility-warning")).toHaveCount(0);
  await page.getByTestId("save-schedule").click();
  await page.waitForURL("**/wizard/7", { timeout: SERVER_ROUND_TRIP * 3 });
  done("6 schedule");

  // ---- Step 7: RACI, risks and the communication plan, each generated and valid.
  await page.getByRole("button", { name: "Generate RACI matrix" }).click();
  await expect(
    page.getByText("Every activity has one Accountable and at least one Responsible person.")
  ).toBeVisible({ timeout: 60_000 });
  await page.getByRole("tab", { name: /Risk register/ }).click();
  await page.getByRole("button", { name: "Generate risk register" }).click();
  await expect(page.getByTestId("risk-row").first()).toBeVisible({ timeout: 60_000 });
  await page.getByRole("tab", { name: /Communication plan/ }).click();
  await page.getByRole("button", { name: "Generate communication plan" }).click();
  await expect(page.getByTestId("comm-row").first()).toBeVisible({ timeout: 60_000 });
  done("7 RACI, risks, communication plan");

  // ---- Approve and baseline: nothing blocks it, and it locks version 1.
  await page.getByRole("tab", { name: /Milestones and gates/ }).click();
  await expect(page.getByTestId("blocker")).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByTestId("approve-panel")).toContainText("Nothing is blocking the baseline");
  await page.getByTestId("approve-button").click();
  await page.getByRole("button", { name: "Yes, set the baseline" }).click();
  await page.waitForURL(/\/projects\/[^/]+$/, { timeout: SERVER_ROUND_TRIP * 3 });
  const id = page.url().split("/projects/")[1];
  await expect(page.getByTestId("project-status")).toHaveText("Baselined");
  // The day it is baselined the plan is on track: counted from the test clock, nothing is behind.
  await expect(page.getByTestId("rag")).toHaveAttribute("data-rag", "GREEN");
  expect(await prisma.baseline.count({ where: { projectId: id } })).toBe(1);
  const acts = await prisma.activity.findMany({ where: { projectId: id } });
  expect(acts.length).toBeGreaterThan(30);
  expect(acts.every((a) => a.plannedStart && a.baselineStart)).toBe(true);
  done("approve and baseline");

  // ---- Progress: report work on the first task; the project is now executing.
  await page.goto(`/projects/${id}/progress`);
  const row = page.getByTestId("progress-row").first();
  await expect(row).toBeVisible();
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
  await page.goto(`/projects/${id}`);
  await expect(page.getByTestId("project-status")).toHaveText("Executing");
  done("progress");

  // ---- Export: every format downloads and is the kind of file it says it is.
  await page.goto(`/projects/${id}/exports`);
  await expect(page.getByTestId("export-list")).toBeVisible();
  const xlsx = await download(page, "export-excel");
  expect(xlsx.name).toMatch(/_excel_.*_baseline-v1\.xlsx$/);
  expect(xlsx.bytes.subarray(0, 2).toString()).toBe("PK"); // a zip: an Open XML workbook
  const pdf = await download(page, "export-pdf");
  expect(pdf.name).toMatch(/_plan_.*_baseline-v1\.pdf$/);
  expect(pdf.bytes.subarray(0, 4).toString()).toBe("%PDF");
  const pptx = await download(page, "export-pptx");
  expect(pptx.name).toMatch(/_status-deck_.*_baseline-v1\.pptx$/);
  expect(pptx.bytes.subarray(0, 2).toString()).toBe("PK");
  const xml = await download(page, "export-msproject");
  expect(xml.name).toMatch(/_msproject_.*_baseline-v1\.xml$/);
  expect(xml.bytes.toString("utf8", 0, 200)).toContain("<?xml");
  done("exports");

  // ---- The time it took, per phase and in all.
  const total = Date.now() - started;
  const report = { total, budget: BUDGET_MS, phases };
  mkdirSync("exports", { recursive: true });
  writeFileSync("exports/full-flow-timing.json", JSON.stringify(report, null, 2));
  console.log(
    `Full flow: ${(total / 1000).toFixed(1)} s in all (budget ${BUDGET_MS / 1000} s)\n` +
      phases.map((p) => `  ${(p.ms / 1000).toFixed(1).padStart(5)} s  ${p.phase}`).join("\n")
  );
  expect(total).toBeLessThan(BUDGET_MS);
});
