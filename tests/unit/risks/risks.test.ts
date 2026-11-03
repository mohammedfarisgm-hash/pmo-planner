import { describe, expect, it } from "vitest";
import {
  MAX_RISKS,
  heatMap,
  levelCounts,
  riskLevel,
  riskListSchema,
  riskRowSchema,
  riskScore,
  sortByScore,
  templateRisks,
  withScore,
  type RiskRowInput,
} from "@/lib/risks/model";
import {
  MAX_RISKS_PER_WORKSTREAM,
  MIN_RISKS_PER_WORKSTREAM,
  risksFromAI,
} from "@/lib/risks/from-ai";
import { generateRisksSchema } from "@/lib/ai/schema/risks";

const row = (over: Partial<RiskRowInput> = {}): RiskRowInput => ({
  id: "r1",
  title: "Venue falls through",
  description: "The venue cancels.",
  category: "EXTERNAL",
  cause: "",
  likelihood: 2,
  impact: 5,
  strategy: "AVOID",
  mitigationActions: "",
  ownerRole: "",
  status: "OPEN",
  trigger: "",
  workstreamId: null,
  activityIds: [],
  ...over,
});

describe("score and level", () => {
  it("score is likelihood x impact", () => {
    expect(riskScore(2, 5)).toBe(10);
    expect(riskScore(1, 1)).toBe(1);
    expect(riskScore(5, 5)).toBe(25);
  });
  it("bands: 1-4 low, 5-9 medium, 10-14 high, 15-25 critical", () => {
    const at = (s: number) => riskLevel(s);
    expect([1, 4].map(at)).toEqual(["LOW", "LOW"]);
    expect([5, 9].map(at)).toEqual(["MEDIUM", "MEDIUM"]);
    expect([10, 14].map(at)).toEqual(["HIGH", "HIGH"]);
    expect([15, 25].map(at)).toEqual(["CRITICAL", "CRITICAL"]);
  });
  it("every combination of likelihood and impact has a level, rising with the score", () => {
    const order = ["LOW", "MEDIUM", "HIGH", "CRITICAL"];
    for (let l = 1; l <= 5; l++)
      for (let i = 1; i <= 5; i++) {
        expect(order).toContain(riskLevel(riskScore(l, i)));
        if (l < 5)
          expect(order.indexOf(riskLevel(riskScore(l + 1, i)))).toBeGreaterThanOrEqual(
            order.indexOf(riskLevel(riskScore(l, i)))
          );
      }
  });
  it("withScore computes both, ignoring anything else", () => {
    expect(withScore(row({ likelihood: 4, impact: 4 }))).toMatchObject({
      score: 16,
      level: "CRITICAL",
    });
  });
});

describe("validation", () => {
  it("accepts a valid row and rejects bad scales, empty titles and unknown enums", () => {
    expect(riskRowSchema.safeParse(row()).success).toBe(true);
    for (const bad of [
      { likelihood: 0 },
      { likelihood: 6 },
      { impact: 2.5 },
      { title: " " },
      { description: "" },
      { category: "WEATHER" },
      { strategy: "IGNORE" },
      { status: "DONE" },
    ])
      expect(riskRowSchema.safeParse({ ...row(), ...bad }).success, JSON.stringify(bad)).toBe(
        false
      );
  });
  it("a client-sent score is not part of the row", () => {
    expect("score" in riskRowSchema.parse({ ...row(), score: 99 })).toBe(false);
  });
  it("limits the register size", () => {
    const many = Array.from({ length: MAX_RISKS + 1 }, (_, i) => row({ id: `r${i}` }));
    expect(riskListSchema.safeParse(many).success).toBe(false);
  });
});

