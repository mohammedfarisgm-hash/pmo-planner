import { afterEach, describe, expect, it, vi } from "vitest";
import { decideProduction, isProduction, isTestMode } from "@/lib/test-mode";

// "Production" is decided in one place. A production build can never be made test-capable by an environment variable
// (Next compiles NODE_ENV into a literal "production" in every build); the browser tests' compiled build is the one narrow
// exception: it carries an explicit build marker AND must be run with a non-production runtime NODE_ENV and APP_E2E=1.
afterEach(() => vi.unstubAllEnvs());

const base = {
  compiledNodeEnv: "production",
  e2eBuild: false,
  runtimeNodeEnv: "production",
  appE2e: undefined,
};

describe("decideProduction", () => {
  it("a dev server and Vitest are not production", () => {
    expect(decideProduction({ ...base, compiledNodeEnv: "development" })).toBe(false);
    expect(decideProduction({ ...base, compiledNodeEnv: "test" })).toBe(false);
    expect(decideProduction({ ...base, compiledNodeEnv: undefined })).toBe(false);
  });

  it("a normal production build is production, with every test switch set and whatever the runtime says", () => {
    for (const runtimeNodeEnv of ["production", "test", "development", undefined])
      expect(
        decideProduction({ ...base, runtimeNodeEnv, appE2e: "1" }),
        String(runtimeNodeEnv)
      ).toBe(true);
  });

  it("the E2E build, run by the E2E launcher (runtime NODE_ENV is not production, APP_E2E=1), is not production", () => {
    expect(decideProduction({ ...base, e2eBuild: true, runtimeNodeEnv: "test", appE2e: "1" })).toBe(
      false
    );
    expect(
      decideProduction({ ...base, e2eBuild: true, runtimeNodeEnv: "development", appE2e: "1" })
    ).toBe(false);
  });

  it("the E2E build is production unless ALL of that holds", () => {
    // next start forces NODE_ENV=production
    expect(
      decideProduction({ ...base, e2eBuild: true, runtimeNodeEnv: "production", appE2e: "1" })
    ).toBe(true);
    // APP_E2E is missing or not "1"
    expect(
      decideProduction({ ...base, e2eBuild: true, runtimeNodeEnv: "test", appE2e: undefined })
    ).toBe(true);
    expect(
      decideProduction({ ...base, e2eBuild: true, runtimeNodeEnv: "test", appE2e: "true" })
    ).toBe(true);
    // no runtime environment name at all
    expect(
      decideProduction({ ...base, e2eBuild: true, runtimeNodeEnv: undefined, appE2e: "1" })
    ).toBe(true);
  });
});

describe("isProduction and isTestMode in this process", () => {
  it("under Vitest: not production, test mode on", () => {
    expect(isProduction()).toBe(false);
    expect(isTestMode()).toBe(true);
  });
  it("a production NODE_ENV turns both: production, and no test mode, whatever else is set", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("APP_E2E", "1");
    expect(isProduction()).toBe(true);
    expect(isTestMode()).toBe(false);
  });
});

describe("the E2E build marker (next.config.ts)", () => {
  it("is empty in every build but the one made with PMO_E2E_BUILD=1", async () => {
    vi.resetModules();
    vi.stubEnv("PMO_E2E_BUILD", "");
    expect(((await import("../../next.config")).default.env ?? {}).PMO_E2E_BUILD).toBe("");
    vi.resetModules();
    vi.stubEnv("PMO_E2E_BUILD", "true"); // only the exact value counts
    expect(((await import("../../next.config")).default.env ?? {}).PMO_E2E_BUILD).toBe("");
    vi.resetModules();
    vi.stubEnv("PMO_E2E_BUILD", "1");
    expect(((await import("../../next.config")).default.env ?? {}).PMO_E2E_BUILD).toBe("1");
  });
});
