import "dotenv/config";
import bcrypt from "bcryptjs";
import AxeBuilder from "@axe-core/playwright";
import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";
import { SERVER_ROUND_TRIP, hydrated, themeSettled } from "../helpers/e2e-ready";
import { seedPlan } from "../helpers/seed-plan";
import { uniqueTag } from "../helpers/unique-tag";

/**
 * Phase 10, Arabic: the language switch (a visitor's cookie, a signed-in person's saved choice), right to left, Western
 * digits, the Gantt in Arabic, and axe on Arabic pages. A throwaway Project Manager keeps the shared demo user's language
 * untouched (the other browser tests run in English at the same time).
 */
const prisma = new PrismaClient();
const tag = uniqueTag();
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
      await themeSettled(page);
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
      const axe = async () => {
        await themeSettled(page);
        return (
          await new AxeBuilder({ page })
            .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
            .analyze()
        ).violations.map((v) => `${v.id}: ${v.nodes[0]?.html.slice(0, 100)}`);
      };
      expect(await axe()).toEqual([]);
      await page.goto("/my-tasks");
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("مهامي");
      await expect(page.locator("main")).toContainText("حتى تاريخ");
      await expect(page.locator("main")).toContainText("متأخرة");
      expect(await page.locator("main").innerText()).not.toMatch(ARABIC_INDIC);
      expect(await axe()).toEqual([]);
    });
});

/**
 * Slice 7c: the new-project form and the wizard, Steps 1 to 7, in Arabic. Each step shows its own words in Arabic (the
 * names of activities and roles stay as they were written), reads right to left, keeps 0-9, and passes axe.
 */