describe("heat map", () => {
  const risks = [
    { id: "a", likelihood: 2, impact: 5, status: "OPEN" as const },
    { id: "b", likelihood: 2, impact: 5, status: "MITIGATING" as const },
    { id: "c", likelihood: 5, impact: 1, status: "OPEN" as const },
    { id: "d", likelihood: 3, impact: 3, status: "CLOSED" as const },
    { id: "e", likelihood: 3, impact: 3, status: "OCCURRED" as const },
  ];
  const map = heatMap(risks);
  it("is a 5x5 grid, impact 5 at the top and likelihood 1 on the left", () => {
    expect(map).toHaveLength(5);
    for (const r of map) expect(r).toHaveLength(5);
    expect(map[0][0]).toMatchObject({ impact: 5, likelihood: 1, score: 5 });
    expect(map[4][4]).toMatchObject({ impact: 1, likelihood: 5, score: 5 });
    expect(map[0][4]).toMatchObject({ impact: 5, likelihood: 5, score: 25, level: "CRITICAL" });
  });
  it("puts each risk in the cell for its likelihood and impact", () => {
    expect(map[0][1].riskIds).toEqual(["a", "b"]);
    expect(map[4][4].riskIds).toEqual(["c"]);
  });
  it("leaves closed risks off, keeps occurred ones, and places every other risk exactly once", () => {
    const flat = map.flat().flatMap((c) => c.riskIds);
    expect(flat).not.toContain("d");
    expect(flat).toContain("e");
    expect(flat.sort()).toEqual(["a", "b", "c", "e"]);
  });
  it("each cell's score and level are consistent", () => {
    for (const cell of map.flat()) {
      expect(cell.score).toBe(cell.likelihood * cell.impact);
      expect(cell.level).toBe(riskLevel(cell.score));
    }
  });
  it("counts open risks per level", () => {
    expect(levelCounts(risks)).toEqual({ LOW: 0, MEDIUM: 2, HIGH: 2, CRITICAL: 0 });
  });
  it("sorts the highest score first and keeps ties in order", () => {
    expect(
      sortByScore([
        { likelihood: 1, impact: 1 },
        { likelihood: 5, impact: 5 },
        { likelihood: 1, impact: 1, x: 1 },
      ]).map((r) => riskScore(r.likelihood, r.impact))
    ).toEqual([25, 1, 1]);
  });
});

describe("templateRisks (the no-AI register)", () => {
  const ws = [
    { id: "w1", name: "Venue & Logistics" },
    { id: "w2", name: "Marketing & Registration" },
    { id: "w3", name: "Finance & Procurement" },
    { id: "w4", name: "IT & Technology" },
    { id: "w5", name: "Program & Content" },
    { id: "w6", name: "Project Management" },
    { id: "w7", name: "Event Delivery" },
    { id: "w8", name: "Zzzz" },
  ];
  const out = templateRisks(ws);
  it("gives every workstream between two and four risks", () => {
    for (const w of ws) {
      const n = out.filter((r) => r.workstreamId === w.id).length;
      expect(n, w.name).toBeGreaterThanOrEqual(MIN_RISKS_PER_WORKSTREAM);
      expect(n, w.name).toBeLessThanOrEqual(MAX_RISKS_PER_WORKSTREAM);
    }
  });
  it("every row is valid, unique and open", () => {
    expect(riskListSchema.safeParse(out).success).toBe(true);
    expect(new Set(out.map((r) => r.id)).size).toBe(out.length);
    for (const w of ws) {
      const titles = out.filter((r) => r.workstreamId === w.id).map((r) => r.title);
      expect(new Set(titles).size).toBe(titles.length);
    }
    expect(out.every((r) => r.status === "OPEN")).toBe(true);
  });
  it("fits the workstream: venue risks for a venue workstream, cost risks for finance", () => {
    const titles = (id: string) =>
      out
        .filter((r) => r.workstreamId === id)
        .map((r) => r.title)
        .join(" | ");
    expect(titles("w1")).toMatch(/Venue or site/);
    expect(titles("w2")).toMatch(/attendance|Take-up/i);
    expect(titles("w3")).toMatch(/Costs exceed/);
    expect(titles("w4")).toMatch(/Technical/);
    expect(titles("w6")).toMatch(/Scope grows/);
  });
  it("an unrecognised workstream gets two risks named after it (the universal ones are project-level)", () => {
    const mine = out.filter((r) => r.workstreamId === "w8");
    expect(mine.map((r) => r.category)).toEqual(["SCOPE", "SCHEDULE"]);
    expect(mine.every((r) => r.title.startsWith("Zzzz: "))).toBe(true);
  });
  it("nothing is invented: it works from the names it is given, and an empty plan has no risks", () => {
    expect(templateRisks([])).toEqual([]);
  });
});

