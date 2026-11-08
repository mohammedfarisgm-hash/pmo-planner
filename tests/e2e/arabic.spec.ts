import "dotenv/config";
import bcrypt from "bcryptjs";
import AxeBuilder from "@axe-core/playwright";
import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";
import { hydrated } from "../helpers/e2e-ready";
import { seedPlan } from "../helpers/seed-plan";

/**
 * Phase 10, Arabic: the language switch (a visitor's cookie, a signed-in person's saved choice), right to left, Western
 * digits, the Gantt in Arabic, and axe on Arabic pages. A throwaway Project Manager keeps the shared demo user's language
 * untouched (the other browser tests run in English at the same time).
 */
const prisma = new PrismaClient();
const tag = Date.now();
const email = `e2e-ar-${tag}@demo.test`;
const PASSWORD = "Arabic1234!";
const projectName = `E2E Arabic ${tag}`;
let userId = "";
let projectId = "";
const ARABIC_INDIC = /[٠-٩۰-۹]/;

// One worker runs the whole file: the throwaway user and project are made once.
test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  const admin = await prisma.user.findUniqueOrThrow({ where: { email: "admin@demo.test" } });
  const user = await prisma.user.create({
    data: {
      organizationId: admin.organizationId!,
      name: "E2E Arabic PM",
      email,
      passwordHash: await bcrypt.hash(PASSWORD, 10),
    },
  });
  userId = user.id;
  await prisma.membership.create({
    data: { organizationId: admin.organizationId!, userId, role: "PROJECT_MANAGER" },
  });
  const p = await prisma.project.create({
    data: {
      organizationId: admin.organizationId!,
      ownerId: userId,
      name: projectName,
      description: "A two-day company conference for 300 employees.",
      type: "EVENT_CONFERENCE",
      scale: "MEDIUM",
      status: "PLANNING",
      wizardStep: 6,
      startDate: new Date("2027-04-18T00:00:00Z"),
      eventStartDate: new Date("2027-09-16T00:00:00Z"),
      eventFinishDate: new Date("2027-09-17T00:00:00Z"),
    },
  });
  projectId = p.id;
  await prisma.projectMember.create({ data: { projectId, userId, role: "OWNER" } });
  await seedPlan(prisma, projectId, { eventFlags: true });
  await prisma.loginAttempt.deleteMany({});
});

test.afterAll(async () => {
  await prisma.project.deleteMany({ where: { id: projectId } });
  await prisma.user.deleteMany({ where: { id: userId } });
  await prisma.$disconnect();
});

const pageState = (page: Page) =>
  page.evaluate(() => ({
    lang: document.documentElement.lang,
    dir: document.documentElement.dir,
  }));

