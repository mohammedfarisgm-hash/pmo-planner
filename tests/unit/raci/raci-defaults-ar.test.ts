import { describe, expect, it } from "vitest";
import {
  completeRaci,
  defaultRaciFor,
  isAccountableRole,
  isResponsibleRole,
  setRole,
  validateRaci,
  type RaciCell,
  type RaciStakeholder,
  type RaciWorkItem,
} from "@/lib/raci/model";
import { isProjectManagerName, templateComms } from "@/lib/comms/model";
import { commsFromAI } from "@/lib/comms/from-ai";
import { registerNameFor } from "@/lib/stakeholders/roles";

// The combined role "A/R" (the same person does the work and answers for it), the default RACI for the PM's own
// documents and for the days of an event, and a communication plan that does not list its own author as an audience.
const st = (id: string, name: string): RaciStakeholder => ({ id, name, quadrant: "MONITOR" });
const people: RaciStakeholder[] = [
  st("pm", "Project Manager"),
  st("sp", "Project Sponsor"),
  st("sc", "Steering Committee"),
  st("log", "Logistics Lead"),
  st("fac", "Facilities"),
  st("ven", "External Vendors / Suppliers"),
  st("cust", "Customers / End Users"),
  st("par", "Partners"),
  st("mkt", "Marketing & Communications"),
];
const item = (id: string, name: string, over: Partial<RaciWorkItem> = {}): RaciWorkItem => ({
  id,
  wbsCode: id,
  name,
  ownerRole: "",
  isGate: false,
  standardKey: null,
  approverStakeholderId: null,
  ...over,
});
const roles = (items: RaciWorkItem[], who: RaciStakeholder[], id: string) =>
  Object.fromEntries(
    defaultRaciFor(items, who)
      .filter((c) => c.activityId === id)
      .map((c) => [c.stakeholderId, c.role])
  );

describe("A/R, the combined role", () => {
  const act = [{ id: "a", wbsCode: "1", name: "Scope Statement" }];
  it("counts as the one Accountable AND as a Responsible person", () => {
    expect(isAccountableRole("ACCOUNTABLE_RESPONSIBLE")).toBe(true);
    expect(isResponsibleRole("ACCOUNTABLE_RESPONSIBLE")).toBe(true);
    expect(isAccountableRole("RESPONSIBLE")).toBe(false);
    const cells: RaciCell[] = [
      { activityId: "a", stakeholderId: "pm", role: "ACCOUNTABLE_RESPONSIBLE" },
    ];
    expect(validateRaci(act, cells)).toEqual([]);
  });
  it("is still exactly one Accountable: a second one is a violation", () => {
    const two: RaciCell[] = [
      { activityId: "a", stakeholderId: "pm", role: "ACCOUNTABLE_RESPONSIBLE" },
      { activityId: "a", stakeholderId: "sp", role: "ACCOUNTABLE" },
    ];
    expect(validateRaci(act, two).map((v) => v.kind)).toEqual(["MULTIPLE_ACCOUNTABLE"]);
  });
  it("an A/R cell alone still needs nothing else, and an A without any R is still refused", () => {
    expect(
      validateRaci(act, [{ activityId: "a", stakeholderId: "sp", role: "ACCOUNTABLE" }]).map(
        (v) => v.kind
      )
    ).toEqual(["NO_RESPONSIBLE"]);
  });
  it("making someone Accountable moves it: the previous A/R person keeps the work as Responsible", () => {
    const next = setRole(
      [{ activityId: "a", stakeholderId: "pm", role: "ACCOUNTABLE_RESPONSIBLE" }],
      "a",
      "sp",
      "ACCOUNTABLE"
    );
    expect(next.find((c) => c.stakeholderId === "pm")?.role).toBe("RESPONSIBLE");
    expect(next.find((c) => c.stakeholderId === "sp")?.role).toBe("ACCOUNTABLE");
  });
  it("completeRaci leaves an A/R cell alone and adds nothing for it", () => {
    const cells: RaciCell[] = [
      { activityId: "a", stakeholderId: "pm", role: "ACCOUNTABLE_RESPONSIBLE" },
    ];
    const r = completeRaci(
      [item("a", "Scope Statement", { standardKey: "SCOPE_STATEMENT" })],
      people,
      cells
    );
    expect(r.cells).toEqual(cells);
    expect(r.repairs).toEqual([]);
  });
});

