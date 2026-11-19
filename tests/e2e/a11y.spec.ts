import "dotenv/config";
import AxeBuilder from "@axe-core/playwright";
import { PrismaClient } from "@prisma/client";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { seedPlan } from "../helpers/seed-plan";
import { hydrated } from "../helpers/e2e-ready";
import { uniqueTag } from "../helpers/unique-tag";

/**
 * Phase 10, accessibility: every main page, in light and in dark, checked by axe-core against WCAG 2.1 level A and AA (the
 * rules that can be checked by a program: colour contrast, names and labels, roles, landmarks, headings, language). A
 * violation fails the test and is printed with the rule, how bad it is, how many places and the first of them. What a program
 * cannot judge (is the reading order sensible, does a screen reader announce the change) is not covered here; the keyboard
 * paths are in tests/e2e/keyboard.spec.ts.
 *
 * The projects are made in the database like the other browser tests; the baselined one is baselined through the page.
 */
const prisma = new PrismaClient();
const tag = uniqueTag();
const projectNames: string[] = [];
let planning = ""; // a project in the wizard
let baselined = ""; // a baselined project (workspace pages)
let templateRef = "";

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

async function makeProject(label: string, governance: boolean) {
  const owner = await prisma.user.findUniqueOrThrow({ where: { email: "pm@demo.test" } });
  const name = `E2E A11y ${label} ${tag}`;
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
      startDate: new Date("2027-04-18T00:00:00Z"),
      eventStartDate: new Date("2027-09-16T00:00:00Z"),
      eventFinishDate: new Date("2027-09-17T00:00:00Z"),
    },
  });
  await prisma.projectMember.create({ data: { projectId: p.id, userId: owner.id, role: "OWNER" } });
  await seedPlan(prisma, p.id, { eventFlags: true });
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
  if (governance) {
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
    await prisma.risk.create({
      data: {
        projectId: p.id,
        title: "Venue double-booked",
        description: "The venue is booked for another event on the same dates.",
        category: "EXTERNAL",
        likelihood: 2,
        impact: 5,
        score: 10,
        strategy: "MITIGATE",
        ownerRole: "Project Manager",
      },
    });
  }
  return p.id;
}

test.beforeAll(async ({ browser }: { browser: Browser }) => {
  planning = await makeProject("planning", true);
  baselined = await makeProject("baselined", true);
  // Baseline the second one through the page (schedule first: it is what Step 6 saves).
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  try {
    await login(page, "pm@demo.test");
    await page.goto(`/projects/${baselined}/wizard/6`);
    await page.getByTestId("save-schedule").click();
    await page.waitForURL("**/wizard/7", { timeout: 60_000 });
    await page.getByRole("tab", { name: /Milestones and gates/ }).click();
    await expect(page.getByTestId("blocker")).toHaveCount(0, { timeout: 30_000 });
    await page.getByTestId("approve-button").click();
    await page.getByRole("button", { name: "Yes, set the baseline" }).click();
    await page.waitForURL(`**/projects/${baselined}`, { timeout: 60_000 });
  } finally {
    await ctx.close();
  }
  const t = await prisma.template.create({
    data: {
      organizationId: (await prisma.user.findUniqueOrThrow({ where: { email: "pm@demo.test" } }))
        .organizationId!,
      name: `A11y template ${tag}`,
      projectType: "CUSTOM",
      structure: { schemaVersion: 1 },
      createdById: (await prisma.user.findUniqueOrThrow({ where: { email: "pm@demo.test" } })).id,
    },
  });
  templateRef = t.id;
});

test.afterAll(async () => {
  if (templateRef) await prisma.template.deleteMany({ where: { id: templateRef } });
});

interface PageSpec {
  name: string;
  as: "public" | "pm" | "admin";
  path: () => string;
  /** Something that is on the page once it has loaded. */
  ready?: (page: Page) => Promise<void>;
}

