import { describe, expect, it } from "vitest";
import {
  applyOwnerPolicy,
  completeRaci,
  defaultRaciFor,
  roleOf,
  validateRaci,
  type RaciCell,
  type RaciRole,
  type RaciStakeholder,
  type RaciWorkItem,
} from "@/lib/raci/model";
import { rng } from "../../helpers/sched";

const st = (
  id: string,
  name: string,
  quadrant: RaciStakeholder["quadrant"] = "MONITOR"
): RaciStakeholder => ({ id, name, quadrant });
const item = (id: string, over: Partial<RaciWorkItem> = {}): RaciWorkItem => ({
  id,
  wbsCode: id,
  name: `Activity ${id}`,
  ownerRole: "",
  isGate: false,
  standardKey: null,
  approverStakeholderId: null,
  ...over,
});
const cell = (activityId: string, stakeholderId: string, role: RaciRole): RaciCell => ({
  activityId,
  stakeholderId,
  role,
});

// The owner roles of the demo project, none of which is in the register.
const OWNERS = [
  "Logistics Lead",
  "Technical Director",
  "Conference Director",
  "Marketing Lead",
  "Registration Lead",
  "Risk Manager",
];
const ordinary = OWNERS.map((o, i) => item(`w${i}`, { ownerRole: o }));
const gate = item("g1", { isGate: true, ownerRole: "Project Sponsor" });
const charter = item("c1", { standardKey: "PROJECT_CHARTER", ownerRole: "Project Manager" });
const ITEMS = [...ordinary, gate, charter];

const PM = st("pm", "Project Manager", "MANAGE_CLOSELY");
const SPONSOR = st("sp", "Project Sponsor", "MANAGE_CLOSELY");
const STEERING = st("sc", "Steering Committee", "MANAGE_CLOSELY");
const VENUE = st("ven", "Venue Manager", "KEEP_INFORMED");

describe("default RACI when the owner role is not in the register", () => {
  const cells = defaultRaciFor(ITEMS, [PM, SPONSOR, STEERING, VENUE]);

  it("the Project Manager is Responsible, never the Sponsor", () => {
    for (const w of ordinary) {
      expect(roleOf(cells, w.id, "pm"), w.ownerRole).toBe("RESPONSIBLE");
      expect(roleOf(cells, w.id, "sp"), w.ownerRole).not.toBe("RESPONSIBLE");
    }
  });

  it("someone senior who is not the Sponsor is Accountable when the register has one", () => {
    for (const w of ordinary) expect(roleOf(cells, w.id, "sc"), w.ownerRole).toBe("ACCOUNTABLE");
  });

  it("the Sponsor is Accountable only as a last resort, when nobody else could be", () => {
    const small = defaultRaciFor(ITEMS, [PM, SPONSOR, VENUE]);
    // Venue Manager is not someone to be managed closely: the Sponsor stands behind it.
    for (const w of ordinary) expect(roleOf(small, w.id, "sp")).toBe("ACCOUNTABLE");
    expect(validateRaci(ITEMS, small)).toEqual([]);
  });

  it("with the Sponsor as the last resort, a junior stakeholder listed before the Sponsor is not picked instead", () => {
    // The register lists the Venue Manager before the Sponsor: still the Sponsor, not the Venue Manager, stands behind it.
    const c = defaultRaciFor([ordinary[0]], [PM, VENUE, SPONSOR]);
    expect(roleOf(c, "w0", "sp")).toBe("ACCOUNTABLE");
    expect(roleOf(c, "w0", "ven")).toBeNull();
    // And when the model leaves the Accountable out, the repair does the same.
    const fixed = completeRaci(
      [ordinary[0]],
      [PM, VENUE, SPONSOR],
      [cell("w0", "pm", "RESPONSIBLE")]
    );
    expect(roleOf(fixed.cells, "w0", "sp")).toBe("ACCOUNTABLE");
  });

  it("gates and the charter keep the Sponsor Accountable", () => {
    expect(roleOf(cells, "g1", "sp")).toBe("ACCOUNTABLE");
    expect(roleOf(cells, "g1", "pm")).toBe("RESPONSIBLE");
    expect(roleOf(cells, "c1", "sp")).toBe("ACCOUNTABLE");
  });

  it("once the owner role is a stakeholder, it is Responsible and the Project Manager is Accountable", () => {
    const register = [PM, SPONSOR, STEERING, st("log", "Logistics Lead")];
    const c = defaultRaciFor([ordinary[0]], register);
    expect(roleOf(c, "w0", "log")).toBe("RESPONSIBLE");
    expect(roleOf(c, "w0", "pm")).toBe("ACCOUNTABLE");
    expect(roleOf(c, "w0", "sp")).toBeNull();
  });

  it("is valid, and the Sponsor is never Responsible on ordinary work, whatever the register", () => {
    const r = rng(77);
    for (let trial = 0; trial < 300; trial++) {
      const extra = Array.from({ length: r.int(0, 5) }, (_, i) =>
        st(
          `x${i}`,
          `Role ${i}`,
          (["MANAGE_CLOSELY", "KEEP_SATISFIED", "KEEP_INFORMED", "MONITOR"] as const)[r.int(0, 3)]
        )
      );
      const register = [PM, SPONSOR, ...extra];
      const items = [
        ...ordinary.slice(0, r.int(1, 6)),
        ...(r.chance(0.5) ? [gate] : []),
        ...(r.chance(0.5) ? [charter] : []),
      ];
      const c = defaultRaciFor(items, register);
      expect(validateRaci(items, c)).toEqual([]);
      for (const w of items.filter((x) => !x.isGate && x.standardKey !== "PROJECT_CHARTER"))
        expect(roleOf(c, w.id, "sp")).not.toBe("RESPONSIBLE");
    }
  });
});

