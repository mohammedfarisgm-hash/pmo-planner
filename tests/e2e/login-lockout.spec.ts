import "dotenv/config";
import bcrypt from "bcryptjs";
import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";
import { hydrated } from "../helpers/e2e-ready";
import { uniqueTag } from "../helpers/unique-tag";

/**
 * Phase 10: the sign-in lockout through the real login form and the Org Admin's users page. A throwaway user in the demo
 * organization is locked by five wrong passwords; the right password is then refused with the wait; the demo Org Admin unlocks
 * the user; the user signs in. (The rules are unit-tested, and the sign-in path and its tenant rules are integration-tested.)
 */
const prisma = new PrismaClient();
const tag = uniqueTag();
const email = `e2e-lock-${tag}@demo.test`;
const PASSWORD = "Lockout1234!";
let userId = "";

test.beforeAll(async () => {
  const admin = await prisma.user.findUniqueOrThrow({ where: { email: "admin@demo.test" } });
  const user = await prisma.user.create({
    data: {
      organizationId: admin.organizationId!,
      name: "E2E Lockout",
      email,
      passwordHash: await bcrypt.hash(PASSWORD, 10),
    },
  });
  userId = user.id;
  await prisma.membership.create({
    data: { organizationId: admin.organizationId!, userId: user.id, role: "TEAM_MEMBER" },
  });
  // Every browser test signs in from the same address: start from a clean slate for the address rule.
  await prisma.loginAttempt.deleteMany({});
});

test.afterAll(async () => {
  await prisma.loginAttempt.deleteMany({});
  await prisma.user.deleteMany({ where: { id: userId } });
  await prisma.$disconnect();
});

// The form clears itself after a failed attempt: fill both fields every time.
async function attempt(page: Page, password: string, as = email) {
  // The previous attempt is over when its response has come back and React has reset the form (empty email, button free).
  // Typing before that lets the reset wipe what was typed and the next submit is empty: nothing is sent, nothing is recorded.
  await expect(page.getByLabel("Email")).toHaveValue("");
  await expect(page.getByRole("button", { name: "Sign in" })).toBeEnabled();
  await page.getByLabel("Email").fill(as);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

test("five wrong passwords lock the account, the right one is refused with the wait, an Org Admin unlocks it", async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  await page.goto("/login");
  await hydrated(page.getByLabel("Email"));
  const recorded = () => prisma.loginAttempt.count({ where: { email } });

  // Four wrong passwords: each one just says so, and says the same thing every time.
  for (let i = 1; i <= 4; i++) {
    await attempt(page, `wrong-password-${i}`);
    await expect.poll(recorded, { timeout: 15_000 }).toBe(i);
    await expect(page.getByText("Invalid email or password")).toBeVisible();
  }
  // The fifth is still just a wrong password ...
  await attempt(page, "wrong-password-5");
  await expect.poll(recorded, { timeout: 15_000 }).toBe(5);
  // ... and now the account is locked: even the RIGHT password is refused, with the wait.
  await attempt(page, PASSWORD);
  await expect(
    page.getByText(/Too many failed sign-in attempts\. Try again in 1[45] minutes\./)
  ).toBeVisible({
    timeout: 15_000,
  });
  await expect(page).toHaveURL(/\/login/);
  expect(await recorded()).toBe(5); // a refused attempt is not recorded: waiting is not extended by trying

  // A name nobody has gets the same wall (nothing to learn about who has an account).
  const ghost = `nobody-${tag}@demo.test`;
  for (let i = 0; i < 5; i++) {
    await attempt(page, `guess-${i}-password`, ghost);
    await expect
      .poll(() => prisma.loginAttempt.count({ where: { email: ghost } }), { timeout: 15_000 })
      .toBe(i + 1);
  }
  await attempt(page, "one-more-guess", ghost);
  await expect(
    page.getByText(/Too many failed sign-in attempts\. Try again in 1[45] minutes\./)
  ).toBeVisible({ timeout: 15_000 });

  // The Org Admin sees who is locked and unlocks them.
  const ctx = await browser.newContext();
  const adminPage = await ctx.newPage();
  try {
    await adminPage.goto("/login");
    await hydrated(adminPage.getByLabel("Email"));
    await adminPage.getByLabel("Email").fill("admin@demo.test");
    await adminPage.getByLabel("Password").fill("Demo1234!");
    await adminPage.getByRole("button", { name: "Sign in" }).click();
    await adminPage.waitForURL("**/dashboard");
    await adminPage.goto("/admin/users");
    const row = adminPage.getByRole("row").filter({ hasText: email });
    await expect(row.getByTestId("locked-badge")).toContainText(
      "Locked after too many failed attempts"
    );
    await row.getByRole("button", { name: "Unlock" }).click();
    await expect(
      adminPage.getByRole("row").filter({ hasText: email }).getByTestId("locked-badge")
    ).toHaveCount(0);
    // Other users are never shown as locked.
    await expect(adminPage.getByTestId("locked-badge")).toHaveCount(0);
  } finally {
    await ctx.close();
  }

  // The user signs in with the right password.
  await page.goto("/login");
  await hydrated(page.getByLabel("Email"));
  await attempt(page, PASSWORD);
  await page.waitForURL("**/dashboard");
});
