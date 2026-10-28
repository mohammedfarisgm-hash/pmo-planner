import { describe, expect, it } from "vitest";
import { suggestStakeholdersSchema } from "@/lib/ai/schema/stakeholders";
import type { SuggestStakeholdersOutput } from "@/lib/ai/schema/stakeholders";
import { PROJECT_TYPES } from "@/lib/plan/project-types";
import { stakeholderListSchema, quadrantFor, roleKey } from "@/lib/stakeholders/model";
import {
  DEFAULT_ROLES,
  MAX_SUGGESTIONS,
  onlyNewRoles,
  scaleFromLabel,
  stakeholdersFromAI,
  templateStakeholders,
  typeKeyFromLabel,
  type LibraryRole,
} from "@/lib/stakeholders/suggest";

const names = (rows: { name: string }[]) => rows.map((r) => r.name);
const lib = (role: string, external = false, concerns: string | null = null): LibraryRole => ({
  role,
  external,
  concerns,
});

describe("the default role list matches the spec", () => {
  it("contains every private-sector default named in the spec", () => {
    const spec = [
      "CEO / General Manager",
      "Project Sponsor",
      "Steering Committee",
      "CFO / Finance",
      "Procurement",
      "Legal & Compliance",
      "HR",
      "IT / Security",
      "Marketing & Communications",
      "Sales",
      "Operations",
      "Customer Service",
      "Facilities",
      "Quality",
      "External Vendors / Suppliers",
      "Customers / End Users",
      "Partners",
      "Regulators",
      "Board",
    ];
    expect(names(DEFAULT_ROLES)).toEqual(spec);
  });
  it("every default has valid scores and a concern and strategy", () => {
    for (const d of DEFAULT_ROLES) {
      expect(d.power).toBeGreaterThanOrEqual(1);
      expect(d.power).toBeLessThanOrEqual(5);
      expect(d.interest).toBeGreaterThanOrEqual(1);
      expect(d.interest).toBeLessThanOrEqual(5);
      expect(d.concerns.length).toBeGreaterThan(5);
      expect(d.strategy.length).toBeGreaterThan(5);
    }
  });
});

describe("templateStakeholders (the no-AI fallback)", () => {
  const make = (
    type: Parameters<typeof templateStakeholders>[0]["type"],
    scale: Parameters<typeof templateStakeholders>[0]["scale"],
    library: LibraryRole[] = []
  ) => templateStakeholders({ type, scale, library });

  it("every type and scale yields a valid, non-empty, de-duplicated register that includes the sponsor", () => {
    for (const type of PROJECT_TYPES)
      for (const scale of ["SMALL", "MEDIUM", "LARGE", "ENTERPRISE"] as const) {
        const rows = make(type, scale);
        expect(rows.length, `${type}/${scale}`).toBeGreaterThanOrEqual(3);
        expect(rows.length).toBeLessThanOrEqual(MAX_SUGGESTIONS);
        expect(stakeholderListSchema.safeParse(rows).success, `${type}/${scale}`).toBe(true);
        expect(names(rows)).toContain("Project Sponsor");
        expect(new Set(rows.map((r) => roleKey(r.name))).size).toBe(rows.length);
        expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
        expect(rows.every((r) => r.id.startsWith("new-"))).toBe(true);
      }
  });

  it("Board appears only for Enterprise scale", () => {
    for (const scale of ["SMALL", "MEDIUM", "LARGE"] as const)
      expect(names(make("EVENT_CONFERENCE", scale))).not.toContain("Board");
    expect(names(make("EVENT_CONFERENCE", "ENTERPRISE"))).toContain("Board");
  });

  it("Regulators appear where approvals are likely, not for a medium training programme", () => {
    expect(names(make("CONSTRUCTION_FITOUT", "MEDIUM"))).toContain("Regulators");
    expect(names(make("TRAINING_PROGRAM", "MEDIUM"))).not.toContain("Regulators");
    expect(names(make("CONSTRUCTION_FITOUT", "SMALL"))).not.toContain("Regulators");
  });

  it("scale changes the list: a small project is leaner than an enterprise one", () => {
    expect(make("IT_IMPLEMENTATION", "SMALL").length).toBeLessThan(
      make("IT_IMPLEMENTATION", "ENTERPRISE").length
    );
    expect(names(make("IT_IMPLEMENTATION", "SMALL"))).not.toContain("Steering Committee");
    expect(names(make("IT_IMPLEMENTATION", "MEDIUM"))).toContain("Steering Committee");
  });

  it("type changes the list: IT security for an IT project, facilities for a relocation", () => {
    expect(names(make("IT_IMPLEMENTATION", "MEDIUM"))).toContain("IT / Security");
    expect(names(make("IT_IMPLEMENTATION", "MEDIUM"))).not.toContain("Facilities");
    expect(names(make("OFFICE_RELOCATION", "MEDIUM"))).toContain("Facilities");
  });

  it("external roles are flagged external", () => {
    const rows = make("PRODUCT_LAUNCH", "LARGE");
    for (const n of ["External Vendors / Suppliers", "Customers / End Users", "Regulators"])
      expect(rows.find((r) => r.name === n)?.isExternal, n).toBe(true);
    expect(rows.find((r) => r.name === "Project Sponsor")?.isExternal).toBe(false);
  });

  it("library roles come FIRST, with the library's concerns", () => {
    const rows = make("EVENT_CONFERENCE", "MEDIUM", [
      lib("Works Council", false, "Staff consultation rights"),
      lib("Project Sponsor", false, "Our sponsor wants monthly ROI notes"),
    ]);
    expect(names(rows).slice(0, 2)).toEqual(["Works Council", "Project Sponsor"]);
    expect(rows[0].concerns).toBe("Staff consultation rights");
    expect(rows[1].concerns).toBe("Our sponsor wants monthly ROI notes");
    // The library's own role gets the sponsor's default scores, not a generic 3/3.
    expect(rows[1].power).toBe(5);
  });

  it("an organization-specific library role is always included, with neutral starting scores", () => {
    const rows = make("TRAINING_PROGRAM", "SMALL", [lib("Works Council")]);
    const wc = rows.find((r) => r.name === "Works Council")!;
    expect(wc).toBeDefined();
    expect([wc.power, wc.interest, wc.attitude]).toEqual([3, 3, "NEUTRAL"]);
  });

  it("a library role that matches a default but is irrelevant here is left out (Board in a small project)", () => {
    expect(names(make("EVENT_CONFERENCE", "SMALL", [lib("Board")]))).not.toContain("Board");
  });

  it("no library role and no default is listed twice", () => {
    const rows = make("EVENT_CONFERENCE", "LARGE", [lib("CFO / Finance"), lib("cfo finance")]);
    expect(rows.filter((r) => roleKey(r.name) === roleKey("CFO / Finance"))).toHaveLength(1);
  });

  it("uses the library's internal/external flag for a matched role", () => {
    const rows = make("EVENT_CONFERENCE", "MEDIUM", [lib("Procurement", true)]);
    expect(rows.find((r) => r.name === "Procurement")!.isExternal).toBe(true);
  });
});