describe("default RACI: the Project Manager's documents", () => {
  const keys: [string, string][] = [
    ["STAKEHOLDER_REGISTER", "Stakeholder Register"],
    ["SCOPE_STATEMENT", "Scope Statement"],
    ["WBS", "Work Breakdown Structure"],
    ["BASELINES", "Schedule & Budget Baseline"],
    ["RISK_REGISTER", "Risk Register"],
    ["COMM_PLAN", "Communication Plan"],
    ["LESSONS_LEARNED", "Lessons Learned"],
  ];
  for (const [key, name] of keys)
    it(`${name}: the PM is A/R and the Sponsor is Consulted`, () => {
      const r = roles(
        [item("d", name, { standardKey: key, ownerRole: "Project Manager" })],
        people,
        "d"
      );
      expect(r.pm).toBe("ACCOUNTABLE_RESPONSIBLE");
      expect(r.sp).toBe("CONSULTED");
    });

  it("without a Sponsor the Steering Committee is Consulted", () => {
    const noSponsor = people.filter((p) => p.id !== "sp");
    const r = roles(
      [
        item("d", "Scope Statement", {
          standardKey: "SCOPE_STATEMENT",
          ownerRole: "Project Manager",
        }),
      ],
      noSponsor,
      "d"
    );
    expect(r.pm).toBe("ACCOUNTABLE_RESPONSIBLE");
    expect(r.sc).toBe("CONSULTED");
  });

  it("gates keep their approver as Accountable, and the Project Charter is not one of the PM's own documents", () => {
    const gate = item("g", "Plan Approval", {
      isGate: true,
      standardKey: "GATE_PLAN",
      approverStakeholderId: "sc",
    });
    const g = roles([gate], people, "g");
    expect(g.sc).toBe("ACCOUNTABLE");
    expect(g.pm).toBe("RESPONSIBLE");
    const charter = roles(
      [
        item("c", "Project Charter", {
          standardKey: "PROJECT_CHARTER",
          ownerRole: "Project Manager",
        }),
      ],
      people,
      "c"
    );
    expect(charter.pm).not.toBe("ACCOUNTABLE_RESPONSIBLE");
  });

  it("the whole matrix is valid and completeRaci has nothing to repair", () => {
    const items = [
      ...keys.map(([k, n], i) =>
        item(`d${i}`, n, { standardKey: k, ownerRole: "Project Manager" })
      ),
      item("g", "Plan Approval", {
        isGate: true,
        standardKey: "GATE_PLAN",
        approverStakeholderId: "sc",
      }),
      item("x", "Execute Day 1", { eventDay: 1, ownerRole: "Programme Lead" }),
    ];
    const cells = defaultRaciFor(items, people);
    expect(validateRaci(items, cells)).toEqual([]);
    expect(completeRaci(items, people, cells).repairs).toEqual([]);
  });
});

