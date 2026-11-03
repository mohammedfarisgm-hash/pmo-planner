import { describe, expect, it } from "vitest";
import {
  completeRaci,
  dedupeCells,
  defaultRaciFor,
  nextRole,
  roleOf,
  setRole,
  validateRaci,
  type RaciCell,
  type RaciRole,
  type RaciStakeholder,
  type RaciWorkItem,
} from "@/lib/raci/model";
import { raciFromAI } from "@/lib/raci/from-ai";
import { generateRaciSchema } from "@/lib/ai/schema/raci";
import { rng } from "../../helpers/sched";

const st = (
  id: string,
  name: string,
  quadrant: RaciStakeholder["quadrant"] = "MONITOR"
): RaciStakeholder => ({ id, name, quadrant });
const STAKEHOLDERS = [
  st("pm", "Project Manager", "MANAGE_CLOSELY"),
  st("sp", "Project Sponsor", "MANAGE_CLOSELY"),
  st("fin", "CFO / Finance", "KEEP_SATISFIED"),
  st("proc", "Procurement", "KEEP_INFORMED"),
  st("mkt", "Marketing & Communications", "KEEP_INFORMED"),
  st("legal", "Legal & Compliance", "MONITOR"),
];
const item = (id: string, over: Partial<RaciWorkItem> = {}): RaciWorkItem => ({
  id,
  wbsCode: id.toUpperCase(),
  name: `Activity ${id}`,
  ownerRole: "",
  isGate: false,
  standardKey: null,
  approverStakeholderId: null,
  ...over,
});
const ITEMS = [
  item("a1", { ownerRole: "Procurement" }),
  item("a2", { ownerRole: "Marketing & Communications" }),
  item("a3", { ownerRole: "Project Manager" }),
  item("a4", { ownerRole: "Somebody unknown" }),
  item("g1", { isGate: true, approverStakeholderId: "fin", ownerRole: "Project Sponsor" }),
  item("s1", { standardKey: "RISK_REGISTER", ownerRole: "Project Manager" }),
];
const cell = (activityId: string, stakeholderId: string, role: RaciRole): RaciCell => ({
  activityId,
  stakeholderId,
  role,
});

describe("click to cycle", () => {
  it("goes empty, R, A, A/R, C, I and back to empty", () => {
    const seq: (RaciRole | null)[] = [];
    let cur: RaciRole | null = null;
    for (let i = 0; i < 7; i++) {
      cur = nextRole(cur);
      seq.push(cur);
    }
    expect(seq).toEqual([
      "RESPONSIBLE",
      "ACCOUNTABLE",
      "ACCOUNTABLE_RESPONSIBLE",
      "CONSULTED",
      "INFORMED",
      null,
      "RESPONSIBLE",
    ]);
  });
});

describe("validateRaci: exactly one Accountable and at least one Responsible", () => {
  const acts = [{ id: "a", wbsCode: "1.1", name: "Do it" }];
  it("accepts a valid row", () => {
    expect(
      validateRaci(acts, [cell("a", "x", "ACCOUNTABLE"), cell("a", "y", "RESPONSIBLE")])
    ).toEqual([]);
  });
  it("flags an activity with no one assigned: no Accountable and no Responsible", () => {
    expect(
      validateRaci(acts, [])
        .map((v) => v.kind)
        .sort()
    ).toEqual(["NO_ACCOUNTABLE", "NO_RESPONSIBLE"]);
  });
  it("flags two Accountable people", () => {
    const v = validateRaci(acts, [
      cell("a", "x", "ACCOUNTABLE"),
      cell("a", "y", "ACCOUNTABLE"),
      cell("a", "z", "RESPONSIBLE"),
    ]);
    expect(v.map((x) => x.kind)).toEqual(["MULTIPLE_ACCOUNTABLE"]);
    expect(v[0].message).toContain("1.1 Do it");
  });
  it("flags a missing Responsible even when an Accountable exists", () => {
    expect(
      validateRaci(acts, [cell("a", "x", "ACCOUNTABLE"), cell("a", "y", "CONSULTED")]).map(
        (x) => x.kind
      )
    ).toEqual(["NO_RESPONSIBLE"]);
  });
  it("several Responsible people are fine", () => {
    expect(
      validateRaci(acts, [
        cell("a", "x", "ACCOUNTABLE"),
        cell("a", "y", "RESPONSIBLE"),
        cell("a", "z", "RESPONSIBLE"),
      ])
    ).toEqual([]);
  });
  it("checks every activity independently", () => {
    const two = [...acts, { id: "b", wbsCode: "1.2", name: "Other" }];
    const v = validateRaci(two, [cell("a", "x", "ACCOUNTABLE"), cell("a", "y", "RESPONSIBLE")]);
    expect(v.every((x) => x.activityId === "b")).toBe(true);
  });
});

