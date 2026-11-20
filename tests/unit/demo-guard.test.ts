import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { snapshotDifferences, takeDemoSnapshot, type DemoSnapshot } from "../helpers/demo-snapshot";

/**
 * The browser tests leave the shared demo organization as they found it (Phase 10, slice B2): the built-in Event template
 * said "Used 52 times" there, every use made by one browser test. `tests/helpers/demo-guard.ts` compares a snapshot of the
 * organization from before the run with one from after it and fails the run on any difference. These tests check the
 * comparison and that the guard is wired in.
 */
const base: DemoSnapshot = {
  settings: { name: "Demo Organization", quadrantThreshold: 4, ragAmberPct: 95, ragRedPct: 85 },
  people: ["admin@demo.test ORG_ADMIN language=-", "pm@demo.test PROJECT_MANAGER language=-"],
  projects: ["p1 BASELINED Annual Partner Conference (demo)"],
  templates: [],
  templateUses: [],
  library: ["Project Sponsor: Funding"],
  calendars: ["Default weekend=5,6 holidays=2027-02-22 Sample public holiday 1"],
  aiProviders: [],
  aiRouting: 0,
  aiPricing: 0,
};

describe("the comparison of two snapshots of the demo organization", () => {
  it("finds nothing when nothing changed", () => {
    expect(snapshotDifferences(base, structuredClone(base))).toEqual([]);
  });

  it("names a use of a template that a test left behind", () => {
    const after = { ...base, templateUses: ["built-in EVENT_CONFERENCE: 1"] };
    expect(snapshotDifferences(base, after)).toEqual([
      'templateUses: added ["built-in EVENT_CONFERENCE: 1"]',
    ]);
  });

  it("names a counter that went up as the old line removed and the new one added", () => {
    const before = { ...base, templateUses: ["built-in EVENT_CONFERENCE: 53"] };
    const after = { ...base, templateUses: ["built-in EVENT_CONFERENCE: 54"] };
    expect(snapshotDifferences(before, after)).toEqual([
      'templateUses: added ["built-in EVENT_CONFERENCE: 54"], removed ["built-in EVENT_CONFERENCE: 53"]',
    ]);
  });

  it("names a project left behind, a person switched to Arabic, a setting changed and a provider left configured", () => {
    const after: DemoSnapshot = {
      ...base,
      projects: [...(base.projects as string[]), "p2 PLANNING E2E leftover"],
      people: ["admin@demo.test ORG_ADMIN language=-", "pm@demo.test PROJECT_MANAGER language=ar"],
      settings: { ...(base.settings as object), quadrantThreshold: 3 },
      aiProviders: ["OPENAI enabled -"],
    };
    const said = snapshotDifferences(base, after);
    expect(said).toHaveLength(4);
    expect(said.join("\n")).toContain('projects: added ["p2 PLANNING E2E leftover"]');
    expect(said.join("\n")).toContain("pm@demo.test PROJECT_MANAGER language=ar");
    expect(said.join("\n")).toContain('"quadrantThreshold":3');
    expect(said.join("\n")).toContain('aiProviders: added ["OPENAI enabled -"]');
  });

  it("names a holiday or a library role that was removed and not put back", () => {
    const after = { ...base, library: [], calendars: ["Default weekend=5,6 holidays="] };
    const said = snapshotDifferences(base, after);
    expect(said).toEqual([
      'library: removed ["Project Sponsor: Funding"]',
      'calendars: added ["Default weekend=5,6 holidays="], removed ["Default weekend=5,6 holidays=2027-02-22 Sample public holiday 1"]',
    ]);
  });
});

describe("a snapshot of the demo organization", () => {
  // A stand-in for the database, with one row of each kind the snapshot reads.
  const fake = (uses: { templateId: string | null; builtIn: string | null }[]) =>
    ({
      organization: {
        findFirst: async () => ({ id: "o1", name: "Demo Organization", quadrantThreshold: 4 }),
      },
      membership: {
        findMany: async () => [
          { role: "PROJECT_MANAGER", user: { email: "pm@demo.test", locale: null } },
        ],
      },
      project: { findMany: async () => [{ id: "p1", name: "Demo", status: "BASELINED" }] },
      template: {
        findMany: async () => [{ id: "t9", name: "Mine", visibility: "PRIVATE", archivedAt: null }],
      },
      templateUse: { findMany: async () => uses },
      stakeholderLibraryEntry: {
        findMany: async () => [{ roleName: "Board", isExternal: false, defaultConcerns: "Risk" }],
      },
      calendar: {
        findMany: async () => [
          {
            name: "Default",
            weekendDays: [6, 5],
            holidays: [{ name: "Holiday", date: new Date("2027-02-22T00:00:00Z") }],
          },
        ],
      },
      aIProviderConfig: { findMany: async () => [] },
      aICapabilityRouting: { count: async () => 0 },
      aIModelPricing: { count: async () => 0 },
    }) as never;

  it("counts the uses of each template, built-in or not", async () => {
    const snap = await takeDemoSnapshot(
      fake([
        { templateId: null, builtIn: "EVENT_CONFERENCE" },
        { templateId: null, builtIn: "EVENT_CONFERENCE" },
        { templateId: "t9", builtIn: null },
      ])
    );
    expect(snap?.templateUses).toEqual(["built-in EVENT_CONFERENCE: 2", "template t9: 1"]);
    expect(snap?.projects).toEqual(["p1 BASELINED Demo"]);
    expect(snap?.templates).toEqual(["t9 PRIVATE Mine"]);
    expect(snap?.people).toEqual(["pm@demo.test PROJECT_MANAGER language=-"]);
    expect(snap?.library).toEqual(["Board: Risk"]);
    expect(snap?.calendars).toEqual(["Default weekend=5,6 holidays=2027-02-22 Holiday"]);
    expect(snap?.settings).toEqual({ name: "Demo Organization", quadrantThreshold: 4 });
  });

  it("one more use is a difference the guard reports", async () => {
    const before = (await takeDemoSnapshot(fake([])))!;
    const after = (await takeDemoSnapshot(
      fake([{ templateId: null, builtIn: "EVENT_CONFERENCE" }])
    ))!;
    expect(snapshotDifferences(before, after)).toEqual([
      'templateUses: added ["built-in EVENT_CONFERENCE: 1"]',
    ]);
  });
});

describe("the guard is part of every browser-test run", () => {
  it("is the global setup of the browser tests, and fails the run with what changed", () => {
    expect(fs.readFileSync("playwright.config.ts", "utf8")).toContain(
      'globalSetup: "./tests/helpers/demo-guard.ts"'
    );
    const guard = fs.readFileSync("tests/helpers/demo-guard.ts", "utf8");
    expect(guard).toContain("takeDemoSnapshot");
    expect(guard).toContain("snapshotDifferences(before, after)");
    expect(guard).toMatch(/if \(changed\.length\)\s+throw new Error\(/);
    // no way to switch it off
    expect(guard).not.toMatch(/process\.env/);
  });

  it("the snapshot holds the template uses, the parts a person sees, and nothing that only records activity", () => {
    const snap = fs.readFileSync("tests/helpers/demo-snapshot.ts", "utf8");
    for (const part of [
      "templateUse",
      "project.findMany",
      "template.findMany",
      "membership.findMany",
      "stakeholderLibraryEntry",
      "calendar.findMany",
      "aIProviderConfig",
    ])
      expect(snap, part).toContain(part);
    expect(snap).not.toMatch(/auditLog\.|aIGenerationLog\.|loginAttempt\./);
  });
});