describe("default RACI: the days of the event", () => {
  const day = item("e1", "Execute Day 1", { eventDay: 1, ownerRole: "Programme Lead" });
  const withProgramme = [...people, st("prog", "Programme Lead")];
  it("Logistics Lead R and Programme Lead R, Facilities C, vendors C, Sponsor / customers / partners I, exactly one A", () => {
    const r = roles([day], withProgramme, "e1");
    expect(r).toMatchObject({
      log: "RESPONSIBLE",
      prog: "RESPONSIBLE",
      fac: "CONSULTED",
      ven: "CONSULTED",
      sp: "INFORMED",
      cust: "INFORMED",
      par: "INFORMED",
    });
    const accountable = Object.values(r).filter(
      (x) => x === "ACCOUNTABLE" || x === "ACCOUNTABLE_RESPONSIBLE"
    );
    expect(accountable).toHaveLength(1);
    expect(r.pm).toBe("ACCOUNTABLE");
  });
  it("when the owner is the one who would be Accountable, there is still one A and no second role for the person", () => {
    const pmOwned = item("e2", "Execute Day 2", { eventDay: 2, ownerRole: "Project Manager" });
    const cells = defaultRaciFor([pmOwned], withProgramme).filter((c) => c.activityId === "e2");
    expect(validateRaci([pmOwned], cells)).toEqual([]);
    expect(new Set(cells.map((c) => c.stakeholderId)).size).toBe(cells.length);
  });
  it("is valid, and an activity that is not an event day does not get the pattern", () => {
    expect(validateRaci([day], defaultRaciFor([day], people))).toEqual([]);
    const other = roles(
      [item("o", "Book the speakers", { ownerRole: "Programme Lead" })],
      people,
      "o"
    );
    expect(other.cust).toBeUndefined();
    expect(other.par).toBeUndefined();
  });
  it("without a Logistics Lead the work still has a Responsible person and one Accountable", () => {
    const without = people.filter((p) => p.id !== "log");
    const r = defaultRaciFor([day], without).filter((c) => c.activityId === "e1");
    expect(validateRaci([day], r)).toEqual([]);
  });
});

describe("the communication plan is not for its author", () => {
  const sts = [
    {
      id: "pm",
      name: "Project Manager",
      isExternal: false,
      quadrant: "MANAGE_CLOSELY" as const,
      concerns: "",
    },
    {
      id: "sp",
      name: "Project Sponsor",
      isExternal: false,
      quadrant: "MANAGE_CLOSELY" as const,
      concerns: "",
    },
    {
      id: "cu",
      name: "Customers / End Users",
      isExternal: true,
      quadrant: "KEEP_INFORMED" as const,
      concerns: "",
    },
  ];
  it("the built-in plan has no row for the Project Manager, and still one for everyone else and the team", () => {
    const rows = templateComms(sts);
    expect(
      rows.some((r) => r.stakeholderId === "pm" || isProjectManagerName(r.audienceLabel))
    ).toBe(false);
    expect(rows.filter((r) => r.stakeholderId === "sp")).toHaveLength(1);
    expect(rows.some((r) => r.audienceLabel === "Project team")).toBe(true);
  });
  it("a model's row for the Project Manager is dropped, and the PM is not topped up", () => {
    const out = commsFromAI(
      {
        items: [
          {
            stakeholder: "s1",
            audience: "Project Manager",
            information: "x",
            format: "Report",
            frequency: "Weekly",
            channel: "Email",
            ownerRole: "Project Manager",
            recurringMeeting: false,
          },
          {
            stakeholder: null,
            audience: "Project Manager",
            information: "x",
            format: "Report",
            frequency: "Weekly",
            channel: "Email",
            ownerRole: "Project Manager",
            recurringMeeting: false,
          },
        ],
      } as never,
      new Map([["s1", "pm"]]),
      sts
    );
    expect(
      out.rows.some((r) => r.stakeholderId === "pm" || isProjectManagerName(r.audienceLabel))
    ).toBe(false);
    expect(out.notes.join(" ")).toMatch(/Project Manager/);
  });
});

describe("an owner role takes the register's name", () => {
  const register = [
    { name: "Marketing & Communications" },
    { name: "CFO / Finance" },
    { name: "Sales" },
    { name: "Project Manager" },
  ];
  it("maps a function to the register entry, and a role the register lacks to null", () => {
    expect(registerNameFor("Marketing Lead", register)).toBe("Marketing & Communications");
    expect(registerNameFor("Finance Partner", register)).toBe("CFO / Finance");
    expect(registerNameFor("Sales Lead", register)).toBe("Sales");
    expect(registerNameFor("Project Manager", register)).toBe("Project Manager");
    expect(registerNameFor("Logistics Lead", register)).toBeNull();
  });
});