describe("setRole", () => {
  it("adds, replaces and clears a person's role on an activity", () => {
    let c: RaciCell[] = [];
    c = setRole(c, "a", "x", "RESPONSIBLE");
    expect(roleOf(c, "a", "x")).toBe("RESPONSIBLE");
    c = setRole(c, "a", "x", "CONSULTED");
    expect(c).toHaveLength(1);
    expect(roleOf(c, "a", "x")).toBe("CONSULTED");
    c = setRole(c, "a", "x", null);
    expect(c).toEqual([]);
  });
  it("making someone Accountable demotes the previous Accountable person to Responsible", () => {
    let c = setRole([], "a", "x", "ACCOUNTABLE");
    c = setRole(c, "a", "y", "ACCOUNTABLE");
    expect(roleOf(c, "a", "y")).toBe("ACCOUNTABLE");
    expect(roleOf(c, "a", "x")).toBe("RESPONSIBLE");
    expect(c.filter((x) => x.role === "ACCOUNTABLE")).toHaveLength(1);
  });
  it("does not touch other activities", () => {
    const c = setRole([cell("b", "x", "ACCOUNTABLE")], "a", "y", "ACCOUNTABLE");
    expect(roleOf(c, "b", "x")).toBe("ACCOUNTABLE");
  });
  it("dedupeCells keeps one cell per activity and stakeholder", () => {
    expect(dedupeCells([cell("a", "x", "RESPONSIBLE"), cell("a", "x", "ACCOUNTABLE")])).toEqual([
      cell("a", "x", "RESPONSIBLE"),
    ]);
  });
});

