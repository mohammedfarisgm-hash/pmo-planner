import { describe, expect, it } from "vitest";
import { isTestLeftover, targetProblem } from "@/lib/demo/data";

// The demo-data command deletes data: where it may run, and what counts as a leftover, are rules with tests.
describe("where the demo-data command may run", () => {
  const ok = (databaseUrl: string, over: Partial<Parameters<typeof targetProblem>[0]> = {}) =>
    targetProblem({ databaseUrl, nodeEnv: "development", allowRemote: false, ...over });

  it("this machine and the compose network are fine", () => {
    for (const host of ["localhost", "127.0.0.1", "postgres"])
      expect(ok(`postgresql://u:p@${host}:5432/db`)).toBeNull();
    expect(ok("postgresql://pmo:pmo_dev_password@localhost:54329/pmo_planner")).toBeNull();
  });

  it("refuses production, whatever the database", () => {
    expect(ok("postgresql://u:p@localhost:5432/db", { nodeEnv: "production" })).toMatch(
      /production/
    );
    expect(
      ok("postgresql://u:p@localhost:5432/db", { nodeEnv: "production", allowRemote: true })
    ).toMatch(/production/);
  });

  it("refuses another machine unless it is told it may", () => {
    const url = "postgresql://u:p@db.example.com:5432/db";
    expect(ok(url)).toMatch(/db\.example\.com/);
    expect(ok(url, { allowRemote: true })).toBeNull();
  });

  it("refuses a missing or broken DATABASE_URL", () => {
    expect(
      targetProblem({ databaseUrl: undefined, nodeEnv: "development", allowRemote: true })
    ).toMatch(/not set/);
    expect(ok("not a url")).toMatch(/valid/);
  });
});

describe("what a test leftover is", () => {
  it("only a name that STARTS with 'E2E '", () => {
    expect(isTestLeftover("E2E Keyboard wbs 1730000000")).toBe(true);
    expect(isTestLeftover("E2E Large 1")).toBe(true);
    expect(isTestLeftover("Annual Partner Conference test run 5")).toBe(false);
    expect(isTestLeftover("My E2E project")).toBe(false);
    expect(isTestLeftover("E2E")).toBe(false);
    expect(isTestLeftover("e2e lower case")).toBe(false);
  });
});
