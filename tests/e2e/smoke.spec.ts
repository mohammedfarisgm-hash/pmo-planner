import { test, expect } from "@playwright/test";

/**
 * Minimal smoke test for Phase 0. This will be expanded in Phase 10 into
 * the full wizard -> baseline -> progress -> export flow, run against the
 * Mock AI provider per CLAUDE.md.
 */
test("home page responds", async ({ page }) => {
  const response = await page.goto("/");
  expect(response?.status()).toBeLessThan(500);
});