describe("defaultRaciFor (the no-AI matrix)", () => {
  const cells = defaultRaciFor(ITEMS, STAKEHOLDERS);
  it("is valid for every activity", () => {
    expect(validateRaci(ITEMS, cells)).toEqual([]);
  });
  it("gives each person at most one role per activity", () => {
    const keys = cells.map((c) => `${c.activityId}|${c.stakeholderId}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
  it("the owner role named like a stakeholder is Responsible and the Project Manager is Accountable", () => {
    expect(roleOf(cells, "a1", "proc")).toBe("RESPONSIBLE");
    expect(roleOf(cells, "a1", "pm")).toBe("ACCOUNTABLE");
    expect(roleOf(cells, "a2", "mkt")).toBe("RESPONSIBLE");
  });
  it("when the Project Manager does the work, the Sponsor is Accountable", () => {
    expect(roleOf(cells, "a3", "pm")).toBe("RESPONSIBLE");
    expect(roleOf(cells, "a3", "sp")).toBe("ACCOUNTABLE");
  });
  it("an unknown owner role falls back to the Project Manager", () => {
    expect(roleOf(cells, "a4", "pm")).toBe("RESPONSIBLE");
  });
  it("a gate is approved by its chosen approver and prepared by the Project Manager", () => {
    expect(roleOf(cells, "g1", "fin")).toBe("ACCOUNTABLE");
    expect(roleOf(cells, "g1", "pm")).toBe("RESPONSIBLE");
  });
  it("gates and PMBOK artifacts also consult the stakeholders to manage closely, gates inform the rest", () => {
    expect(roleOf(cells, "g1", "sp")).toBe("CONSULTED");
    expect(
      cells.filter((c) => c.activityId === "g1" && c.role === "INFORMED").length
    ).toBeGreaterThan(0);
    expect(cells.filter((c) => c.activityId === "a1" && c.role === "CONSULTED")).toEqual([]);
  });
  it("works with just a Project Manager and a Sponsor", () => {
    const small = [STAKEHOLDERS[0], STAKEHOLDERS[1]];
    expect(validateRaci(ITEMS, defaultRaciFor(ITEMS, small))).toEqual([]);
  });
  it("cannot be valid with a single stakeholder (two different people are needed), and says so", () => {
    const v = validateRaci(ITEMS, defaultRaciFor(ITEMS, [STAKEHOLDERS[0]]));
    expect(v.length).toBeGreaterThan(0);
  });
  it("with no stakeholders it produces nothing rather than failing", () => {
    expect(defaultRaciFor(ITEMS, [])).toEqual([]);
  });
});

describe("completeRaci (repair after the AI)", () => {
  it("keeps good rows exactly as they are", () => {
    const good = [
      cell("a1", "mkt", "ACCOUNTABLE"),
      cell("a1", "legal", "RESPONSIBLE"),
      cell("a1", "sp", "CONSULTED"),
    ];
    const { cells, repairs } = completeRaci([ITEMS[0]], STAKEHOLDERS, good);
    expect(cells).toEqual(good);
    expect(repairs).toEqual([]);
  });
  it("keeps one of two Accountable people and makes the other Responsible", () => {
    const { cells } = completeRaci([ITEMS[0]], STAKEHOLDERS, [
      cell("a1", "mkt", "ACCOUNTABLE"),
      cell("a1", "legal", "ACCOUNTABLE"),
    ]);
    expect(roleOf(cells, "a1", "mkt")).toBe("ACCOUNTABLE");
    expect(roleOf(cells, "a1", "legal")).toBe("RESPONSIBLE");
    expect(validateRaci([ITEMS[0]], cells)).toEqual([]);
  });
  it("adds a Responsible person when there is none, never taking the Accountable person", () => {
    const { cells, repairs } = completeRaci([ITEMS[0]], STAKEHOLDERS, [
      cell("a1", "proc", "ACCOUNTABLE"),
    ]);
    expect(validateRaci([ITEMS[0]], cells)).toEqual([]);
    expect(roleOf(cells, "a1", "proc")).toBe("ACCOUNTABLE");
    expect(repairs.join(" ")).toMatch(/Responsible/);
  });
  it("adds an Accountable person when there is none, never taking a Responsible person", () => {
    const { cells } = completeRaci([ITEMS[0]], STAKEHOLDERS, [cell("a1", "pm", "RESPONSIBLE")]);
    expect(validateRaci([ITEMS[0]], cells)).toEqual([]);
    expect(roleOf(cells, "a1", "pm")).toBe("RESPONSIBLE");
  });
  it("promotes a Consulted person to Accountable if that is who is free", () => {
    const { cells } = completeRaci([ITEMS[0]], STAKEHOLDERS.slice(0, 2), [
      cell("a1", "pm", "RESPONSIBLE"),
      cell("a1", "sp", "CONSULTED"),
    ]);
    expect(roleOf(cells, "a1", "sp")).toBe("ACCOUNTABLE");
  });
  it("fills in activities the answer left out completely", () => {
    const { cells } = completeRaci(ITEMS, STAKEHOLDERS, []);
    expect(validateRaci(ITEMS, cells)).toEqual([]);
  });
  it("whatever garbage comes in, the result is valid (300 random answers)", () => {
    const r = rng(2027);
    for (let trial = 0; trial < 300; trial++) {
      const roles: RaciRole[] = ["RESPONSIBLE", "ACCOUNTABLE", "CONSULTED", "INFORMED"];
      const junk: RaciCell[] = [];
      for (const it of ITEMS)
        for (const s of STAKEHOLDERS)
          if (r.chance(0.3)) junk.push(cell(it.id, s.id, r.pick(roles)));
      const subset = STAKEHOLDERS.slice(0, r.int(2, STAKEHOLDERS.length));
      const usable = junk.filter((c) => subset.some((s) => s.id === c.stakeholderId));
      const { cells } = completeRaci(ITEMS, subset, usable);
      expect(validateRaci(ITEMS, cells), `trial ${trial}`).toEqual([]);
      const keys = cells.map((c) => `${c.activityId}|${c.stakeholderId}`);
      expect(new Set(keys).size).toBe(keys.length);
    }
  });
});

describe("raciFromAI (untrusted model output)", () => {
  const acts = new Map([
    ["a1", "ACT1"],
    ["a2", "ACT2"],
  ]);
  const sts = new Map([
    ["s1", "PM"],
    ["s2", "SP"],
    ["s3", "FIN"],
  ]);
  const row = (over = {}) => ({
    activity: "a1",
    accountable: "s2",
    responsible: ["s1"],
    consulted: ["s3"],
    informed: [] as string[],
    ...over,
  });

  it("converts a clean answer", () => {
    const { cells, notes } = raciFromAI({ rows: [row()] }, acts, sts);
    expect(cells).toEqual([
      cell("ACT1", "SP", "ACCOUNTABLE"),
      cell("ACT1", "PM", "RESPONSIBLE"),
      cell("ACT1", "FIN", "CONSULTED"),
    ]);
    expect(notes).toEqual([]);
  });
  it("drops unknown activities and stakeholders, and says so", () => {
    const { cells, notes } = raciFromAI(
      { rows: [row({ activity: "zzz" }), row({ activity: "a2", responsible: ["s1", "ghost"] })] },
      acts,
      sts
    );
    expect(cells.every((c) => c.activityId === "ACT2")).toBe(true);
    expect(cells.some((c) => c.stakeholderId === "ghost")).toBe(false);
    expect(notes.join(" ")).toMatch(/do not exist/);
  });
  it("one role per person per activity: the strongest wins", () => {
    const { cells } = raciFromAI(
      { rows: [row({ accountable: "s1", responsible: ["s1", "s2"], consulted: ["s2"] })] },
      acts,
      sts
    );
    expect(cells.filter((c) => c.stakeholderId === "PM")).toEqual([
      cell("ACT1", "PM", "ACCOUNTABLE"),
    ]);
    expect(cells.filter((c) => c.stakeholderId === "SP")).toEqual([
      cell("ACT1", "SP", "RESPONSIBLE"),
    ]);
  });
  it("the first row for an activity wins", () => {
    const { cells, notes } = raciFromAI({ rows: [row(), row({ accountable: "s3" })] }, acts, sts);
    expect(cells.filter((c) => c.role === "ACCOUNTABLE")).toEqual([
      cell("ACT1", "SP", "ACCOUNTABLE"),
    ]);
    expect(notes.join(" ")).toMatch(/repeated/);
  });
});

describe("the AI output schema", () => {
  const ok = {
    activity: "a1",
    accountable: "s1",
    responsible: ["s2"],
    consulted: [],
    informed: [],
  };
  it("needs one accountable key and at least one responsible", () => {
    expect(generateRaciSchema.safeParse({ rows: [ok] }).success).toBe(true);
    expect(generateRaciSchema.safeParse({ rows: [{ ...ok, responsible: [] }] }).success).toBe(
      false
    );
    expect(
      generateRaciSchema.safeParse({ rows: [{ ...ok, accountable: ["s1", "s2"] }] }).success
    ).toBe(false);
    expect(generateRaciSchema.safeParse({ rows: [] }).success).toBe(false);
  });
});
