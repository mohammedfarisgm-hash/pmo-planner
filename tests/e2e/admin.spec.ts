import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";
import { uniqueTag } from "../helpers/unique-tag";

/**
 * Admin and shell features in a real browser: API keys never reach the page,
 * org settings, logo, calendars, theme toggle, project filters and onboarding.
 * Needs the demo seed (`npm run db:seed`).
 */
const prisma = new PrismaClient();
const tag = uniqueTag();
const createdOrgEmails: string[] = [];

test.afterAll(async () => {
  for (const email of createdOrgEmails) {
    const user = await prisma.user.findUnique({ where: { email } });
    if (user?.organizationId)
      await prisma.organization.delete({ where: { id: user.organizationId } }).catch(() => {});
  }
  await prisma.$disconnect();
});

async function login(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("Demo1234!");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/dashboard");
}

// 1x1 transparent PNG.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64"
);

test("a saved API key is never sent to the browser (pages, RSC payloads, actions)", async ({
  page,
}) => {
  const canary = `sk-CANARY${tag}-zzzzzzzzzzzzzzzz`;
  const bodies: string[] = [];
  page.on("response", async (res) => {
    const type = res.request().resourceType();
    if (["document", "fetch", "xhr"].includes(type)) {
      try {
        bodies.push(await res.text());
      } catch {
        // redirects and aborted requests have no body
      }
    }
  });
  await login(page, "admin@demo.test");
  await page.goto("/admin/ai");
  const card = page.locator("details").filter({ hasText: "OpenAI" }).first();
  await card.locator("summary").click();
  await card.getByLabel("API key").fill(canary);
  await card.getByLabel("Enabled").check();
  await card.getByRole("button", { name: "Save", exact: true }).click();
  await expect(card.getByText(/Saved|saved/).first()).toBeVisible({ timeout: 15_000 });

  // Visit every admin page again after the key exists, then inspect the live DOM too.
  for (const path of ["/admin/ai", "/admin/ai/usage", "/admin/settings", "/dashboard"])
    await page.goto(path);
  await page.goto("/admin/ai");
  bodies.push(await page.content());
  const stored = await prisma.aIProviderConfig.findFirst({
    where: {
      providerId: "OPENAI",
      organization: { users: { some: { email: "admin@demo.test" } } },
    },
  });
  expect(stored?.encryptedCredentials, "key is stored encrypted").toBeTruthy();
  expect(stored?.encryptedCredentials).not.toContain(canary);
  expect(bodies.length).toBeGreaterThan(3);
  for (const b of bodies) expect(b).not.toContain(canary);
  await expect(page.locator(`input[value*="${canary}"]`)).toHaveCount(0);

  // Leave the demo org as we found it.
  if (stored) await prisma.aIProviderConfig.delete({ where: { id: stored.id } });
});