const PAGES: PageSpec[] = [
  { name: "login", as: "public", path: () => "/login" },
  { name: "signup", as: "public", path: () => "/signup" },
  { name: "dashboard (projects list)", as: "pm", path: () => "/dashboard" },
  { name: "my tasks", as: "pm", path: () => "/my-tasks" },
  { name: "new project", as: "pm", path: () => "/projects/new" },
  { name: "template library", as: "pm", path: () => "/templates" },
  { name: "template preview", as: "pm", path: () => "/templates/builtin:EVENT_CONFERENCE" },
  ...[1, 2, 3, 4, 5, 6, 7].map((n) => ({
    name: `wizard step ${n}`,
    as: "pm" as const,
    path: () => `/projects/${planning}/wizard/${n}`,
  })),
  { name: "project dashboard", as: "pm", path: () => `/projects/${baselined}` },
  { name: "project gantt", as: "pm", path: () => `/projects/${baselined}/gantt` },
  { name: "project progress", as: "pm", path: () => `/projects/${baselined}/progress` },
  { name: "project history", as: "pm", path: () => `/projects/${baselined}/history` },
  { name: "project changes", as: "pm", path: () => `/projects/${baselined}/changes` },
  { name: "project team", as: "pm", path: () => `/projects/${baselined}/team` },
  { name: "project exports", as: "pm", path: () => `/projects/${baselined}/exports` },
  { name: "admin users", as: "admin", path: () => "/admin/users" },
  { name: "admin AI providers", as: "admin", path: () => "/admin/ai" },
  { name: "admin stakeholder library", as: "admin", path: () => "/admin/library" },
  { name: "admin calendars", as: "admin", path: () => "/admin/calendars" },
  { name: "admin settings", as: "admin", path: () => "/admin/settings" },
];

const EMAIL = { pm: "pm@demo.test", admin: "admin@demo.test" } as const;

for (const theme of ["light", "dark"] as const) {
  test.describe(`axe, ${theme} theme`, () => {
    for (const spec of PAGES) {
      test(spec.name, async ({ page }) => {
        test.setTimeout(90_000);
        await page.addInitScript((t) => localStorage.setItem("theme", t), theme);
        if (spec.as !== "public") await login(page, EMAIL[spec.as]);
        await page.goto(spec.path());
        await page.waitForLoadState("networkidle");
        await expect(page.locator("main, form").first()).toBeVisible();
        if (theme === "dark") await expect(page.locator("html")).toHaveClass(/dark/);
        else await expect(page.locator("html")).not.toHaveClass(/dark/);

        const results = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
          .analyze();
        const summary = results.violations.map((v) => ({
          rule: v.id,
          impact: v.impact,
          help: v.help,
          places: v.nodes.length,
          first: v.nodes[0]?.target.join(" "),
          html: v.nodes[0]?.html.slice(0, 160),
        }));
        expect(summary, `${spec.name} (${theme})`).toEqual([]);
      });
    }
  });
}

/**
 * The same check on pages in a state a first look does not show: a form open, a row expanded, another tab, a menu. Each state
 * is reached the way a person reaches it.
 */
interface StateSpec {
  name: string;
  as: "pm" | "admin";
  path: () => string;
  reach: (page: Page) => Promise<void>;
}

