import { describe, expect, it } from "vitest";
import { renumber } from "@/lib/plan/ops";
import { ensureStandardItems, STANDARD_ITEMS, STANDARD_KEYS } from "@/lib/plan/standard";
import { matchesStandardItem, normalizeActivityName } from "@/lib/plan/standard-match";
import type { Plan, PlanActivity } from "@/lib/plan/types";

const act = (id: string, name: string, over: Partial<PlanActivity> = {}): PlanActivity => ({
  id,
  workstreamId: "w1",
  parentId: null,
  wbsCode: "",
  name,
  description: "",
  deliverable: "",
  processGroup: "PLANNING",
  durationO: 1,
  durationM: 2,
  durationP: 3,
  effortHours: null,
  ownerRole: "Project Manager",
  isMilestone: false,
  isGate: false,
  standardKey: null,
  dependencies: [],
  ...over,
});
const plan = (activities: PlanActivity[]): Plan => ({
  workstreams: [{ id: "w1", name: "Work", description: "" }],
  activities,
});

/**
 * The names a real model (Gemini) returned in the first real-provider trial.
 * Every standard artifact came back in verb-led form and was duplicated.
 */
const TRIAL_NAMES: [string, string][] = [
  ["Draft Project Charter", "PROJECT_CHARTER"],
  ["Develop Stakeholder Register", "STAKEHOLDER_REGISTER"],
  ["Develop Scope Statement", "SCOPE_STATEMENT"],
  ["Create Work Breakdown Structure", "WBS"],
  ["Establish Schedule and Budget Baseline", "BASELINES"],
  ["Compile Risk Register", "RISK_REGISTER"],
  ["Draft Communication Plan", "COMM_PLAN"],
  ["Establish Change Control Log", "CHANGE_CONTROL"],
  ["Conduct Weekly Status Reporting", "STATUS_REPORTING"],
  ["Capture Lessons Learned", "LESSONS_LEARNED"],
  ["Formal Closure and Sign-off", "FORMAL_CLOSURE"],
  // Second real run, and the wording used in docs/SPEC.md section 3.
  ["Formal Closure/Sign-off", "FORMAL_CLOSURE"],
];

describe("normalizeActivityName", () => {
  it("lowercases, strips punctuation and leading action words", () => {
    expect(normalizeActivityName("Draft Project Charter")).toBe("project charter");
    expect(normalizeActivityName("  Conduct WEEKLY Status Reporting ")).toBe("status reporting");
    expect(normalizeActivityName("Schedule & Budget Baseline")).toBe(
      "schedule and budget baseline"
    );
    expect(normalizeActivityName("Go-Live Approval")).toBe("go live approval");
    expect(normalizeActivityName("Set up the Risk Register")).toBe("risk register");
  });
  it("never reduces a name to nothing", () => {
    expect(normalizeActivityName("Draft")).toBe("draft");
    expect(normalizeActivityName("")).toBe("");
  });
});

describe("standard items under another wording are adopted, not duplicated", () => {
  it.each(TRIAL_NAMES)("%s is the %s item", (name, key) => {
    const item = STANDARD_ITEMS.find((s) => s.key === key)!;
    expect(matchesStandardItem(key, !!item.isGate, { name, isGate: false })).toBe(true);
  });

  it("the whole trial plan gets no duplicate of any standard artifact", () => {
    const aiNamed = TRIAL_NAMES.filter(([name]) => name !== "Formal Closure/Sign-off").map(
      ([name], i) => act(`t${i}`, name)
    );
    const out = ensureStandardItems(renumber(plan([...aiNamed, act("x", "Issue Venue RFP")])));
    for (const key of STANDARD_KEYS) {
      const holders = out.activities.filter((a) => a.standardKey === key);
      expect(holders, key).toHaveLength(1);
    }
    // The AI's own activities were adopted in place: same ids, same names, now protected.
    for (const [i, [name]] of TRIAL_NAMES.filter(
      ([n]) => n !== "Formal Closure/Sign-off"
    ).entries()) {
      const adopted = out.activities.find((a) => a.id === `t${i}`)!;
      expect(adopted.name).toBe(name);
      expect(adopted.standardKey).not.toBeNull();
    }
    // No "Project Charter" / "Risk Register" twin was added next to them.
    const names = out.activities.map((a) => a.name.toLowerCase());
    expect(names).not.toContain("project charter");
    expect(names).not.toContain("risk register");
    // Only the four gates (which the AI did not supply here) were created, plus the unrelated task kept.
    expect(out.activities).toHaveLength(aiNamed.length + 1 + 4);
  });

  it("is stable: running it again changes nothing", () => {
    const first = ensureStandardItems(
      renumber(
        plan(
          TRIAL_NAMES.filter(([n]) => n !== "Formal Closure/Sign-off").map(([name], i) =>
            act(`t${i}`, name)
          )
        )
      )
    );
    const second = ensureStandardItems(first);
    expect(second.activities.map((a) => [a.name, a.standardKey])).toEqual(
      first.activities.map((a) => [a.name, a.standardKey])
    );
  });

  it("exact names still win over aliases", () => {
    const out = ensureStandardItems(
      renumber(plan([act("a", "Draft Project Charter"), act("b", "Project Charter")]))
    );
    expect(out.activities.find((a) => a.id === "b")!.standardKey).toBe("PROJECT_CHARTER");
    expect(out.activities.find((a) => a.id === "a")!.standardKey).toBeNull();
  });
});