describe("risksFromAI (untrusted model output)", () => {
  const wsList = [
    { id: "W1", name: "Venue & Logistics" },
    { id: "W2", name: "Marketing & Registration" },
  ];
  const wsKeys = new Map([
    ["w1", "W1"],
    ["w2", "W2"],
  ]);
  const actKeys = new Map([
    ["a1", "A1"],
    ["a2", "A2"],
  ]);
  const ai = (over = {}) => ({
    workstream: "w1",
    title: "Venue cancels",
    description: "The venue cancels late.",
    category: "EXTERNAL" as const,
    cause: "Third party",
    likelihood: 2,
    impact: 5,
    strategy: "AVOID" as const,
    mitigationActions: "Sign early.",
    ownerRole: "Logistics Lead",
    trigger: "No contract",
    activities: ["a1", "ghost"],
    ...over,
  });
  const map = (risks: ReturnType<typeof ai>[]) => risksFromAI({ risks }, wsKeys, actKeys, wsList);

  it("converts a risk, links only real activities and never invents a status", () => {
    const { rows } = map([ai(), ai({ title: "Second", workstream: "w2" })]);
    const first = rows.find((r) => r.title === "Venue cancels")!;
    expect(first).toMatchObject({
      workstreamId: "W1",
      activityIds: ["A1"],
      status: "OPEN",
      likelihood: 2,
      impact: 5,
    });
    expect(first.id.startsWith("new-")).toBe(true);
  });
  it("drops risks for unknown workstreams and says so", () => {
    const { rows, notes } = map([ai({ workstream: "nope" })]);
    expect(rows.every((r) => r.title !== "Venue cancels")).toBe(true);
    expect(notes.join(" ")).toMatch(/do not exist/);
  });
  it("every workstream ends with two to four risks: it tops up and trims", () => {
    const many = Array.from({ length: 7 }, (_, i) =>
      ai({ title: `Risk ${i}`, likelihood: 1 + (i % 5), impact: 1 + (i % 5) })
    );
    const { rows } = map(many);
    const n = (id: string) => rows.filter((r) => r.workstreamId === id).length;
    expect(n("W1")).toBe(MAX_RISKS_PER_WORKSTREAM);
    expect(n("W2")).toBeGreaterThanOrEqual(MIN_RISKS_PER_WORKSTREAM);
  });
  it("trimming keeps the highest-scoring risks", () => {
    const many = Array.from({ length: 6 }, (_, i) =>
      ai({ title: `Risk ${i}`, likelihood: i < 4 ? 5 : 1, impact: i < 4 ? 5 : 1 })
    );
    const kept = map(many)
      .rows.filter((r) => r.workstreamId === "W1")
      .map((r) => r.title);
    expect(kept).toEqual(["Risk 0", "Risk 1", "Risk 2", "Risk 3"]);
  });
  it("merges near-duplicate titles and clamps scores", () => {
    const { rows } = map([
      ai({ title: "Same" }),
      ai({ title: " same " }),
      ai({ title: "Wild", likelihood: 5, impact: 5 }),
    ]);
    expect(
      rows.filter((r) => r.workstreamId === "W1" && r.title.toLowerCase() === "same")
    ).toHaveLength(1);
    expect(
      rows.every((r) => r.likelihood >= 1 && r.likelihood <= 5 && r.impact >= 1 && r.impact <= 5)
    ).toBe(true);
  });
  it("defaults a missing owner to the Project Manager", () => {
    expect(
      map([ai({ ownerRole: "  " })]).rows.find((r) => r.title === "Venue cancels")!.ownerRole
    ).toBe("Project Manager");
  });
  it("the whole result is a valid register", () => {
    expect(riskListSchema.safeParse(map([ai()]).rows).success).toBe(true);
  });
});

describe("the AI output schema has no score field", () => {
  it("accepts a risk and ignores any score the model adds", () => {
    const r = {
      workstream: "w1",
      title: "Risk one",
      description: "Something may happen.",
      category: "COST",
      cause: "",
      likelihood: 3,
      impact: 3,
      strategy: "MITIGATE",
      mitigationActions: "Do things.",
      ownerRole: "PM",
      trigger: "",
      activities: [],
      score: 99,
    };
    const parsed = generateRisksSchema.parse({ risks: [r, r] });
    expect("score" in parsed.risks[0]).toBe(false);
    expect(generateRisksSchema.safeParse({ risks: [r] }).success).toBe(false); // min 2
  });
});
