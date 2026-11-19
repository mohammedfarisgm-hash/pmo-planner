import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { seedPlan } from "../helpers/seed-plan";
import { uniqueTag } from "../helpers/unique-tag";

/**
 * Phase 9, the template library in a real browser: save a project as a template, find it, filter, preview, rename,
 * duplicate, archive and restore, share it as an administrator, import an exported file, and the people who have no
 * template access. Needs the demo seed. Everything it creates is removed afterwards.
 */
const prisma = new PrismaClient();
const tag = uniqueTag();
const projectNames: string[] = [];

test.afterAll(async () => {
  await prisma.template.deleteMany({ where: { name: { contains: String(tag) } } });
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

async function signedIn(browser: Browser, email: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await login(page, email);
  return { page, context };
}

async function sourceProject() {
  const owner = await prisma.user.findUniqueOrThrow({ where: { email: "pm@demo.test" } });
  const name = `E2E Template source ${tag}`;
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
      wizardStep: 7,
      startDate: new Date("2027-03-07T00:00:00Z"),
    },
  });
  await prisma.projectMember.create({ data: { projectId: p.id, userId: owner.id, role: "OWNER" } });
  await seedPlan(prisma, p.id, { eventFlags: true });
  return { id: p.id, name };
}

const row = (page: Page, name: string) =>
  page.getByTestId("template-row").filter({ has: page.getByRole("link", { name, exact: true }) });

test("save as template, find, filter, preview, rename, copy, archive, share and import", async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const src = await sourceProject();
  const pm = await signedIn(browser, "pm@demo.test");
  const page = pm.page;
  const NAME = `Conference pattern ${tag}`;

  // --- Save a project as a template (the control is on every project page).
  await page.goto(`/projects/${src.id}`);
  await page.getByTestId("save-as-template").locator("summary").click();
  // The person is asked to check the descriptions: names of outside people may still be copied.
  await expect(page.getByTestId("save-template-warning")).toContainText("Check the descriptions");
  await page.getByLabel("Template name").fill(NAME);
  await page.getByLabel("Description (optional)").fill("Two-day event pattern");
  await page.getByRole("button", { name: "Save template" }).click();
  await page.waitForURL(/saved=/);
  // The project page says so (a project that is still being planned: the message is above "no baseline yet").
  await expect(page.getByTestId("saved-notice")).toContainText(
    "Saved as a template. Find it under Templates."
  );
  await expect(page.getByTestId("not-baselined")).toBeVisible();

  // --- It is in my templates, private, with its counts and no uses yet.
  await page.goto("/templates");
  await expect(page.getByRole("heading", { name: /^Template library$/ })).toBeVisible();
  const mine = page.getByTestId("templates-mine");
  await expect(row(page, NAME)).toBeVisible();
  await expect(row(page, NAME)).toHaveAttribute("data-kind", "PRIVATE");
  await expect(row(page, NAME).getByTestId("template-counts")).toContainText("event days");
  await expect(row(page, NAME).getByTestId("template-usage")).toContainText("Used 0 times");
  await expect(mine).toContainText("Two-day event pattern");
  // 13 built-in templates are there and cannot be renamed or archived.
  await expect(page.getByTestId("templates-builtin").getByTestId("template-row")).toHaveCount(13);
  const builtIn = page.getByTestId("templates-builtin").getByTestId("template-row").first();
  await expect(builtIn.getByRole("button", { name: "Archive" })).toHaveCount(0);
  await expect(builtIn.getByText("Rename")).toHaveCount(0);

  // --- Filter by project type.
  await page.getByLabel("Project type").selectOption("OFFICE_RELOCATION");
  await page.getByRole("button", { name: "Filter" }).click();
  await expect(page.getByTestId("templates-builtin").getByTestId("template-row")).toHaveCount(1);
  await expect(row(page, NAME)).toHaveCount(0);
  await page.getByLabel("Project type").selectOption("");
  await page.getByRole("button", { name: "Filter" }).click();
  await expect(row(page, NAME)).toBeVisible();

  // --- Preview: the structure, never a date or a person.
  await row(page, NAME).getByTestId("template-name").click();
  await expect(page.getByTestId("template-title")).toHaveText(NAME);
  await expect(page.getByTestId("preview-workstream").first()).toBeVisible();
  expect(await page.getByTestId("preview-activity").count()).toBeGreaterThan(30);
  await expect(page.getByTestId("template-preview")).toContainText("Execute Day 1");
  await expect(page.getByTestId("template-preview")).toContainText(
    "As late as possible before the event"
  );
  await expect(page.getByTestId("template-preview")).toContainText("On the last event day");
  // The CONTENT never holds a date. (The version history below it lists when the template itself was replaced: metadata
  // about the template, not content of the project, so it is left out of this check; its own screen test covers it.)
  const content = await page.getByTestId("template-preview").evaluate((el) => {
    const copy = el.cloneNode(true) as HTMLElement;
    copy.querySelector('[data-testid="template-versions"]')?.remove();
    return copy.textContent ?? "";
  });
  expect(content.length).toBeGreaterThan(500);
  expect(content).not.toMatch(/\d{4}-\d{2}-\d{2}/);

  // --- Rename.
  await page.goto("/templates");
  const RENAMED = `Conference pattern v2 ${tag}`;
  await row(page, NAME).getByText("Rename").click();
  await row(page, NAME).getByLabel("Name").fill(RENAMED);
  await row(page, NAME).getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status")).toContainText("renamed");
  await expect(row(page, RENAMED)).toBeVisible();
  await expect(row(page, NAME)).toHaveCount(0);

  // --- Duplicate.
  await row(page, RENAMED).getByRole("button", { name: "Duplicate" }).click();
  await expect(page.getByRole("status")).toContainText("Copied");
  await expect(row(page, `${RENAMED} (copy)`)).toBeVisible();

  // --- Archive hides it; "Show archived" brings it back; restore.
  await row(page, `${RENAMED} (copy)`).getByRole("button", { name: "Archive" }).click();
  await expect(page.getByRole("status")).toContainText("archived");
  await expect(row(page, `${RENAMED} (copy)`)).toHaveCount(0);
  await page.getByLabel("Show archived").check();
  await page.getByRole("button", { name: "Filter" }).click();
  await expect(row(page, `${RENAMED} (copy)`)).toHaveAttribute("data-archived", "true");
  await row(page, `${RENAMED} (copy)`).getByRole("button", { name: "Restore" }).click();
  await expect(page.getByRole("status")).toContainText("restored");

  // --- The owner cannot share it (that is an administrator's decision).
  await expect(
    row(page, RENAMED).getByRole("button", { name: /Share with organization/ })
  ).toHaveCount(0);

  // --- An administrator sees it, shares it, and the PM then finds it under "Shared".
  const ad = await signedIn(browser, "admin@demo.test");
  await ad.page.goto("/templates");
  const others = ad.page.getByTestId("templates-others");
  await expect(row(ad.page, RENAMED)).toBeVisible();
  await expect(others).toContainText(RENAMED);
  await row(ad.page, RENAMED).getByRole("button", { name: "Share with organization" }).click();
  await expect(ad.page.getByRole("status")).toContainText("Shared");
  await expect(ad.page.getByTestId("templates-shared")).toContainText(RENAMED);
  await ad.context.close();

  // --- Import a template file exported from the app.
  const download = await page.request.get(
    `/api/templates/${encodeURIComponent((await row(page, RENAMED).getAttribute("data-ref")) ?? "")}/export`
  );
  expect(download.status()).toBe(200);
  expect(download.headers()["content-disposition"]).toContain(".template.json");
  const body = await download.body();
  expect(JSON.parse(body.toString("utf8")).format).toBe("pmo-planner-template");
  await page.goto("/templates");
  await page.getByTestId("template-import").locator('input[type="file"]').setInputFiles({
    name: "pattern.template.json",
    mimeType: "application/json",
    buffer: body,
  });
  await page.getByTestId("template-import").getByRole("button", { name: "Import" }).click();
  await expect(page.getByRole("status")).toContainText("imported");
  // The import is a second private template with the same name; the shared one is the first.
  await expect(
    page.getByTestId("templates-mine").getByRole("link", { name: RENAMED, exact: true })
  ).toHaveCount(1);
  // A file that is not a template is refused with a message.
  await page
    .getByTestId("template-import")
    .locator('input[type="file"]')
    .setInputFiles({
      name: "bad.json",
      mimeType: "application/json",
      buffer: Buffer.from("{ not a template"),
    });
  await page.getByTestId("template-import").getByRole("button", { name: "Import" }).click();
  await expect(page.locator("p[role=alert]")).toContainText("not valid JSON");
  await pm.context.close();
});

