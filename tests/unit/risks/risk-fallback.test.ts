import { describe, expect, it } from "vitest";
import {
  PROJECT_MANAGER_ROLE,
  dedupeRisksByTitle,
  templateRisks,
  topOpenRisks,
  workstreamOwnerRoles,
} from "@/lib/risks/model";
import { risksFromAI } from "@/lib/risks/from-ai";
import { templatePlan } from "@/lib/plan/templates";
import { PROJECT_TYPES } from "@/lib/plan/project-types";

// The built-in risk register: one title once, the universal risks at project level, owners from the workstream.
const norm = (t: string) => t.trim().toLowerCase().replace(/\s+/g, " ");

describe("templateRisks: no repeated titles, generic risks once", () => {
  const plan = templatePlan("EVENT_CONFERENCE");
  const owners = workstreamOwnerRoles(plan.activities);
  const rows = templateRisks(
    plan.workstreams.map((w) => ({ id: w.id, name: w.name })),
    owners
  );

  it("no title appears twice in the project", () => {
    const titles = rows.map((r) => norm(r.title));
    expect(new Set(titles).size).toBe(titles.length);
  });

  it("every project type's register has unique titles", () => {
    for (const type of PROJECT_TYPES) {
      const p = templatePlan(type);
      const r = templateRisks(
        p.workstreams.map((w) => ({ id: w.id, name: w.name })),
        workstreamOwnerRoles(p.activities)
      );
      const titles = r.map((x) => norm(x.title));
      expect(new Set(titles).size, type).toBe(titles.length);
    }
  });

  it("the overrun and people-availability risks appear once, at project level (no workstream)", () => {
    const overrun = rows.filter((r) => /overrun/i.test(r.title));
    const people = rows.filter((r) => /people are not available/i.test(r.title));
    expect(overrun).toHaveLength(1);
    expect(people).toHaveLength(1);
    expect(overrun[0].workstreamId).toBeNull();
    expect(people[0].workstreamId).toBeNull();
    expect(overrun[0].ownerRole).toBe(PROJECT_MANAGER_ROLE);
  });

  it("every workstream still has two to four risks of its own", () => {
    for (const w of plan.workstreams) {
      const n = rows.filter((r) => r.workstreamId === w.id).length;
      expect(n, w.name).toBeGreaterThanOrEqual(2);
      expect(n, w.name).toBeLessThanOrEqual(4);
    }
  });

  it("the owner is the workstream's owner role, the Project Manager only as a last resort", () => {
    const ws = (name: string) => plan.workstreams.find((w) => w.name === name)!.id;
    const ownersOf = (name: string) => [
      ...new Set(rows.filter((r) => r.workstreamId === ws(name)).map((r) => r.ownerRole)),
    ];
    expect(ownersOf("Finance & Procurement")).toEqual(["Finance Partner"]); // cost risks
    expect(ownersOf("Venue & Logistics")).toEqual(["Logistics Lead"]); // venue risks
    expect(ownersOf("Marketing & Registration")).toEqual(["Marketing Lead"]);
    expect(ownersOf("Programme & Content")).toEqual(["Programme Lead"]);
    // Nobody but the PM owns work in a workstream with no other owner: then the PM.
    const lone = templateRisks([{ id: "w", name: "Zzzz" }], new Map());
    expect(
      lone.filter((r) => r.workstreamId === "w").every((r) => r.ownerRole === PROJECT_MANAGER_ROLE)
    ).toBe(true);
  });

  it("workstreamOwnerRoles prefers the role that owns most of the work, and the PM only when alone", () => {
    const m = workstreamOwnerRoles([
      { workstreamId: "a", ownerRole: "Project Manager" },
      { workstreamId: "a", ownerRole: "Project Manager" },
      { workstreamId: "a", ownerRole: "Finance Partner" },
      { workstreamId: "b", ownerRole: "Project Manager" },
      { workstreamId: "c", ownerRole: "" },
    ]);
    expect(m.get("a")).toBe("Finance Partner");
    expect(m.get("b")).toBe("Project Manager");
    expect(m.has("c")).toBe(false);
  });
});