test("org settings, logo, calendar holidays, theme toggle and project filters", async ({
  page,
}) => {
  // A throwaway organization: this test changes org-wide settings (threshold, logo, holidays),
  // which must never leak into other tests that share the demo organization.
  const email = `settings-${tag}@example.test`;
  createdOrgEmails.push(email);
  await page.goto("/signup");
  await page.getByLabel("Organization name").fill(`Settings Co ${tag}`);
  await page.getByLabel("Your name").fill("Owner");
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel(/^Password/).fill("password123");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("**/onboarding");
  await page.goto("/dashboard");
  try {
    // Settings: quadrant threshold, with validation message for a bad value
    await page.getByRole("link", { name: "Settings" }).click();
    await expect(page.getByLabel(/high.*threshold/i)).toHaveValue("4");
    await page.getByLabel(/high.*threshold/i).fill("5");
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect(page.getByRole("status")).toHaveText("Saved.");
    await expect(page.getByLabel(/high.*threshold/i)).toHaveValue("5");
    await page.getByLabel(/high.*threshold/i).evaluate((el: HTMLInputElement) => {
      el.removeAttribute("max");
      el.value = "9";
    });
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect(page.locator('p[role="alert"]')).toBeVisible();

    // Logo: upload shows in the header, a non-image is rejected, removal works
    await page
      .getByLabel("Logo file")
      .setInputFiles({ name: "x.txt", mimeType: "image/png", buffer: Buffer.from("<svg/>") });
    await page.getByRole("button", { name: "Upload logo" }).click();
    await expect(page.locator('p[role="alert"]')).toContainText(/does not match|PNG, JPEG or WebP/);
    await page
      .getByLabel("Logo file")
      .setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: PNG });
    await page.getByRole("button", { name: "Upload logo" }).click();
    await expect(page.getByRole("status")).toHaveText("Saved.");
    await expect(page.getByRole("navigation", { name: "Main" }).locator("img")).toHaveCount(1);
    await page.getByRole("button", { name: "Remove logo" }).click();
    await expect(page.getByRole("navigation", { name: "Main" }).locator("img")).toHaveCount(0);

    // Calendars: add and remove a holiday; the default weekend is Fri+Sat
    await page.getByRole("link", { name: "Calendars" }).click();
    const cal = page.getByTestId("calendar").first();
    await expect(cal.getByLabel("Fri")).toBeChecked();
    await expect(cal.getByLabel("Sat")).toBeChecked();
    await expect(cal.getByLabel("Sun")).not.toBeChecked();
    const holiday = `E2E holiday ${tag}`;
    await cal.getByLabel("Date", { exact: true }).fill("2031-03-04");
    await cal.getByLabel("Holiday name").fill(holiday);
    await cal.getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.getByText(holiday)).toBeVisible();
    await page.getByRole("button", { name: `Remove ${holiday}` }).click();
    await expect(page.getByText(holiday)).toHaveCount(0);

    // Theme toggle flips the dark class and survives a reload
    const html = page.locator("html");
    const wasDark = ((await html.getAttribute("class")) ?? "").includes("dark");
    await page.getByRole("button", { name: "Toggle light/dark mode" }).click();
    if (wasDark) await expect(html).not.toHaveClass(/dark/);
    else await expect(html).toHaveClass(/dark/);
    await page.reload();
    if (wasDark) await expect(html).not.toHaveClass(/dark/);
    else await expect(html).toHaveClass(/dark/);

    // Project filters
    await page.goto("/dashboard");
    await page.getByLabel("Search projects").fill(`no-such-project-${tag}`);
    await page.getByRole("button", { name: "Filter" }).click();
    await expect(page.getByText("No projects match these filters.")).toBeVisible();
    await page.getByRole("link", { name: "Clear" }).click();
    await expect(page.getByText("No projects match these filters.")).toHaveCount(0);
  } finally {
    // Nothing to restore: the organization is deleted in afterAll.
  }
});

test("a new organization lands on onboarding, can skip it, and is not asked again", async ({
  page,
}) => {
  const email = `onboard-${tag}@example.test`;
  createdOrgEmails.push(email);
  await page.goto("/signup");
  await page.getByLabel("Organization name").fill(`Onboard Co ${tag}`);
  await page.getByLabel("Your name").fill("Owner");
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel(/^Password/).fill("password123");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("**/onboarding");
  await expect(page.getByRole("heading", { name: /Welcome to Onboard Co/ })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open AI provider settings" })).toBeVisible();

  await page.goto("/dashboard");
  await expect(page.getByRole("link", { name: "Continue setup" })).toBeVisible();
  await page.goto("/onboarding");
  await page.getByRole("button", { name: "Skip for now" }).click();
  await page.waitForURL("**/dashboard");
  await expect(page.getByRole("link", { name: "Continue setup" })).toHaveCount(0);
  await page.goto("/onboarding");
  await page.waitForURL("**/dashboard"); // finished orgs are sent away
});

test("a Project Manager sees no admin pages", async ({ page }) => {
  await login(page, "pm@demo.test");
  for (const path of ["/admin/settings", "/admin/calendars", "/admin/ai"]) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(404);
  }
  await expect(page.getByRole("link", { name: "Calendars" })).toHaveCount(0);
});

test("the Team page lists the owner, and a foreign project id is a 404", async ({ page }) => {
  await login(page, "admin@demo.test");
  await page.getByRole("link", { name: "Team", exact: true }).first().click();
  await expect(page.getByRole("heading", { name: "Team" })).toBeVisible();
  await expect(page.getByTestId("team-row").first()).toContainText("Owner");
  expect((await page.goto("/projects/does-not-exist/team"))?.status()).toBe(404);
});