test("a visitor switches the sign-in page to Arabic and back; the page turns right to left", async ({
  page,
}) => {
  await page.goto("/login");
  await hydrated(page.getByLabel("Email"));
  expect(await pageState(page)).toEqual({ lang: "en", dir: "ltr" });
  await page.getByRole("button", { name: /Switch language to/ }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("تسجيل الدخول");
  expect(await pageState(page)).toEqual({ lang: "ar", dir: "rtl" });
  await expect(page.getByLabel("البريد الإلكتروني")).toBeVisible();
  // It sticks across a reload (a cookie), and the other language is offered, in its own script.
  await page.reload();
  expect(await pageState(page)).toEqual({ lang: "ar", dir: "rtl" });
  await page.getByRole("button", { name: /English/ }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Sign in to PMO Planner");
  expect(await pageState(page)).toEqual({ lang: "en", dir: "ltr" });
});

test("a signed-in person's choice is saved on them, in Arabic every screen is right to left with Western digits, and the Gantt still draws", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const problems: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(m.text().slice(0, 200));
  });
  page.on("pageerror", (e) => problems.push(String(e).slice(0, 200)));

  await page.goto("/login");
  await hydrated(page.getByLabel("Email"));
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/dashboard");
  expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).locale).toBeNull();

  await page.getByRole("button", { name: /Switch language to/ }).click();
  await expect(page.getByRole("link", { name: "مهامي" })).toBeVisible();
  await expect
    .poll(async () => (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).locale)
    .toBe("ar");
  expect(await pageState(page)).toEqual({ lang: "ar", dir: "rtl" });
  // The role is a word in Arabic, never the enum value.
  await expect(page.locator("header")).toContainText("مدير المشروع");
  await expect(page.locator("header")).not.toContainText("PROJECT_MANAGER");

  // Step 6 saves the schedule; then the Gantt.
  await page.goto(`/projects/${projectId}/wizard/6`);
  await page.getByTestId("save-schedule").click();
  await page.waitForURL("**/wizard/7", { timeout: 60_000 });
  await page.goto(`/projects/${projectId}/gantt`);
  const gantt = page.getByTestId("gantt");
  await expect(gantt).toBeVisible();
  await expect(page.getByTestId("gantt-list-row").first()).toBeVisible();
  expect(await gantt.getAttribute("dir")).toBe("ltr"); // a figure with a left-to-right time axis
  expect(await pageState(page)).toEqual({ lang: "ar", dir: "rtl" });
  expect(await page.locator("body").innerText()).not.toMatch(ARABIC_INDIC);

  // Back to English from the switch, saved again.
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.getByRole("link", { name: "My tasks" })).toBeVisible();
  await expect
    .poll(async () => (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).locale)
    .toBe("en");

  // No hydration or React errors came out of any of it (the first version nested a form in a form).
  expect(problems.filter((p) => !/favicon|Failed to load resource/.test(p))).toEqual([]);
});

test.describe("axe on Arabic pages", () => {
  for (const light of [true, false])
    test(`sign-in page in Arabic, ${light ? "light" : "dark"}`, async ({ page }) => {
      await page
        .context()
        .addCookies([{ name: "pmo_locale", value: "ar", domain: "localhost", path: "/" }]);
      await page.addInitScript(
        (theme) => localStorage.setItem("theme", theme),
        light ? "light" : "dark"
      );
      await page.goto("/login");
      await hydrated(page.getByLabel("البريد الإلكتروني"));
      const r = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      expect(r.violations.map((v) => `${v.id}: ${v.nodes[0]?.html.slice(0, 100)}`)).toEqual([]);
    });
});

test.describe("signed-in screens in Arabic", () => {
  for (const theme of ["light", "dark"])
    test(`dashboard, my tasks and onboarding words are Arabic, dates use 0-9, axe is clean (${theme})`, async ({
      page,
    }) => {
      await prisma.user.update({ where: { id: userId }, data: { locale: "ar" } });
      // A visitor who has not signed in yet sees the language of this browser (the cookie), not the person's saved one.
      await page
        .context()
        .addCookies([{ name: "pmo_locale", value: "ar", domain: "localhost", path: "/" }]);
      await page.addInitScript((th) => localStorage.setItem("theme", th), theme);
      await page.goto("/login");
      await hydrated(page.getByLabel("البريد الإلكتروني"));
      await page.getByLabel("البريد الإلكتروني").fill(email);
      await page.getByLabel("كلمة المرور").fill(PASSWORD);
      await page.getByRole("button", { name: "تسجيل الدخول" }).click();
      await page.waitForURL("**/dashboard");
      expect(await pageState(page)).toEqual({ lang: "ar", dir: "rtl" });
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("المشاريع");
      // The project type is a word in Arabic, never the enum value.
      await expect(page.locator("main")).toContainText("فعالية / مؤتمر");
      await expect(page.locator("main")).not.toContainText("EVENT_CONFERENCE");
      await expect(page.getByLabel("البحث في المشاريع")).toBeVisible();
      const axe = async () =>
        (
          await new AxeBuilder({ page })
            .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
            .analyze()
        ).violations.map((v) => `${v.id}: ${v.nodes[0]?.html.slice(0, 100)}`);
      expect(await axe()).toEqual([]);
      await page.goto("/my-tasks");
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("مهامي");
      await expect(page.locator("main")).toContainText("حتى تاريخ");
      await expect(page.locator("main")).toContainText("متأخرة");
      expect(await page.locator("main").innerText()).not.toMatch(ARABIC_INDIC);
      expect(await axe()).toEqual([]);
    });
});