describe("matching stays conservative", () => {
  const key = (name: string, isGate = false) =>
    STANDARD_ITEMS.find((s) => matchesStandardItem(s.key, !!s.isGate, { name, isGate }))?.key;

  it("does not adopt look-alike work that is not the artifact", () => {
    for (const name of [
      "Weekly risk register review",
      "Review the project charter with legal",
      "Stakeholder engagement workshop",
      "Communication plan rollout to field offices",
      "Close out supplier contracts",
      "Archive project documents",
      "Run the event",
    ])
      expect(key(name), name).toBeUndefined();
  });

  it("keeps gates and artifacts apart", () => {
    // The closure ARTIFACT, even though it says "sign-off", is not the Closure Sign-off GATE.
    expect(key("Formal Closure and Sign-off", false)).toBe("FORMAL_CLOSURE");
    expect(key("Closure Sign-off", true)).toBe("GATE_CLOSURE");
    // A gate-flagged activity never becomes an artifact, and a plain task never becomes a gate.
    expect(key("Project Charter", true)).toBeUndefined();
    expect(key("Plan Approval", false)).toBeUndefined();
    expect(key("Go-Live Approval", false)).toBeUndefined();
  });

  it("recognises gate wording variants, only when flagged as gates", () => {
    expect(key("Project Plan Approval", true)).toBe("GATE_PLAN");
    expect(key("Charter Approval", true)).toBe("GATE_CHARTER");
    expect(key("Go-Live Sign-off", true)).toBe("GATE_GOLIVE");
  });

  it("an activity is adopted by at most one standard item", () => {
    const out = ensureStandardItems(renumber(plan([act("a", "Draft Project Charter")])));
    const keys = out.activities.filter((x) => x.id === "a").map((x) => x.standardKey);
    expect(keys).toEqual(["PROJECT_CHARTER"]);
    expect(out.activities.filter((x) => x.standardKey === "PROJECT_CHARTER")).toHaveLength(1);
  });
});

describe("the second real run's closure wording", () => {
  it("'Formal Closure/Sign-off' is adopted, so no extra 'Formal Closure & Handover' or stray workstream is added", () => {
    const names = [
      "Project Charter",
      "Stakeholder Register",
      "Scope Statement",
      "Work Breakdown Structure",
      "Schedule & Budget Baseline",
      "Risk Register",
      "Communication Plan",
      "Status Reporting",
      "Change Control",
      "Lessons Learned",
      "Formal Closure/Sign-off",
    ];
    const ai = plan(names.map((n, i) => act(`n${i}`, n)));
    ai.workstreams = [{ id: "w1", name: "Project Management & Governance", description: "" }];
    const out = ensureStandardItems(renumber(ai));
    expect(out.activities.filter((a) => a.standardKey === "FORMAL_CLOSURE")).toHaveLength(1);
    expect(out.activities.some((a) => a.name === "Formal Closure & Handover")).toBe(false);
    // Only the four gates were missing; they join the existing governance workstream's sibling "Project Management" one.
    expect(out.activities.filter((a) => a.isGate)).toHaveLength(4);
    expect(out.activities.filter((a) => !a.isGate)).toHaveLength(names.length);
  });
});