describe("risksFromAI: titles once, generics at project level", () => {
  const wsList = [
    { id: "W1", name: "Venue & Logistics" },
    { id: "W2", name: "Finance & Procurement" },
  ];
  const wsKeys = new Map([
    ["w1", "W1"],
    ["w2", "W2"],
  ]);
  const risk = (workstream: string, title: string) => ({
    workstream,
    title,
    description: "d",
    category: "SCHEDULE" as const,
    cause: "c",
    likelihood: 3,
    impact: 3,
    strategy: "MITIGATE" as const,
    mitigationActions: "m",
    ownerRole: "Project Manager",
    trigger: "t",
    activities: [],
  });

  it("a title the model repeats in another workstream is dropped, and the top-up never repeats a title", () => {
    const mapped = risksFromAI(
      {
        risks: [
          risk("w1", "Supplier is late"),
          risk("w2", "Supplier is late"),
          risk("w2", "Costs rise"),
        ],
      },
      wsKeys,
      new Map(),
      wsList,
      new Map([
        ["W1", "Logistics Lead"],
        ["W2", "Finance Partner"],
      ])
    );
    const titles = mapped.rows.map((r) => norm(r.title));
    expect(new Set(titles).size).toBe(titles.length);
    expect(mapped.rows.filter((r) => /supplier is late/i.test(r.title))).toHaveLength(1);
  });

  it("topped-up risks are owned by the workstream's role, and the universal risks are added once at project level", () => {
    const mapped = risksFromAI(
      { risks: [risk("w1", "Supplier is late")] },
      wsKeys,
      new Map(),
      wsList,
      new Map([
        ["W1", "Logistics Lead"],
        ["W2", "Finance Partner"],
      ])
    );
    const w2 = mapped.rows.filter((r) => r.workstreamId === "W2");
    expect(w2.length).toBeGreaterThanOrEqual(2);
    expect(w2.every((r) => r.ownerRole === "Finance Partner")).toBe(true);
    expect(
      mapped.rows.filter((r) => r.workstreamId === null && /overrun/i.test(r.title))
    ).toHaveLength(1);
  });
});

describe("a top-risks list never repeats a title", () => {
  const r = (title: string, score: number, status = "OPEN") => ({ title, score, status });
  it("keeps the highest-scoring one of a repeated title, skips closed risks, and cuts to n", () => {
    const out = topOpenRisks(
      [
        r("Overrun", 9),
        r("Overrun", 12),
        r("Venue late", 10),
        r("Closed one", 25, "CLOSED"),
        r("Cost", 8),
      ],
      3
    );
    expect(out.map((x) => x.title)).toEqual(["Overrun", "Venue late", "Cost"]);
    expect(out[0].score).toBe(12);
  });
  it("dedupeRisksByTitle ignores case and spacing", () => {
    expect(
      dedupeRisksByTitle([{ title: "Key  people" }, { title: "key people" }, { title: "Other" }])
    ).toHaveLength(2);
  });
});

describe("two workstreams that fit the same built-in risk", () => {
  it("the risk is used once; the other workstream gets its own named ones, and keeps two to four", () => {
    const out = templateRisks([
      { id: "a", name: "Finance and budget" },
      { id: "b", name: "Vendor contracts and procurement" },
    ]);
    const titles = out.map((r) => norm(r.title));
    expect(new Set(titles).size).toBe(titles.length);
    expect(out.filter((r) => /costs exceed the budget/i.test(r.title))).toHaveLength(1);
    for (const id of ["a", "b"]) {
      const n = out.filter((r) => r.workstreamId === id).length;
      expect(n).toBeGreaterThanOrEqual(2);
      expect(n).toBeLessThanOrEqual(4);
    }
  });
});