describe("repairing a model's matrix", () => {
  it("a missing Responsible is never the Sponsor while someone else could be", () => {
    const out = completeRaci(
      [ordinary[0]],
      [SPONSOR, PM, STEERING],
      [cell("w0", "sc", "ACCOUNTABLE")]
    );
    expect(roleOf(out.cells, "w0", "sp")).toBeNull();
    expect(roleOf(out.cells, "w0", "pm")).toBe("RESPONSIBLE");
  });

  it("a missing Accountable on ordinary work is not the Sponsor when someone senior is in the register", () => {
    const out = completeRaci(
      [ordinary[0]],
      [PM, SPONSOR, STEERING],
      [cell("w0", "pm", "RESPONSIBLE")]
    );
    expect(roleOf(out.cells, "w0", "sc")).toBe("ACCOUNTABLE");
    expect(roleOf(out.cells, "w0", "sp")).toBeNull();
  });

  it("the Sponsor as Responsible for day-to-day work is reset to the default; gates are left alone", () => {
    const register = [PM, SPONSOR, STEERING];
    const model: RaciCell[] = [
      cell("w0", "sp", "RESPONSIBLE"),
      cell("w0", "pm", "ACCOUNTABLE"),
      cell("w1", "pm", "RESPONSIBLE"),
      cell("w1", "sp", "ACCOUNTABLE"),
      cell("g1", "sp", "ACCOUNTABLE"),
      cell("g1", "pm", "RESPONSIBLE"),
    ];
    const items = [ordinary[0], ordinary[1], gate];
    const out = applyOwnerPolicy(items, register, model);
    expect(roleOf(out.cells, "w0", "sp")).toBeNull();
    expect(roleOf(out.cells, "w0", "pm")).toBe("RESPONSIBLE");
    // w1: the Sponsor was Accountable although a steering committee exists.
    expect(roleOf(out.cells, "w1", "sc")).toBe("ACCOUNTABLE");
    expect(roleOf(out.cells, "w1", "sp")).toBeNull();
    // The gate is exactly as the model had it.
    expect(out.cells.filter((c) => c.activityId === "g1")).toEqual(
      model.filter((c) => c.activityId === "g1")
    );
    expect(out.repairs).toHaveLength(2);
    expect(validateRaci(items, out.cells)).toEqual([]);
  });

  it("leaves an Accountable Sponsor alone when nobody else could be, and is idempotent", () => {
    const register = [PM, SPONSOR];
    const model = [cell("w0", "pm", "RESPONSIBLE"), cell("w0", "sp", "ACCOUNTABLE")];
    const once = applyOwnerPolicy([ordinary[0]], register, model);
    expect(once.cells).toEqual(model);
    expect(once.repairs).toEqual([]);
    const twice = applyOwnerPolicy(
      [ordinary[0]],
      register,
      applyOwnerPolicy([ordinary[0]], [PM, SPONSOR, STEERING], model).cells
    );
    expect(applyOwnerPolicy([ordinary[0]], [PM, SPONSOR, STEERING], twice.cells).repairs).toEqual(
      []
    );
  });

  it("work the plan gives to the Sponsor is theirs: the Sponsor stays Responsible for it", () => {
    const own = item("own", { ownerRole: "Project Sponsor" });
    const model = [cell("own", "sp", "RESPONSIBLE"), cell("own", "pm", "ACCOUNTABLE")];
    const out = applyOwnerPolicy([own], [PM, SPONSOR, STEERING], model);
    expect(out.cells).toEqual(model);
    expect(out.repairs).toEqual([]);
  });

  it("on a gate or the charter a Responsible Sponsor is reset: the Sponsor approves, the Project Manager prepares", () => {
    const register = [PM, SPONSOR, STEERING];
    const model = [
      cell("g1", "sp", "RESPONSIBLE"),
      cell("g1", "sc", "ACCOUNTABLE"),
      cell("c1", "sp", "RESPONSIBLE"),
      cell("c1", "pm", "ACCOUNTABLE"),
    ];
    const out = applyOwnerPolicy([gate, charter], register, model);
    for (const id of ["g1", "c1"]) {
      expect(roleOf(out.cells, id, "pm"), id).toBe("RESPONSIBLE");
      expect(roleOf(out.cells, id, "sp"), id).toBe("ACCOUNTABLE");
    }
    expect(validateRaci([gate, charter], out.cells)).toEqual([]);
  });

  it("a register without a Sponsor is not touched", () => {
    const model = [cell("w0", "pm", "RESPONSIBLE"), cell("w0", "sc", "ACCOUNTABLE")];
    expect(applyOwnerPolicy([ordinary[0]], [PM, STEERING], model).cells).toEqual(model);
  });
});