describe("type and scale label parsing", () => {
  it("maps the display label used in the AI context back to the type key", () => {
    expect(typeKeyFromLabel("Event / Conference")).toBe("EVENT_CONFERENCE");
    expect(typeKeyFromLabel("EVENT_CONFERENCE")).toBe("EVENT_CONFERENCE");
    expect(typeKeyFromLabel("Something unknown")).toBe("CUSTOM");
    expect(typeKeyFromLabel("Event / Conference", "Moon landing")).toBe("CUSTOM");
  });
  it("maps scale labels, defaulting to Medium", () => {
    expect(scaleFromLabel("SMALL")).toBe("SMALL");
    expect(scaleFromLabel("Enterprise")).toBe("ENTERPRISE");
    expect(scaleFromLabel("???")).toBe("MEDIUM");
  });
});

describe("stakeholdersFromAI (untrusted model output)", () => {
  const ai = (over: Partial<SuggestStakeholdersOutput["stakeholders"][number]> = {}) => ({
    name: "Venue operator",
    roleTitle: "Provides the venue",
    libraryRole: null,
    isExternal: true,
    power: 3,
    interest: 4,
    attitude: "SUPPORTER" as const,
    concerns: "Payment terms",
    engagementStrategy: "Weekly call",
    suggestedQuadrant: "KEEP_INFORMED" as const,
    ...over,
  });
  const out = (...s: ReturnType<typeof ai>[]): SuggestStakeholdersOutput => ({ stakeholders: s });
  const three = [ai(), ai({ name: "CFO / Finance" }), ai({ name: "Project Sponsor" })];

  it("converts valid output into register rows with fresh temporary ids", () => {
    const { rows, notes } = stakeholdersFromAI(out(...three), [], 4);
    expect(names(rows)).toEqual(["Venue operator", "CFO / Finance", "Project Sponsor"]);
    expect(rows.every((r) => r.id.startsWith("new-") && r.linkedUserId === null)).toBe(true);
    expect(stakeholderListSchema.safeParse(rows).success).toBe(true);
    expect(notes).toEqual([]);
  });

  it("never trusts the suggested quadrant: it notes the recalculation and stores no quadrant", () => {
    const { rows, notes } = stakeholdersFromAI(
      out(ai({ power: 5, interest: 5, suggestedQuadrant: "MONITOR" }), ...three.slice(1)),
      [],
      4
    );
    expect("quadrant" in rows[0]).toBe(false);
    expect(quadrantFor(rows[0].power, rows[0].interest, 4)).toBe("MANAGE_CLOSELY");
    expect(notes.join(" ")).toMatch(/recalculated/);
  });

  it("the same suggestion is judged by the org threshold, not a fixed one", () => {
    const o = out(
      ai({ power: 4, interest: 4, suggestedQuadrant: "MANAGE_CLOSELY" }),
      ...three.slice(1)
    );
    expect(stakeholdersFromAI(o, [], 4).notes).toEqual([]);
    expect(stakeholdersFromAI(o, [], 5).notes.join(" ")).toMatch(/recalculated/);
  });

  it("drops duplicates (case, punctuation and '&' insensitive) and says so", () => {
    const { rows, notes } = stakeholdersFromAI(
      out(ai({ name: "Legal & Compliance" }), ai({ name: "legal and compliance" }), ...three),
      [],
      4
    );
    expect(rows.filter((r) => roleKey(r.name) === roleKey("Legal & Compliance"))).toHaveLength(1);
    expect(notes.join(" ")).toMatch(/duplicate/i);
  });

  it("a real library role keeps its canonical name, external flag and concerns", () => {
    const { rows } = stakeholdersFromAI(
      out(
        ai({
          name: "the cfo",
          libraryRole: "cfo / finance",
          isExternal: true,
          concerns: "",
        }),
        ...three
      ),
      [lib("CFO / Finance", false, "Budget control")],
      4
    );
    const cfo = rows.find((r) => r.name === "CFO / Finance")!;
    expect(cfo.isExternal).toBe(false);
    expect(cfo.concerns).toBe("Budget control");
  });

  it("a libraryRole that is NOT in the library is ignored (the model cannot forge library membership)", () => {
    const { rows } = stakeholdersFromAI(
      out(ai({ name: "Invented Role", libraryRole: "Not a library role" }), ...three),
      [lib("CFO / Finance")],
      4
    );
    expect(names(rows)).toContain("Invented Role");
  });

  it("caps the number of suggestions", () => {
    const many = Array.from({ length: 25 }, (_, i) => ai({ name: `Role ${i}` }));
    expect(stakeholdersFromAI(out(...many), [], 4).rows.length).toBeLessThanOrEqual(
      MAX_SUGGESTIONS
    );
  });
});

