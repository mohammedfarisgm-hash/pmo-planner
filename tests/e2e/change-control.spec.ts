import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { seedPlan } from "../helpers/seed-plan";
import { uniqueTag } from "../helpers/unique-tag";

/**
 * Change control after a baseline, in a real browser: a PM raises change requests and sees their impact;
 * the PM cannot approve their own; an Org Admin approves one, which creates a new baseline version and
 * marks the other "Needs refresh"; the PM refreshes it with one click and it can then be approved; team
 * members get no form. The org's self-approval setting is covered by the integration tests (changing it
 * here would change the shared demo organization). Plans are written straight to the database; AI is the
 * Mock provider.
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

async function asUser(browser: Browser, email: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await login(page, email);
  return { page, context };
}

/** A project with a plan, stakeholders, a complete RACI and an approver on every gate, ready to baseline. */
async function readyProject(label: string) {
  const owner = await prisma.user.findUniqueOrThrow({ where: { email: "pm@demo.test" } });
  const member = await prisma.user.findUniqueOrThrow({ where: { email: "member@demo.test" } });
  const name = `E2E Change ${label} ${tag}`;
  projectNames.push(name);
  const p = await prisma.project.create({
    data: {
      organizationId: owner.organizationId!,
      ownerId: owner.id,
      name,
      description: "A two-day company conference for 300 employees.",
      type: "PRODUCT_LAUNCH", // not an event type: a plain finish date baselines without event dates
      scale: "MEDIUM",
      status: "PLANNING",
      wizardStep: 7,
      startDate: new Date("2027-03-07T00:00:00Z"),
      finishDate: new Date("2028-12-30T00:00:00Z"),
    },
  });
  await prisma.projectMember.createMany({
    data: [
      { projectId: p.id, userId: owner.id, role: "OWNER" },
      { projectId: p.id, userId: member.id, role: "CONTRIBUTOR" },
    ],
  });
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
  const [sponsor, venue] = await prisma.stakeholder.findMany({
    where: { projectId: p.id },
    orderBy: { createdAt: "asc" },
  });
  const acts = await prisma.activity.findMany({ where: { projectId: p.id } });
  const parents = new Set(acts.map((a) => a.parentId).filter(Boolean));
  await prisma.raciAssignment.createMany({
    data: acts
      .filter((a) => !parents.has(a.id))
      .flatMap((a) => [
        {
          projectId: p.id,
          activityId: a.id,
          stakeholderId: sponsor.id,
          role: "ACCOUNTABLE" as const,
        },
        {
          projectId: p.id,
          activityId: a.id,
          stakeholderId: venue.id,
          role: "RESPONSIBLE" as const,
        },
      ]),
  });
  await prisma.activity.updateMany({
    where: { projectId: p.id, isGate: true },
    data: { approverStakeholderId: sponsor.id },
  });
  return { id: p.id, name };
}

async function baselineThroughTheUi(page: Page, id: string) {
  await page.goto(`/projects/${id}/wizard/7`);
  await page.getByRole("tab", { name: /Milestones and gates/ }).click();
  await expect(page.getByTestId("blocker")).toHaveCount(0);
  await page.getByTestId("approve-button").click();
  await page.getByRole("button", { name: "Yes, set the baseline" }).click();
  await page.waitForURL(`**/projects/${id}`);
}

async function raise(page: Page, id: string, title: string, activity: string) {
  await page.goto(`/projects/${id}/changes`);
  await page.getByLabel("Request title").fill(title);
  await page.getByLabel("Why the change is needed").fill("The client asked for this to be added.");
  await page.getByLabel("New activity name").fill(activity);
  await page.getByRole("button", { name: "Add to request" }).click();
  await expect(page.getByTestId("change-ops")).toContainText(activity);
  await page.getByRole("button", { name: "Show the impact" }).click();
  await expect(page.getByTestId("change-preview")).toContainText(activity);
  await page.getByRole("button", { name: "Raise the request" }).click();
  await expect(page.getByTestId("change-request").filter({ hasText: title })).toBeVisible();
}

const card = (page: Page, title: string) =>
  page.getByTestId("change-request").filter({ hasText: title });