test("people without template access get a 404, and a private template is not reachable by others", async ({
  browser,
}) => {
  const NAME = `Private pattern ${tag}`;
  const owner = await prisma.user.findUniqueOrThrow({ where: { email: "pm@demo.test" } });
  const t = await prisma.template.create({
    data: {
      organizationId: owner.organizationId!,
      name: NAME,
      projectType: "CUSTOM",
      visibility: "PRIVATE",
      structure: { schemaVersion: 1 },
      createdById: owner.id,
    },
  });
  const member = await signedIn(browser, "member@demo.test");
  const res = await member.page.goto("/templates");
  expect(res?.status()).toBe(404);
  const api = await member.page.request.get(`/api/templates/builtin:CUSTOM/export`);
  expect(api.status()).toBe(404);
  await member.context.close();

  // A different PM in the same organization: the library does not list it, the address does not open it.
  const admin = await prisma.user.findUniqueOrThrow({ where: { email: "admin@demo.test" } });
  expect(admin.organizationId).toBe(owner.organizationId);
  const viewer = await signedIn(browser, "viewer@demo.test");
  expect((await viewer.page.goto("/templates"))?.status()).toBe(404);
  expect((await viewer.page.goto(`/templates/${t.id}`))?.status()).toBe(404);
  await viewer.context.close();
});

