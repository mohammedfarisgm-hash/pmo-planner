import { describe, expect, it } from "vitest";
import {
  findRegisterRole,
  functionalWords,
  profileForOwnerRole,
  sameRole,
} from "@/lib/stakeholders/roles";
import { DEFAULT_ROLES } from "@/lib/stakeholders/suggest";
import {
  defaultRaciFor,
  validateRaci,
  type RaciStakeholder,
  type RaciWorkItem,
} from "@/lib/raci/model";
import { templatePlan } from "@/lib/plan/templates";
import { PROJECT_TYPES } from "@/lib/plan/project-types";

// "Add missing owner roles" must not add a second Marketing / Sales / Finance next to the library's; a role the plan
// names that the register lacks gets a real description; and the default RACI consults the functions the work touches.
describe("a plan's owner role against the roles already in the register", () => {
  it("is the same function under another name", () => {
    expect(sameRole("Marketing Lead", "Marketing & Communications")).toBe(true);
    expect(sameRole("Sales Lead", "Sales")).toBe(true);
    expect(sameRole("Finance Partner", "CFO / Finance")).toBe(true);
    expect(sameRole("Facilities Lead", "Facilities")).toBe(true);
    expect(sameRole("Legal & Compliance", "Legal & Compliance")).toBe(true);
  });

  it("is not the same function when only the seniority word matches", () => {
    expect(sameRole("Logistics Lead", "Sales Lead")).toBe(false);
    expect(sameRole("Programme Lead", "Marketing Lead")).toBe(false);
    expect(sameRole("Project Manager", "Project Sponsor")).toBe(false);
    expect(sameRole("Project Manager", "Sales Lead")).toBe(false);
    expect(functionalWords("Project Manager")).toEqual([]);
  });

  it("findRegisterRole prefers the exact name", () => {
    const reg = [
      { id: "1", name: "Marketing & Communications" },
      { id: "2", name: "Marketing Lead" },
    ];
    expect(findRegisterRole("Marketing Lead", reg)?.id).toBe("2");
    expect(findRegisterRole("Marketing Lead", [reg[0]])?.id).toBe("1");
    expect(findRegisterRole("Logistics Lead", reg)).toBeUndefined();
  });

  it("every owner role in the 13 templates that matches a default library role maps to it", () => {
    const library = DEFAULT_ROLES.map((d) => ({ id: d.name, name: d.name }));
    const roles = new Set(
      PROJECT_TYPES.flatMap((t) => templatePlan(t).activities.map((a) => a.ownerRole)).filter(
        Boolean
      )
    );
    for (const role of ["Marketing Lead", "Sales Lead", "Finance Partner"])
      expect(roles.has(role), role).toBe(true);
    expect(findRegisterRole("Marketing Lead", library)?.name).toBe("Marketing & Communications");
    expect(findRegisterRole("Sales Lead", library)?.name).toBe("Sales");
    expect(findRegisterRole("Finance Partner", library)?.name).toBe("CFO / Finance");
  });
});

describe("a profile for a role the register lacks", () => {
  it("every owner role used by the templates gets a real description, concerns and strategy (never 'Role')", () => {
    const roles = new Set(
      PROJECT_TYPES.flatMap((t) => templatePlan(t).activities.map((a) => a.ownerRole)).filter(
        Boolean
      )
    );
    for (const role of roles) {
      const p = profileForOwnerRole(role);
      expect(p.roleTitle.trim().length, role).toBeGreaterThan(10);
      expect(p.roleTitle.toLowerCase(), role).not.toBe("role");
      expect(p.concerns.trim().length, role).toBeGreaterThan(10);
      expect(p.engagementStrategy.trim().length, role).toBeGreaterThan(10);
    }
  });
  it("a role with its own profile says what it does; an unknown one is described from its name", () => {
    expect(profileForOwnerRole("Logistics Lead").roleTitle).toMatch(/venue/i);
    expect(profileForOwnerRole("Zebra Wrangler").roleTitle).toMatch(/zebra wrangler/);
  });
});

describe("default RACI: the functions the work touches are consulted or informed", () => {
  const st = (id: string, name: string): RaciStakeholder => ({ id, name, quadrant: "MONITOR" });
  const people = [
    st("pm", "Project Manager"),
    st("sp", "Project Sponsor"),
    st("legal", "Legal & Compliance"),
    st("fin", "CFO / Finance"),
    st("fac", "Facilities"),
    st("ven", "External Vendors / Suppliers"),
    st("mkt", "Marketing & Communications"),
    st("log", "Logistics Lead"),
  ];
  const item = (id: string, name: string, ownerRole = ""): RaciWorkItem => ({
    id,
    wbsCode: id,
    name,
    ownerRole,
    isGate: false,
    standardKey: null,
    approverStakeholderId: null,
  });
  const rolesOf = (name: string, ownerRole = "") => {
    const cells = defaultRaciFor([item("x", name, ownerRole)], people);
    return Object.fromEntries(cells.map((c) => [c.stakeholderId, c.role]));
  };

  it("Legal is consulted on contracts", () => {
    expect(rolesOf("Negotiate and sign venue contract").legal).toBe("CONSULTED");
  });
  it("Finance is consulted on budget and payments", () => {
    expect(rolesOf("Process supplier payments and track spend").fin).toBe("CONSULTED");
    expect(rolesOf("Prepare event budget and sponsorship plan").fin).toBe("CONSULTED");
  });
  it("Facilities is consulted on venue set-up", () => {
    expect(rolesOf("Venue set-up and technical rehearsal", "Logistics Lead").fac).toBe("CONSULTED");
  });
  it("vendors are consulted on supplier work", () => {
    expect(rolesOf("Book catering, AV and equipment suppliers", "Logistics Lead").ven).toBe(
      "CONSULTED"
    );
  });
  it("Marketing is informed about registration and the agenda", () => {
    expect(rolesOf("Finalise agenda and run-of-show").mkt).toBe("INFORMED");
  });
  it("nobody is added to work that does not touch them, and a person is never in two roles", () => {
    const r = rolesOf("Define event objectives, audience and format");
    expect(Object.keys(r).sort()).toEqual(["pm", "sp"].sort());
    const cells = defaultRaciFor(
      [item("a", "Negotiate and sign venue contract with the supplier")],
      people
    );
    expect(new Set(cells.map((c) => c.stakeholderId)).size).toBe(cells.length);
    // At most three topic cells beyond Responsible and Accountable.
    expect(cells.length).toBeLessThanOrEqual(5);
  });
  it("the matrix stays valid: one Accountable and a Responsible for every activity", () => {
    const items = templatePlan("EVENT_CONFERENCE").activities.map((a) => ({
      ...item(a.id, a.name, a.ownerRole),
      isGate: a.isGate,
      standardKey: a.standardKey,
    }));
    const cells = defaultRaciFor(items, people);
    expect(
      validateRaci(
        items.map((i) => ({ id: i.id, wbsCode: i.wbsCode, name: i.name })),
        cells
      )
    ).toEqual([]);
  });
  it("an owner role maps to the existing stakeholder: Marketing Lead is Responsible as Marketing & Communications", () => {
    expect(rolesOf("Launch promotion campaign", "Marketing Lead").mkt).toBe("RESPONSIBLE");
  });
});