test("raise, approve, refresh: the whole change-control flow", async ({ browser }) => {
  test.setTimeout(180_000);
  const { id } = await readyProject("flow");
  const pm = await asUser(browser, "pm@demo.test");
  const admin = await asUser(browser, "admin@demo.test");
  const member = await asUser(browser, "member@demo.test");
  try {
    await baselineThroughTheUi(pm.page, id);

    // Two requests from the PM, each with its impact; the PM cannot approve either.
    await raise(pm.page, id, "Add a dress rehearsal", "Dress rehearsal");
    await raise(pm.page, id, "Add a sponsor briefing", "Sponsor briefing");
    const first = card(pm.page, "Add a dress rehearsal");
    await expect(first.getByTestId("impact")).toContainText("Dress rehearsal");
    await expect(first.getByTestId("impact-finish")).toContainText("Finish date");
    await expect(first.getByTestId("impact-critical")).toContainText("critical activities");
    await expect(first.getByTestId("impact-repairs")).toContainText(
      "filled in from the default RACI"
    );
    await expect(first.getByRole("button", { name: /^Approve/ })).toHaveCount(0);
    await expect(first.getByTestId("approve-blocked")).toContainText(/sponsor or an Org Admin/);

    // A team member can read the page but has no form and no controls.
    await member.page.goto(`/projects/${id}/changes`);
    await expect(member.page.getByTestId("raise-blocked")).toBeVisible();
    await expect(member.page.getByTestId("change-form")).toHaveCount(0);
    await expect(member.page.getByRole("button", { name: /^Approve/ })).toHaveCount(0);

    // The Org Admin approves the first: a new baseline version, and the second now needs a refresh.
    await admin.page.goto(`/projects/${id}/changes`);
    const adminFirst = card(admin.page, "Add a dress rehearsal");
    await adminFirst.getByRole("button", { name: "Approve and create baseline version 2" }).click();
    await expect(adminFirst).toHaveAttribute("data-status", "APPROVED", { timeout: 30_000 });
    // Once approved, the card says what approval filled in, not what it will (slice B).
    await expect(adminFirst.getByTestId("impact-repairs")).toContainText("Approval filled in");
    await expect(adminFirst.getByTestId("impact-repairs")).not.toContainText("will fill in");
    await expect(adminFirst.getByTestId("decision")).toContainText("creating baseline version 2");
    const adminSecond = card(admin.page, "Add a sponsor briefing");
    await expect(adminSecond.getByTestId("needs-refresh")).toBeVisible({ timeout: 30_000 });
    await expect(adminSecond.getByRole("button", { name: /^Approve/ })).toHaveCount(0);
    await expect(adminSecond.getByTestId("approve-blocked")).toContainText(/refresh/i);

    // The PM refreshes it with one click; it can then be approved.
    await pm.page.goto(`/projects/${id}/changes`);
    const pmSecond = card(pm.page, "Add a sponsor briefing");
    await pmSecond.getByRole("button", { name: "Refresh impact" }).click();
    await expect(pmSecond.getByTestId("needs-refresh")).toHaveCount(0, { timeout: 30_000 });
    await admin.page.reload();
    const again = card(admin.page, "Add a sponsor briefing");
    await again.getByRole("button", { name: "Approve and create baseline version 3" }).click();
    await expect(again).toHaveAttribute("data-status", "APPROVED", { timeout: 30_000 });

    // Both versions are in the baseline history, each with its reason, and the activities exist.
    await admin.page.goto(`/projects/${id}/history`);
    const versions = admin.page.getByTestId("baseline-versions");
    await expect(versions).toContainText("Change request #1: Add a dress rehearsal");
    await expect(versions).toContainText("Change request #2: Add a sponsor briefing");
    await admin.page.goto(`/projects/${id}/progress`);
    await expect(admin.page.getByText("Dress rehearsal").first()).toBeVisible();
    await expect(admin.page.getByText("Sponsor briefing").first()).toBeVisible();
  } finally {
    await pm.context.close();
    await admin.context.close();
    await member.context.close();
  }
});

test("a rejected request is kept with its reason, and a withdrawn one too", async ({ browser }) => {
  test.setTimeout(180_000);
  const { id } = await readyProject("reject");
  const pm = await asUser(browser, "pm@demo.test");
  const admin = await asUser(browser, "admin@demo.test");
  try {
    await baselineThroughTheUi(pm.page, id);
    await raise(pm.page, id, "Add a gala dinner", "Gala dinner");
    await raise(pm.page, id, "Add a photo booth", "Photo booth");

    await admin.page.goto(`/projects/${id}/changes`);
    const gala = card(admin.page, "Add a gala dinner");
    await gala.getByLabel("Reason for rejecting").fill("Out of budget for this event.");
    await gala.getByRole("button", { name: "Reject" }).click();
    await expect(gala).toHaveAttribute("data-status", "REJECTED", { timeout: 30_000 });
    await expect(gala.getByTestId("decision")).toContainText("Out of budget for this event.");

    await pm.page.goto(`/projects/${id}/changes`);
    await card(pm.page, "Add a photo booth").getByRole("button", { name: "Withdraw" }).click();
    await expect(card(pm.page, "Add a photo booth")).toHaveAttribute("data-status", "WITHDRAWN", {
      timeout: 30_000,
    });
    // Both stay in the list, and nothing was added to the plan.
    await pm.page.reload();
    await expect(pm.page.getByTestId("decided-requests").getByTestId("change-request")).toHaveCount(
      2
    );
    await pm.page.goto(`/projects/${id}/progress`);
    await expect(pm.page.getByText("Gala dinner")).toHaveCount(0);
  } finally {
    await pm.context.close();
    await admin.context.close();
  }
});