test("Save as template says what happened on the project page: saved (with the way to the library), or why not", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const pm = await signedIn(browser, "pm@demo.test");
  const page = pm.page;
  // The seeded demo project: baselined, so the message sits above its dashboard. Only a template is made from it.
  const demo = await prisma.project.findFirstOrThrow({
    where: { name: "Annual Partner Conference (demo)" },
  });
  const NAME = `Confirmed pattern ${tag}`;
  const open = async (path: string) => {
    await page.goto(path);
    await page.getByTestId("save-as-template").locator("summary").click();
    await expect(page.getByLabel("Template name")).toBeVisible();
  };
  try {
    // --- Saved. The control is in the header of every tab; the answer is shown on the project's dashboard.
    await open(`/projects/${demo.id}/gantt`);
    await page.getByLabel("Template name").fill(NAME);
    await page.getByRole("button", { name: "Save template" }).click();
    await page.waitForURL(/saved=/);
    const notice = page.getByTestId("saved-notice");
    await expect(notice).toBeVisible();
    await expect(notice).toHaveAttribute("role", "status");
    await expect(notice).toContainText(
      "Saved as a template. Find it under Templates. Check its descriptions: names of people the project does not know"
    );
    // "before you save" is what the form says; it would be wrong once the template exists
    await expect(notice).not.toContainText("before you save");
    await expect(page.getByTestId("error-notice")).toHaveCount(0);
    await expect(page.getByTestId("stat-forecast")).toBeVisible(); // the dashboard is still there, under the message
    expect(await prisma.template.count({ where: { name: NAME } })).toBe(1);
    // The message leads to the library, where the template is.
    await notice.getByRole("link", { name: "Open Templates" }).click();
    await page.waitForURL("**/templates");
    await expect(row(page, NAME)).toBeVisible();
    // The message is gone once the person moves on (it is not shown again on the project's other pages).
    await page.goto(`/projects/${demo.id}`);
    await expect(page.getByTestId("stat-forecast")).toBeVisible();
    await expect(page.getByTestId("saved-notice")).toHaveCount(0);

    // --- Refused: a name must not hold an e-mail address. The page says why, and nothing is saved.
    const BAD = `Ask someone-${tag}@example.test`;
    await open(`/projects/${demo.id}`);
    await page.getByLabel("Template name").fill(BAD);
    await page.getByRole("button", { name: "Save template" }).click();
    await page.waitForURL(/error=/);
    const refused = page.getByTestId("error-notice");
    await expect(refused).toHaveAttribute("role", "alert");
    await expect(refused).toHaveText("A template name cannot contain an e-mail address");
    await expect(page.getByTestId("saved-notice")).toHaveCount(0);
    expect(await prisma.template.count({ where: { name: { contains: `someone-${tag}` } } })).toBe(
      0
    );
  } finally {
    await pm.context.close();
  }
});

test("version history: update a template from a project, see both versions, restore the first", async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const src = await sourceProject();
  const pm = await signedIn(browser, "pm@demo.test");
  const page = pm.page;
  const NAME = `Versioned pattern ${tag}`;
  try {
    // A template made from the project.
    await page.goto(`/projects/${src.id}`);
    await page.getByTestId("save-as-template").locator("summary").click();
    await page.getByLabel("Template name").fill(NAME);
    await page.getByRole("button", { name: "Save template" }).click();
    await page.waitForURL(/saved=/);
    await page.goto("/templates");
    await row(page, NAME).getByTestId("template-name").click();
    const versions = page.getByTestId("template-versions");
    await expect(versions.getByTestId("version-row")).toHaveCount(1);
    await expect(versions).toContainText("Version 1 (current)");

    // Change the project (one more work package), then replace the template's content from it.
    const ws = await prisma.workstream.findFirstOrThrow({ where: { projectId: src.id } });
    await prisma.activity.create({
      data: {
        projectId: src.id,
        workstreamId: ws.id,
        wbsCode: "9.1",
        name: "Extra work package for the version test",
        processGroup: "EXECUTING",
        durationO: 2,
        durationM: 3,
        durationP: 5,
        order: 999,
      },
    });
    await page.reload();
    const form = page.getByTestId("update-from-project");
    await form.getByLabel("Project").selectOption({ label: src.name });
    await form.getByLabel("Note (optional)").fill("Added a work package");
    await form.getByRole("button", { name: "Update from this project" }).click();
    await page.waitForURL(/saved=/);
    await expect(versions.getByTestId("version-row")).toHaveCount(2);
    await expect(versions).toContainText("Version 2 (current)");
    await expect(versions.locator('[data-version="1"]')).toContainText("Added a work package");
    await expect(page.getByTestId("template-preview")).toContainText(
      "Extra work package for the version test"
    );

    // Restore version 1: the extra work package is gone again, and there are three versions.
    await versions.getByRole("button", { name: "Restore version 1" }).click();
    await page.waitForURL(/saved=/);
    await expect(versions.getByTestId("version-row")).toHaveCount(3);
    await expect(versions).toContainText("Version 3 (current)");
    await expect(page.getByTestId("template-preview")).not.toContainText(
      "Extra work package for the version test"
    );
  } finally {
    await pm.context.close();
  }
});