test.describe("the wizard in Arabic", () => {
  const signInArabic = async (page: Page, theme: string) => {
    await prisma.user.update({ where: { id: userId }, data: { locale: "ar" } });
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
  };
  const axe = async (page: Page) => {
    await themeSettled(page);
    return (
      await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze()
    ).violations.map((v) => `${v.id}: ${v.nodes[0]?.html.slice(0, 100)}`);
  };
  // Words of the English screens that must not be left on an Arabic one (activity and role names are not in this list).
  const ENGLISH_LEFT =
    /Next: |Back to schedule|Draft saved|Saving\.\.\.|New project|Work breakdown|Stakeholders|Timeline|Working calendar|Estimates and buffer|Schedule summary|Critical path|Approval gates|Risk register \(|Communication plan \(|Milestones and gates|Latest safe start|working days|Power \/ interest/;

  test.beforeAll(async () => {
    // Every step may be opened, and Step 4 has someone to show on the grid.
    await prisma.project.update({ where: { id: projectId }, data: { wizardStep: 7 } });
    await prisma.stakeholder.deleteMany({ where: { projectId, name: "Arabic Grid Check" } });
    await prisma.stakeholder.create({
      data: {
        projectId,
        name: "Arabic Grid Check",
        roleTitle: "Checks the grid",
        power: 3,
        interest: 3,
        quadrant: "MONITOR",
      },
    });
  });

  for (const theme of ["light", "dark"])
    test(`Steps 1 to 7 read right to left in Arabic, with 0-9 and a clean axe (${theme})`, async ({
      page,
    }) => {
      test.setTimeout(240_000);
      const problems: string[] = [];
      page.on("console", (m) => {
        if (m.type() === "error") problems.push(m.text().slice(0, 200));
      });
      page.on("pageerror", (e) => problems.push(String(e).slice(0, 200)));
      await signInArabic(page, theme);

      const open = async (step: number) => {
        await page.goto(`/projects/${projectId}/wizard/${step}`);
        // The wizard of a project that exists is headed by its name, in both languages (slice B2).
        await expect(page.getByRole("heading", { level: 1 })).toHaveText(projectName);
        expect(await pageState(page)).toEqual({ lang: "ar", dir: "rtl" });
      };
      const checked = async (step: number) => {
        const text = await page.locator("main").innerText();
        expect(text, `step ${step}: digits`).not.toMatch(ARABIC_INDIC);
        expect(text.match(ENGLISH_LEFT)?.[0] ?? null, `step ${step}: English left`).toBeNull();
        expect(await axe(page), `step ${step}: axe`).toEqual([]);
      };

      // The form for a new project (nothing is saved).
      await page.goto("/projects/new");
      await expect(page.getByLabel("اسم المشروع أو الفعالية")).toBeVisible();
      await expect(page.getByLabel("القالب")).toContainText("فعالية / مؤتمر"); // a built-in template, by its Arabic name
      await expect(page.getByRole("button", { name: "التالي: الأسئلة التوضيحية" })).toBeVisible();
      await checked(0);

      await open(1);
      await expect(page.getByLabel("اسم المشروع أو الفعالية")).toHaveValue(projectName);
      await expect(page.getByLabel("نوع المشروع")).toContainText("فعالية / مؤتمر");
      await expect(page.getByLabel("منصبك")).toContainText("مدير مشروع");
      await checked(1);

      await open(2);
      // The first visit asks for the questions by itself: wait for the RESULT (the empty page shows for a moment first).
      await expect(page.locator("main")).toContainText("هذه الأسئلة تهم فقط حيث يغيّر الجواب خطتك");
      await expect(page.getByRole("button", { name: "اسأل مجدداً" })).toBeVisible({
        timeout: SERVER_ROUND_TRIP,
      });
      await expect(page.getByText(/^لماذا نسأل: /).first()).toBeVisible();
      await expect(page.getByLabel("إجابة السؤال 1")).toBeVisible();
      await checked(2);

      await open(3);
      await expect(page.locator("main")).toContainText("من مسارات العمل");
      await expect(page.locator("main")).toContainText("بوابة");
      const details = page.getByRole("button", { name: /^إظهار تفاصيل / }).first();
      await hydrated(details);
      await details.click();
      await expect(page.getByText("مجموعة العمليات")).toBeVisible();
      await expect(page.getByText("الأنشطة السابقة")).toBeVisible();
      await checked(3);

      await open(4);
      await expect(page.getByRole("heading", { name: "شبكة القوة / الاهتمام" })).toBeVisible();
      // The grid mirrors: interest rises to the LEFT, and so does the arrow key.
      const chip = page.locator('[data-testid="grid-chip"][data-stakeholder="Arabic Grid Check"]');
      await hydrated(chip);
      await expect(chip).toContainText("قوة 3 · اهتمام 3");
      await chip.focus();
      await page.keyboard.press("ArrowLeft");
      await expect(chip).toContainText("قوة 3 · اهتمام 4");
      await page.keyboard.press("ArrowRight");
      await expect(chip).toContainText("قوة 3 · اهتمام 3");
      await expect(chip).toHaveAccessibleName(/القوة 3، الاهتمام 3، مراقبة/);
      await expect(page.getByRole("region", { name: "سجل أصحاب المصلحة" })).toContainText("داعم");
      await checked(4);

      await open(5);
      await expect(page.getByRole("heading", { name: "التواريخ" })).toBeVisible();
      await expect(page.getByRole("heading", { name: "تقويم العمل" })).toBeVisible();
      await expect(page.getByTestId("calendar-weekend")).toContainText("الجمعة والسبت");
      await expect(page.getByTestId("timeline-summary")).toContainText("للتحضير");
      await expect(page.getByTestId("timeline-summary")).toContainText("تستمر الفعالية");
      await expect(page.getByTestId("latest-safe-start")).toContainText("آخر بداية آمنة");
      await checked(5);

      await open(6);
      const summary = page.getByTestId("schedule-summary");
      await expect(summary).toContainText("بداية العمل");
      await expect(summary).toContainText("بداية الفعالية");
      await expect(summary).toContainText("سبتمبر 2027"); // the event month, in Arabic words with 0-9
      await expect(summary).toContainText("يوم عمل");
      await expect(page.getByTestId("gantt")).toBeVisible();
      await expect(page.getByTestId("gates-table")).toContainText("المعتمِد");
      await checked(6);

      await open(7);
      await expect(page.getByRole("tab", { name: /مصفوفة RACI/ })).toBeVisible();
      await page.getByRole("tab", { name: /سجل المخاطر/ }).click();
      await expect(page.getByText("لا توجد مخاطر بعد.")).toBeVisible();
      await page.getByRole("tab", { name: /خطة التواصل/ }).click();
      await expect(page.getByText("لا توجد بنود تواصل بعد.")).toBeVisible();
      await page.getByRole("tab", { name: /المعالم والبوابات/ }).click();
      await expect(page.getByRole("heading", { name: "بوابات الاعتماد" })).toBeVisible();
      await expect(page.getByRole("heading", { name: "الاعتماد وخط الأساس" })).toBeVisible();
      await checked(7);

      expect(problems.filter((p) => !/favicon|Failed to load resource/.test(p))).toEqual([]);
    });
});

/**
 * Slice 7d: the project workspace (dashboard, Gantt, progress, history, changes, exports, team), the template library and
 * the admin screens in Arabic. The workspace is looked at on the seeded demo project (baselined, with change requests and
 * progress): the throwaway Project Manager is made an Editor of it for this file only and nothing is changed in it. The
 * admin screens need an Org Admin: a second throwaway user, who only looks.
 */
test.describe("the workspace, templates and admin in Arabic", () => {
  const adminEmail = `e2e-ar-admin-${tag}@demo.test`;
  let adminId = "";
  let demoId = "";

  const signIn = async (page: Page, who: string, theme: string) => {
    await page
      .context()
      .addCookies([{ name: "pmo_locale", value: "ar", domain: "localhost", path: "/" }]);
    await page.addInitScript((th) => localStorage.setItem("theme", th), theme);
    await page.goto("/login");
    await hydrated(page.getByLabel("البريد الإلكتروني"));
    await page.getByLabel("البريد الإلكتروني").fill(who);
    await page.getByLabel("كلمة المرور").fill(PASSWORD);
    await page.getByRole("button", { name: "تسجيل الدخول" }).click();
    await page.waitForURL("**/dashboard");
  };
  const axe = async (page: Page) => {
    await themeSettled(page);
    return (
      await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze()
    ).violations.map((v) => `${v.id}: ${v.nodes[0]?.html.slice(0, 100)}`);
  };
  // Words of the English screens that must not be left on an Arabic one (names written by people are not in this list).
  const ENGLISH_LEFT =
    /All projects|Schedule health|Forecast finish|Progress by workstream|Top risks|Upcoming milestones|Against baseline|Show baseline|Show actual|Assigned to|Planned finish|Baseline versions|Compare versions|Change control|Waiting for a decision|Raise a change request|Finish date|Critical path|Download \.|Template library|Built-in templates|Stakeholder roles|Version history|Add user|Calendars and holidays|Stakeholder library|Organization settings|AI providers and models|Usage and costs|Save settings|Default provider/;
  const checked = async (page: Page, what: string) => {
    expect(await pageState(page), `${what}: direction`).toEqual({ lang: "ar", dir: "rtl" });
    const text = await page.locator("main").innerText();
    expect(text, `${what}: digits`).not.toMatch(ARABIC_INDIC);
    expect(text.match(ENGLISH_LEFT)?.[0] ?? null, `${what}: English left`).toBeNull();
    expect(await axe(page), `${what}: axe`).toEqual([]);
  };

  test.beforeAll(async () => {
    const admin = await prisma.user.findUniqueOrThrow({ where: { email: "admin@demo.test" } });
    const demo = await prisma.project.findFirstOrThrow({
      where: { organizationId: admin.organizationId!, name: "Annual Partner Conference (demo)" },
    });
    demoId = demo.id;
    await prisma.user.update({ where: { id: userId }, data: { locale: "ar" } });
    await prisma.projectMember.create({ data: { projectId: demoId, userId, role: "EDITOR" } });
    const second = await prisma.user.create({
      data: {
        organizationId: admin.organizationId!,
        name: "E2E Arabic Admin",
        email: adminEmail,
        locale: "ar",
        passwordHash: await bcrypt.hash(PASSWORD, 10),
      },
    });
    adminId = second.id;
    await prisma.membership.create({
      data: { organizationId: admin.organizationId!, userId: adminId, role: "ORG_ADMIN" },
    });
  });

  test.afterAll(async () => {
    await prisma.projectMember.deleteMany({ where: { projectId: demoId, userId } });
    await prisma.user.deleteMany({ where: { id: adminId } });
  });

  for (const theme of ["light", "dark"])
    test(`every tab of a baselined project, and the template library (${theme})`, async ({
      page,
    }) => {
      test.setTimeout(240_000);
      const problems: string[] = [];
      page.on("console", (m) => {
        if (m.type() === "error") problems.push(m.text().slice(0, 200));
      });
      page.on("pageerror", (e) => problems.push(String(e).slice(0, 200)));
      await signIn(page, email, theme);
      const base = `/projects/${demoId}`;

      await page.goto(base);
      const nav = page.getByRole("navigation", { name: "المشروع" });
      for (const tab of [
        "لوحة المتابعة",
        "مخطط جانت",
        "التقدم",
        "السجل",
        "التغييرات",
        "التصدير",
        "الفريق",
      ])
        await expect(nav.getByRole("link", { name: tab, exact: true })).toBeVisible();
      await expect(page.getByTestId("project-status")).toHaveText("معتمد بخط أساس");
      await expect(page.getByTestId("stat-rag")).toContainText("صحة الجدول");
      await expect(page.getByTestId("stat-forecast")).toContainText("2027"); // a date, in Arabic words with 0-9
      // What the baseline set aside as contingency and what is left of it, in the words of the Arabic exports.
      const contingency = page.getByTestId("contingency-line");
      await expect(contingency).toContainText("خُصص للاحتياطي");
      expect(await contingency.innerText()).toMatch(/والمتبقي منها \d+|ولم يبقَ منها شيء/);
      expect(await contingency.innerText()).not.toMatch(/set aside|contingency| left/);
      await expect(page.getByRole("heading", { name: "التقدم حسب مسار العمل" })).toBeVisible();
      await expect(page.getByRole("heading", { name: "أهم المخاطر" })).toBeVisible();
      await checked(page, "dashboard");

      await page.goto(`${base}/gantt`);
      await expect(page.getByTestId("gantt")).toBeVisible();
      await expect(page.getByRole("button", { name: "أسابيع" })).toBeVisible();
      await expect(page.getByLabel(/^إظهار خط الأساس/)).toBeVisible();
      await expect(page.getByLabel("إظهار الفعلي")).toBeVisible();
      await checked(page, "gantt");

      await page.goto(`${base}/progress`);
      await expect(page.getByRole("button", { name: "كل الأعمال" })).toBeVisible();
      await expect(page.getByTestId("progress-table")).toContainText("النهاية المخططة");
      await checked(page, "progress");

      await page.goto(`${base}/history`);
      await expect(page.getByRole("heading", { name: "نسخ خط الأساس" })).toBeVisible();
      await expect(page.getByTestId("baseline-versions")).toContainText("النسخة 1");
      await checked(page, "history");

      await page.goto(`${base}/changes`);
      await expect(page.getByRole("heading", { name: "ضبط التغييرات" })).toBeVisible();
      await expect(page.getByRole("heading", { name: /^بانتظار القرار/ })).toBeVisible();
      await expect(page.getByRole("heading", { name: "رفع طلب تغيير" })).toBeVisible();
      await expect(page.getByRole("tab", { name: "إضافة نشاط" })).toBeVisible();
      await checked(page, "changes");

      await page.goto(`${base}/exports`);
      await expect(page.getByRole("heading", { name: "التصدير" })).toBeVisible();
      await expect(page.getByTestId("export-excel")).toContainText("تنزيل .xlsx");
      await expect(page.getByTestId("export-list")).toContainText("مصنف Excel");
      await checked(page, "exports");

      await page.goto(`${base}/team`);
      // The tab's title is a second-level heading under the project's name (slice B).
      await expect(page.getByRole("heading", { level: 2, name: "الفريق" })).toBeVisible();
      await expect(page.getByTestId("team-row").first()).toContainText("المالك");
      await checked(page, "team");

      await page.goto("/templates");
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("مكتبة القوالب");
      const builtIn = page.getByTestId("templates-builtin");
      await expect(builtIn.getByRole("heading")).toContainText("القوالب المدمجة");
      await expect(builtIn.getByTestId("template-name").first()).toHaveText("فعالية / مؤتمر");
      await expect(builtIn.getByTestId("template-counts").first()).toContainText("نشاطاً");
      await checked(page, "templates");

      await page.goto(`/templates/${encodeURIComponent("builtin:EVENT_CONFERENCE")}`);
      await expect(page.getByTestId("template-title")).toHaveText("فعالية / مؤتمر");
      await expect(page.getByRole("heading", { name: "هيكل العمل" })).toBeVisible();
      // Durations are counted in Arabic ("3 أيام", "يومان"); the names of the work stay as the plan wrote them.
      await expect(page.getByTestId("preview-workstream").first()).toContainText(
        /أيام|يومان|يوم واحد/
      );
      await checked(page, "template preview");

      expect(problems.filter((p) => !/favicon|Failed to load resource/.test(p))).toEqual([]);
    });

  for (const theme of ["light", "dark"])
    test(`the admin screens (${theme})`, async ({ page }) => {
      test.setTimeout(180_000);
      await signIn(page, adminEmail, theme);
      const pages: [string, string, string][] = [
        ["/admin/users", "المستخدمون", "إضافة مستخدم"],
        ["/admin/ai", "مزوّدو الذكاء الاصطناعي ونماذجه", "المزوّد الافتراضي وسلسلة البدائل"],
        ["/admin/ai/usage", "استخدام الذكاء الاصطناعي وتكاليفه", "حسب المزوّد"],
        ["/admin/calendars", "التقاويم والعطل", "العطلة الأسبوعية:"],
        ["/admin/library", "مكتبة أصحاب المصلحة", "إضافة دور"],
        ["/admin/settings", "إعدادات المؤسسة", "حفظ الإعدادات"],
      ];
      for (const [path, heading, other] of pages) {
        await page.goto(path);
        await expect(page.getByRole("heading", { level: 1 })).toContainText(heading);
        await expect(page.locator("main")).toContainText(other);
        await checked(page, path);
      }
      // The role of a user is a word in Arabic, and the weekdays of a calendar are Arabic too.
      await page.goto("/admin/users");
      await expect(page.locator("main")).toContainText("مسؤول المؤسسة");
      await page.goto("/admin/calendars");
      await expect(page.getByTestId("calendar").first()).toContainText("الجمعة");
    });
});

/**
 * Slice 7e: sentences that services and rules write (feasibility options, their changes and risk notes, the event-at-risk
 * line, schedule conflicts) are said in Arabic on the screen. A plan whose event is far too soon shows all of them on
 * Step 6.
 */
test.describe("sentences written by the server, in Arabic", () => {
  const lateName = `E2E Arabic late ${tag}`;
  let lateId = "";
  // English that the scheduler and the option builder write; none of it may be left (activity names are quoted).
  const SERVER_ENGLISH =
    /Move the event later|Start earlier|Reduce scope|Add resources|Increase parallelization|Remove the buffer|Reduce contingency|Extend the finish|negative float|cannot be finished|Event at risk|working days?\b|Defer "|Shorten "|Start "|Start on |Keep the plan|Only possible|Removes deliverables|More people|Everything fixed/;

  test.beforeAll(async () => {
    const admin = await prisma.user.findUniqueOrThrow({ where: { email: "admin@demo.test" } });
    const p = await prisma.project.create({
      data: {
        organizationId: admin.organizationId!,
        ownerId: userId,
        name: lateName,
        description: "A two-day company conference for 300 employees.",
        type: "EVENT_CONFERENCE",
        scale: "MEDIUM",
        status: "PLANNING",
        wizardStep: 6,
        startDate: new Date("2027-04-18T00:00:00Z"),
        // Two weeks of preparation for a plan that needs months: the event is at risk.
        eventStartDate: new Date("2027-05-04T00:00:00Z"),
        eventFinishDate: new Date("2027-05-05T00:00:00Z"),
        eventFlexible: true,
      },
    });
    lateId = p.id;
    await prisma.projectMember.create({ data: { projectId: lateId, userId, role: "OWNER" } });
    await seedPlan(prisma, lateId, { eventFlags: true });
    await prisma.user.update({ where: { id: userId }, data: { locale: "ar" } });
  });

  test.afterAll(async () => {
    await prisma.project.deleteMany({ where: { id: lateId } });
    // the copy of a built-in template the second test makes
    await prisma.template.deleteMany({ where: { createdById: userId } });
  });

  test("Step 6 of a plan that cannot be ready: the warning, every option and its changes are Arabic", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page
      .context()
      .addCookies([{ name: "pmo_locale", value: "ar", domain: "localhost", path: "/" }]);
    await page.addInitScript(() => localStorage.setItem("theme", "light"));
    await page.goto("/login");
    await hydrated(page.getByLabel("البريد الإلكتروني"));
    await page.getByLabel("البريد الإلكتروني").fill(email);
    await page.getByLabel("كلمة المرور").fill(PASSWORD);
    await page.getByRole("button", { name: "تسجيل الدخول" }).click();
    await page.waitForURL("**/dashboard");

    await page.goto(`/projects/${lateId}/wizard/6`);
    const warning = page.getByTestId("feasibility-warning");
    await expect(warning).toBeVisible();
    await expect(page.getByTestId("event-at-risk")).toContainText("الفعالية معرّضة للخطر");
    await expect(warning.getByRole("heading", { level: 2 })).toHaveText(
      "هذه الخطة لن تكون جاهزة في وقت الفعالية"
    );
    // The event may move (the project says its date is flexible): that option is offered, in Arabic, with its figures.
    const move = page.getByTestId("option-extend");
    await expect(move.getByRole("heading")).toHaveText("تأخير الفعالية");
    await expect(move).toContainText(
      /أبقِ الخطة كما هي وانقل الفعالية إلى أبكر تاريخ مناسب: 2027-\d\d-\d\d - 2027-\d\d-\d\d/
    );
    await expect(move).toContainText("الخطر: كل ما هو مرتبط بتاريخ الفعالية");
    const options = page.locator('[data-testid^="option-"]:not([data-testid$="-preview"])');
    expect(await options.count()).toBeGreaterThanOrEqual(3);
    const text = await warning.innerText();
    expect(text.match(SERVER_ENGLISH)?.[0] ?? null).toBeNull();
    expect(text).not.toMatch(ARABIC_INDIC);
    // A change an option proposes names the work as the plan wrote it, inside an Arabic sentence.
    await expect(page.getByTestId("option-defer")).toContainText(/تأجيل "/);
    const conflicts = page.getByTestId("conflicts");
    if (await conflicts.count()) {
      const said = await conflicts.innerText();
      expect(said.match(SERVER_ENGLISH)?.[0] ?? null).toBeNull();
      expect(said).toMatch(/[؀-ۿ]/);
    }
    await themeSettled(page);
    const r = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(r.violations.map((v) => `${v.id}: ${v.nodes[0]?.html.slice(0, 100)}`)).toEqual([]);
  });

  /**
   * Slice 7f: what the server answers with. A refused action (the same blackout date twice), a "saved" message carried in
   * the address (a template copied) and the lines of a generation's stream are Arabic for an Arabic reader.
   */
  test("a refused action, a saved message and a generation's progress lines are Arabic", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page
      .context()
      .addCookies([{ name: "pmo_locale", value: "ar", domain: "localhost", path: "/" }]);
    await page.addInitScript(() => localStorage.setItem("theme", "light"));
    await page.goto("/login");
    await hydrated(page.getByLabel("البريد الإلكتروني"));
    await page.getByLabel("البريد الإلكتروني").fill(email);
    await page.getByLabel("كلمة المرور").fill(PASSWORD);
    await page.getByRole("button", { name: "تسجيل الدخول" }).click();
    await page.waitForURL("**/dashboard");

    // 1. A server action refuses: the timeline step, the same blackout date a second time.
    await page.goto(`/projects/${lateId}/wizard/5`);
    const blackouts = page.getByTestId("project-blackouts");
    const add = page.getByRole("button", { name: "إضافة يوم محظور" });
    await hydrated(add);
    const addBlackout = async () => {
      await page.getByLabel("تاريخ اليوم المحظور").fill("2027-04-20");
      await page.getByLabel("سبب الحظر").fill("Venue closed");
      await add.click();
    };
    await addBlackout();
    await expect(blackouts).toContainText("Venue closed");
    await addBlackout();
    const refused = page.getByRole("alert").filter({ hasText: "يوم محظور" });
    await expect(refused).toHaveText("ذلك التاريخ يوم محظور في هذا المشروع بالفعل");
    expect(await page.locator("main").innerText()).not.toMatch(/already a blackout/);

    // 2. A "saved" message carried in the address: a built-in template copied to the person's own.
    await page.goto(`/templates/${encodeURIComponent("builtin:EVENT_CONFERENCE")}`);
    const copy = page.getByRole("button", { name: "نسخ", exact: true });
    await hydrated(copy);
    await copy.click();
    await page.waitForURL(/saved=/);
    // the address carries the sentence as the server wrote it; the page says it in the reader's language
    expect(decodeURIComponent(page.url())).toContain("Copied to your templates.");
    await expect(page.getByRole("status").filter({ hasText: "قوالبك" })).toHaveText(
      "تم النسخ إلى قوالبك."
    );
    expect(await page.locator("main").innerText()).not.toMatch(/Copied to your templates/);

    // 2b. "Save as template" on a project page: the confirmation is on the page, in Arabic, with the way to the library.
    await page.goto(`/projects/${lateId}`);
    await page.getByTestId("save-as-template").locator("summary").click();
    await page.getByRole("button", { name: "حفظ القالب" }).click();
    await page.waitForURL(/saved=/);
    const savedNotice = page.getByTestId("saved-notice");
    await expect(savedNotice).toContainText("حُفظ كقالب. تجده ضمن القوالب. راجع أوصافه:");
    await expect(savedNotice.getByRole("link", { name: "فتح القوالب" })).toHaveAttribute(
      "href",
      "/templates"
    );
    expect(await savedNotice.innerText()).not.toMatch(
      /Saved as a template|Check its descriptions|Open Templates/
    );

    // 3. The lines of a generation's stream (the questions of the intake; the test server's provider answers at once).
    const res = await page.request.post("/api/wizard/generate", {
      data: { task: "questions", projectId: lateId },
    });
    expect(res.ok()).toBe(true);
    const lines = (await res.text())
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { type: string; message?: string; error?: string });
    const progress = lines.filter((l) => l.type === "progress").map((l) => l.message ?? "");
    expect(progress[0]).toBe("جارٍ مراجعة بياناتك...");
    expect(progress.length).toBeGreaterThan(0);
    for (const line of progress) expect(line, line).toMatch(/[؀-ۿ]/);
    expect(progress.join(" ")).not.toMatch(/Reviewing|Contacting|Saving|Refining|Trying/);
    expect(lines.some((l) => l.type === "done")).toBe(true);
  });

  /**
   * Slice A (the last English the application wrote): a note a rule writes is said in Arabic where it is drawn. Here the
   * clean-up of a second copy of a standard item on Step 3: the note is made in the browser and again by the server.
   */
  test("a repair note is Arabic: a second copy of a standard item is merged on Step 3", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const lessons = await prisma.activity.findFirstOrThrow({
      where: { projectId: lateId, standardKey: "LESSONS_LEARNED" },
    });
    const dup = await prisma.activity.create({
      data: {
        projectId: lateId,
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
      data: {
        projectId: lateId,
        successorId: dup.id,
        predecessorId: lessons.id,
        type: "FS",
        lagDays: 0,
      },
    });
    await page
      .context()
      .addCookies([{ name: "pmo_locale", value: "ar", domain: "localhost", path: "/" }]);
    await page.addInitScript(() => localStorage.setItem("theme", "light"));
    await page.goto("/login");
    await hydrated(page.getByLabel("البريد الإلكتروني"));
    await page.getByLabel("البريد الإلكتروني").fill(email);
    await page.getByLabel("كلمة المرور").fill(PASSWORD);
    await page.getByRole("button", { name: "تسجيل الدخول" }).click();
    await page.waitForURL("**/dashboard");

    await page.goto(`/projects/${lateId}/wizard/3`);
    const box = page.getByTestId("cleanup-standard-items");
    // the name a person gave stays; what happened to it is said in Arabic
    await expect(box).toContainText('"Formal Closure/Sign-off" كان نسخة ثانية من');
    await expect(box).toContainText("ودُمج فيه.");
    expect(await box.innerText()).not.toMatch(/was a second copy|merged into it/);
    const button = box.getByRole("button");
    await hydrated(button);
    await button.click();
    const done = page.getByTestId("cleanup-done");
    await expect(done).toContainText("ودُمج فيه.", { timeout: 30_000 });
    expect(await done.innerText()).not.toMatch(/was a second copy|merged into it/);
    await expect(page.getByTestId("cleanup-standard-items")).toHaveCount(0);
    expect(
      await prisma.activity.count({ where: { projectId: lateId, name: "Formal Closure/Sign-off" } })
    ).toBe(0);
  });
});