describe("onlyNewRoles (suggest more never duplicates or overwrites)", () => {
  it("returns only roles not already in the register", () => {
    const suggested = templateStakeholders({
      type: "EVENT_CONFERENCE",
      scale: "MEDIUM",
      library: [],
    });
    const existing = [{ name: "project sponsor" }, { name: "Legal and Compliance" }];
    const fresh = onlyNewRoles(existing, suggested);
    expect(names(fresh)).not.toContain("Project Sponsor");
    expect(names(fresh)).not.toContain("Legal & Compliance");
    expect(fresh.length).toBe(suggested.length - 2);
  });
  it("returns nothing when everything is already there", () => {
    const suggested = templateStakeholders({ type: "CUSTOM", scale: "SMALL", library: [] });
    expect(onlyNewRoles(suggested, suggested)).toEqual([]);
  });
});

describe("the AI output schema", () => {
  const base = {
    name: "CFO / Finance",
    roleTitle: "Approves budget",
    libraryRole: null,
    isExternal: false,
    power: 4,
    interest: 3,
    attitude: "NEUTRAL",
    concerns: "Budget",
    engagementStrategy: "Monthly update",
    suggestedQuadrant: "KEEP_SATISFIED",
  };
  const list = (n: number) => ({ stakeholders: Array.from({ length: n }, () => base) });

  it("needs 3 to 25 stakeholders", () => {
    expect(suggestStakeholdersSchema.safeParse(list(2)).success).toBe(false);
    expect(suggestStakeholdersSchema.safeParse(list(3)).success).toBe(true);
    expect(suggestStakeholdersSchema.safeParse(list(26)).success).toBe(false);
  });
  it("rejects out-of-range scores, unknown attitudes and quadrants", () => {
    const bad = (patch: object) =>
      suggestStakeholdersSchema.safeParse({ stakeholders: [base, base, { ...base, ...patch }] })
        .success;
    expect(bad({ power: 6 })).toBe(false);
    expect(bad({ interest: 0 })).toBe(false);
    expect(bad({ attitude: "ANGRY" })).toBe(false);
    expect(bad({ suggestedQuadrant: "VIP" })).toBe(false);
    expect(bad({ libraryRole: undefined })).toBe(false); // nullable, not optional
  });
});