test("the settings page offers the self-approval option, off by default", async ({ page }) => {
  await login(page, "admin@demo.test");
  await page.goto("/admin/settings");
  const box = page.getByLabel(/Allow self-approval of change requests/);
  await expect(box).toBeVisible();
  await expect(box).not.toBeChecked();
});

test("stakeholders in a request, the removal block, and the sponsor access warning", async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { id } = await readyProject("people");
  // The sponsor is linked to a user who is not on the project.
  const viewerUser = await prisma.user.findUniqueOrThrow({ where: { email: "viewer@demo.test" } });
  await prisma.stakeholder.updateMany({
    where: { projectId: id, name: "Project Sponsor" },
    data: { linkedUserId: viewerUser.id },
  });
  const pm = await asUser(browser, "pm@demo.test");
  const admin = await asUser(browser, "admin@demo.test");
  try {
    await baselineThroughTheUi(pm.page, id);
    await pm.page.goto(`/projects/${id}/changes`);

    // The warning, and the one-click fix.
    await expect(pm.page.getByTestId("sponsor-warning")).toContainText("not on this project");
    await pm.page.getByRole("button", { name: "Add sponsor as Viewer" }).click();
    await expect(pm.page.getByTestId("sponsor-warning")).toHaveCount(0, { timeout: 30_000 });
    await expect
      .poll(() => prisma.projectMember.count({ where: { projectId: id, userId: viewerUser.id } }))
      .toBe(1);

    // Removing the sponsor is blocked: they approve gates and are Accountable. The form says so.
    await pm.page.getByLabel("Request title").fill("Reshape the stakeholder group");
    await pm.page
      .getByLabel("Why the change is needed")
      .fill("The sponsor role moves to someone else.");
    await pm.page.getByRole("tab", { name: "Remove a stakeholder" }).click();
    await pm.page.getByLabel("Stakeholder to remove").selectOption({ label: "Project Sponsor" });
    await expect(pm.page.getByTestId("remove-warning")).toContainText("They approve");
    await pm.page.getByRole("button", { name: "Add to request" }).click();
    await pm.page.getByRole("button", { name: "Show the impact" }).click();
    await expect(pm.page.getByTestId("change-form-error")).toContainText("approves the gate");
    await pm.page.getByRole("button", { name: "Remove change 1" }).click();

    // Add a stakeholder and remove the venue manager (only Responsible: the rest is filled in).
    await pm.page.getByRole("tab", { name: "Add a stakeholder" }).click();
    await pm.page.getByLabel("New stakeholder name").fill("Legal Counsel");
    await pm.page.getByRole("button", { name: "Add to request" }).click();
    await pm.page.getByRole("tab", { name: "Remove a stakeholder" }).click();
    await pm.page.getByLabel("Stakeholder to remove").selectOption({ label: "Venue Manager" });
    await pm.page.getByRole("button", { name: "Add to request" }).click();
    await expect(pm.page.getByTestId("change-ops")).toContainText("Legal Counsel");
    await pm.page.getByRole("button", { name: "Show the impact" }).click();
    const preview = pm.page.getByTestId("change-preview").getByTestId("impact-governance");
    await expect(preview).toContainText("1 added");
    await expect(preview).toContainText("1 removed");
    await pm.page.getByRole("button", { name: "Raise the request" }).click();
    await expect(card(pm.page, "Reshape the stakeholder group")).toBeVisible();

    // The Org Admin approves it; the register and the baseline follow.
    await admin.page.goto(`/projects/${id}/changes`);
    const adminCard = card(admin.page, "Reshape the stakeholder group");
    await expect(adminCard.getByTestId("impact-governance")).toContainText("1 added");
    await adminCard.getByRole("button", { name: "Approve and create baseline version 2" }).click();
    await expect(adminCard).toHaveAttribute("data-status", "APPROVED", { timeout: 30_000 });
    await expect
      .poll(async () => ({
        legal: await prisma.stakeholder.count({ where: { projectId: id, name: "Legal Counsel" } }),
        venue: await prisma.stakeholder.count({ where: { projectId: id, name: "Venue Manager" } }),
      }))
      .toEqual({ legal: 1, venue: 0 });
  } finally {
    await pm.context.close();
    await admin.context.close();
  }
});
