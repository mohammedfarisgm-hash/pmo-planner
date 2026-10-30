import fs from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fixToday,
  resetClock,
  setClock,
  strayFixedClock,
  testClockAllowed,
  todayDay,
} from "@/lib/clock";

// A fixed "today" belongs to test runs only. A dev or production server that inherits one would date every export and
// every RAG wrongly, so outside test mode it is ignored (and the app shows a warning banner).
const realToday = () => new Date().toISOString().slice(0, 10);
const outsideTestMode = () => {
  vi.stubEnv("VITEST", "");
  vi.stubEnv("APP_E2E", "");
};

afterEach(() => {
  resetClock();
  vi.unstubAllEnvs();
});

describe("the test clock cannot be active outside test mode", () => {
  it("ignores APP_FIXED_TODAY on a normal server and reports it for the warning banner", () => {
    outsideTestMode();
    vi.stubEnv("APP_FIXED_TODAY", "2027-04-12");
    expect(testClockAllowed()).toBe(false);
    expect(todayDay()).toBe(realToday());
    expect(strayFixedClock()).toBe("2027-04-12");
  });

  it("honours it on the Playwright server (APP_E2E=1) and then shows no warning", () => {
    outsideTestMode();
    vi.stubEnv("APP_E2E", "1");
    vi.stubEnv("APP_FIXED_TODAY", "2027-04-12");
    expect(todayDay()).toBe("2027-04-12");
    expect(strayFixedClock()).toBeNull();
  });

  it("never honours it in production, even with APP_E2E set", () => {
    outsideTestMode();
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("APP_E2E", "1");
    vi.stubEnv("APP_FIXED_TODAY", "2027-04-12");
    expect(todayDay()).toBe(realToday());
    expect(strayFixedClock()).toBe("2027-04-12");
  });

  it("refuses to install a fixed clock outside test mode", () => {
    outsideTestMode();
    expect(() => fixToday("2027-04-12")).toThrow(/test mode/);
    expect(() => setClock(() => new Date())).toThrow(/test mode/);
    expect(setClock(null)).toBeNull(); // removing a clock is always fine
  });

  it("only the Playwright config sets APP_FIXED_TODAY, and it sets APP_E2E with it", () => {
    const cfg = fs.readFileSync("playwright.config.ts", "utf8");
    expect(cfg).toContain("APP_FIXED_TODAY");
    expect(cfg).toContain('APP_E2E: "1"');
    for (const f of [".env", ".env.example", "Dockerfile", "docker-compose.yml"])
      if (fs.existsSync(f)) expect(fs.readFileSync(f, "utf8")).not.toMatch(/^\s*APP_FIXED_TODAY/m);
  });
});
