import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";

// A real production server (see playwright.prod.config.ts) started with the test-only switches in its environment on
// purpose: it must refuse them, loudly, and keep working.
const prisma = new PrismaClient();
const name = `Prod smoke ${Date.now()}`;

test.afterAll(async () => {
  await prisma.project.deleteMany({ where: { name } });
  await prisma.$disconnect();
});

test("a production server refuses the test-only switches, and still works", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill("pm@demo.test");
  await page.getByLabel("Password").fill("Demo1234!");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/dashboard");

  // Both stray switches are refused, loudly, on every signed-in page.
  const clock = page.getByTestId("test-clock-warning");
  await expect(clock).toContainText("APP_FIXED_TODAY=2027-04-12");
  await expect(clock).toContainText("ignored");
  const ai = page.getByTestId("test-ai-warning");
  await expect(ai).toContainText("AI_DEFAULT_PROVIDER=none");
  await expect(ai).toContainText("refused");

  // The app still works: a project can be created. The AI step then fails with the refusal itself, never by quietly using a
  // template or the Mock provider.
  await page.goto("/projects/new");
  await page.getByLabel("Project or event name").fill(name);
  await page
    .getByLabel("What do you want to achieve?")
    .fill("A two-day partner conference for 300 attendees with venue, agenda and registration.");
  await page.getByRole("button", { name: "Next: clarifying questions" }).click();
  await page.waitForURL("**/wizard/2");
  await expect(
    page.getByText("AI_DEFAULT_PROVIDER=none is a test-only switch and is refused").first()
  ).toBeVisible({ timeout: 30_000 });
});