const STATES: StateSpec[] = [
  {
    name: "wizard step 3, an activity expanded",
    as: "pm",
    path: () => `/projects/${planning}/wizard/3`,
    reach: async (page) => {
      await page
        .getByRole("button", { name: /^Show details for / })
        .first()
        .click();
      await expect(page.getByLabel(/^Add predecessor to /).first()).toBeVisible();
    },
  },
  {
    name: "wizard step 7, risk register",
    as: "pm",
    path: () => `/projects/${planning}/wizard/7`,
    reach: async (page) => {
      await page.getByRole("tab", { name: /Risk register/ }).click();
      await expect(page.getByTestId("risk-list")).toBeVisible();
    },
  },
  {
    name: "wizard step 7, risk expanded",
    as: "pm",
    path: () => `/projects/${planning}/wizard/7`,
    reach: async (page) => {
      await page.getByRole("tab", { name: /Risk register/ }).click();
      await page
        .getByTestId("risk-row")
        .first()
        .getByRole("button", { expanded: false })
        .first()
        .click();
      await expect(page.getByLabel(/Likelihood for/).first()).toBeVisible();
    },
  },
  {
    name: "wizard step 7, communication plan",
    as: "pm",
    path: () => `/projects/${planning}/wizard/7`,
    reach: async (page) => {
      await page.getByRole("tab", { name: /Communication plan/ }).click();
      await expect(page.getByRole("button", { name: "Generate communication plan" })).toBeVisible();
    },
  },
  {
    name: "wizard step 7, milestones and gates",
    as: "pm",
    path: () => `/projects/${planning}/wizard/7`,
    reach: async (page) => {
      await page.getByRole("tab", { name: /Milestones and gates/ }).click();
      await expect(page.getByTestId("approve-panel")).toBeVisible();
    },
  },
  {
    name: "save as template, form open",
    as: "pm",
    path: () => `/projects/${baselined}`,
    reach: async (page) => {
      await page.getByTestId("save-as-template").locator("summary").click();
      await expect(page.getByTestId("save-template-warning")).toBeVisible();
    },
  },
  {
    name: "template library, rename form open",
    as: "pm",
    path: () => "/templates",
    reach: async (page) => {
      await page.getByText("Rename").first().click();
      await expect(page.getByLabel("Description").first()).toBeVisible();
    },
  },
  {
    name: "progress, update form open",
    as: "pm",
    path: () => `/projects/${baselined}/progress`,
    reach: async (page) => {
      await page
        .getByTestId("progress-row")
        .first()
        .getByRole("button", { name: "Update", exact: true })
        .click();
      await expect(page.getByTestId("progress-form")).toBeVisible();
    },
  },
  {
    name: "changes, the request form",
    as: "pm",
    path: () => `/projects/${baselined}/changes`,
    reach: async (page) => {
      // The form is on the page (no button opens it): scroll to it.
      await page.getByTestId("change-form").scrollIntoViewIfNeeded();
      await expect(page.getByTestId("change-form")).toBeVisible();
    },
  },
  {
    name: "gantt, activity panel open",
    as: "pm",
    path: () => `/projects/${baselined}/gantt`,
    reach: async (page) => {
      await page.locator('[data-testid="gantt-list-row"]').nth(3).click();
      await expect(page.getByTestId("activity-panel")).toBeVisible();
    },
  },
  {
    name: "login, wrong password shown",
    as: "pm",
    path: () => "/login",
    reach: async (page) => {
      // An address of this run's own: five wrong passwords for one address within 15 minutes lock it (the app's rule),
      // and a fixed address was locked by the third run of this file in a quarter of an hour.
      await page.getByLabel("Email").fill(`nobody-a11y-${tag}@demo.test`);
      await page.getByLabel("Password").fill("not-the-password");
      await page.getByRole("button", { name: "Sign in" }).click();
      await expect(page.getByText("Invalid email or password")).toBeVisible();
    },
  },
];

for (const theme of ["light", "dark"] as const) {
  test.describe(`axe, states, ${theme} theme`, () => {
    for (const spec of STATES) {
      test(spec.name, async ({ page }) => {
        test.setTimeout(90_000);
        await page.addInitScript((t) => localStorage.setItem("theme", t), theme);
        if (spec.name.startsWith("login")) await page.goto(spec.path());
        else {
          await login(page, EMAIL[spec.as]);
          await page.goto(spec.path());
        }
        await page.waitForLoadState("networkidle");
        await hydratedPage(page);
        await spec.reach(page);
        const results = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
          .analyze();
        const summary = results.violations.map((v) => ({
          rule: v.id,
          impact: v.impact,
          help: v.help,
          places: v.nodes.length,
          first: v.nodes[0]?.target.join(" "),
          html: v.nodes[0]?.html.slice(0, 160),
        }));
        expect(summary, `${spec.name} (${theme})`).toEqual([]);
      });
    }
  });
}

/** Waits until React has taken over the page's first interactive element, so the first click is not lost. */
async function hydratedPage(page: Page) {
  const first = page
    .locator(
      "main button, main a, main input:not([type=hidden]), main select, main summary, main [role=tab]"
    )
    .first();
  await hydrated(first);
}
