import { describe, expect, it } from "vitest";
import { parseChangeOps, ChangeOpError, type ChangeOp } from "@/lib/change/ops";
import { applyGovernanceOps, sponsorUserIds, type GovernanceState } from "@/lib/change/governance";
import { templatePlan } from "@/lib/plan/templates";
import { defaultRaciFor, validateRaci, type RaciCell } from "@/lib/raci/model";
import { quadrantFor, type StakeholderRowInput } from "@/lib/stakeholders/model";
import type { Plan } from "@/lib/plan/types";

/** A template plan, with ids that look like database ids (request keys start with new-). */
function withRealIds(p: Plan): Plan {
  const id = new Map<string, string>();
  const of = (x: string) => {
    if (!id.has(x)) id.set(x, `c${id.size}`);
    return id.get(x)!;
  };
  return {
    workstreams: p.workstreams.map((w) => ({ ...w, id: of(w.id) })),
    activities: p.activities.map((a) => ({
      ...a,
      id: of(a.id),
      workstreamId: of(a.workstreamId),
      parentId: a.parentId ? of(a.parentId) : null,
      dependencies: a.dependencies.map((d) => ({ ...d, predecessorId: of(d.predecessorId) })),
    })),
  };
}
const plan = withRealIds(templatePlan("EVENT_CONFERENCE"));
const parents = new Set(plan.activities.map((a) => a.parentId).filter(Boolean));
const leaves = plan.activities.filter((a) => !parents.has(a.id));
const gates = leaves.filter((a) => a.isGate);

const st = (
  id: string,
  name: string,
  over: Partial<StakeholderRowInput> = {}
): StakeholderRowInput => ({
  id,
  name,
  roleTitle: "Role",
  isExternal: false,
  power: 5,
  interest: 5,
  attitude: "SUPPORTER",
  concerns: "",
  engagementStrategy: "",
  linkedUserId: null,
  contactEmail: null,
  ...over,
});
const PM = st("s-pm", "Project Manager");
const SPONSOR = st("s-sp", "Project Sponsor", { linkedUserId: "u-sponsor" });
const VENUE = st("s-venue", "Venue Manager", { power: 3 });
const FINANCE = st("s-fin", "Finance Lead", { power: 3, interest: 3 });
const stakeholders = [PM, SPONSOR, VENUE, FINANCE];

function baseState(): GovernanceState {
  const rows = stakeholders.map((s) => ({
    id: s.id,
    name: s.name,
    quadrant: quadrantFor(s.power, s.interest, 4),
  }));
  const approvers = new Map<string, string | null>(gates.map((g) => [g.id, SPONSOR.id]));
  const cells = defaultRaciFor(
    leaves.map((a) => ({
      id: a.id,
      wbsCode: a.wbsCode,
      name: a.name,
      ownerRole: a.ownerRole,
      isGate: a.isGate,
      standardKey: a.standardKey,
      approverStakeholderId: approvers.get(a.id) ?? null,
    })),
    rows
  );
  return { plan, stakeholders, cells, approvers };
}
const run = (ops: ChangeOp[], state = baseState(), idFor?: (k: string) => string) =>
  applyGovernanceOps(parseChangeOps(ops), state, { idFor, addedActivities: [] });

const accountableOn = (cells: RaciCell[], activityId: string) =>
  cells
    .filter((c) => c.activityId === activityId && c.role === "ACCOUNTABLE")
    .map((c) => c.stakeholderId);
const remove = (id: string): ChangeOp => ({ op: "REMOVE_STAKEHOLDER", stakeholderId: id });
const setRaci = (
  activityId: string,
  stakeholderId: string,
  role: RaciCell["role"] | null
): ChangeOp => ({
  op: "SET_RACI",
  activityId,
  stakeholderId,
  role,
});
const setApprover = (activityId: string, stakeholderId: string): ChangeOp => ({
  op: "SET_GATE_APPROVER",
  activityId,
  stakeholderId,
});
const add = (id: string, name: string, over: Record<string, unknown> = {}): ChangeOp =>
  ({ op: "ADD_STAKEHOLDER", id, name, power: 3, interest: 3, ...over }) as ChangeOp;

describe("the starting state is sound", () => {
  it("the fixture RACI has no violations and every gate an approver", () => {
    const s = baseState();
    expect(validateRaci(leaves, s.cells)).toEqual([]);
    expect(gates.length).toBeGreaterThan(0);
  });
});

describe("parsing the new operations", () => {
  it.each([
    ["a stakeholder without a name", [add("new-a", "  ")]],
    ["power out of range", [add("new-a", "X", { power: 9 })]],
    ["an unknown attitude", [add("new-a", "X", { attitude: "ANGRY" })]],
    ["a bad email", [add("new-a", "X", { contactEmail: "nope" })]],
    [
      "an edit that changes nothing",
      [{ op: "UPDATE_STAKEHOLDER", stakeholderId: "s", changes: {} }],
    ],
    [
      "an unknown RACI role",
      [{ op: "SET_RACI", activityId: "a", stakeholderId: "s", role: "BOSS" }],
    ],
  ])("refuses %s", (_l, input) => {
    expect(() => parseChangeOps(input)).toThrow(ChangeOpError);
  });
  it("a stakeholder key and an activity key cannot be the same", () => {
    expect(() =>
      parseChangeOps([
        add("new-1", "X"),
        {
          op: "ADD_ACTIVITY",
          id: "new-1",
          workstreamId: "w",
          parentId: null,
          name: "A",
          duration: 1,
        },
      ])
    ).toThrow(/share a key/);
  });
  it("fills the defaults of an added stakeholder", () => {
    const [o] = parseChangeOps([add("new-1", " Legal ")]);
    expect(o).toMatchObject({
      name: "Legal",
      roleTitle: "",
      isExternal: false,
      attitude: "NEUTRAL",
      linkedUserId: null,
    });
  });
});

describe("adding and editing stakeholders", () => {
  it("adds one with the id the caller chooses, and later operations can use its key", () => {
    const r = run(
      [add("new-legal", "Legal Counsel"), setRaci(leaves[0].id, "new-legal", "CONSULTED")],
      baseState(),
      (k) => `real-${k}`
    );
    expect(r.stakeholders.map((s) => s.id)).toContain("real-new-legal");
    expect(r.added).toEqual([{ key: "new-legal", id: "real-new-legal", name: "Legal Counsel" }]);
    expect(
      r.cells.some((c) => c.stakeholderId === "real-new-legal" && c.role === "CONSULTED")
    ).toBe(true);
    expect(r.summary[0]).toMatch(/Add stakeholder "Legal Counsel"/);
  });

  it("edits fields, validates the result, and leaves the others alone", () => {
    const r = run([
      {
        op: "UPDATE_STAKEHOLDER",
        stakeholderId: VENUE.id,
        changes: { power: 5, roleTitle: "Venue lead" },
      },
    ]);
    expect(r.stakeholders.find((s) => s.id === VENUE.id)).toMatchObject({
      power: 5,
      roleTitle: "Venue lead",
      interest: VENUE.interest,
    });
    expect(r.updated).toEqual([{ id: VENUE.id, name: "Venue Manager" }]);
    expect(r.summary[0]).toMatch(/Edit stakeholder "Venue Manager": role, power/);
  });

  it.each([
    [
      "an unknown stakeholder",
      () => [
        { op: "UPDATE_STAKEHOLDER", stakeholderId: "nope", changes: { power: 2 } } as ChangeOp,
      ],
      /does not exist/,
    ],
    [
      "a key that was never added",
      () => [setRaci(leaves[0].id, "new-ghost", "INFORMED")],
      /add it earlier/,
    ],
    [
      "removing a stakeholder the request adds",
      () => [add("new-x", "X"), remove("new-x")],
      /already in the register/,
    ],
    [
      "a blank name",
      () => [
        { op: "UPDATE_STAKEHOLDER", stakeholderId: VENUE.id, changes: { name: "   " } } as ChangeOp,
      ],
      /name/i,
    ],
  ])("refuses %s", (_l, ops, msg) => {
    expect(() => run(ops())).toThrow(msg);
  });

  it("refuses more than the register's maximum", () => {
    const many = Array.from({ length: 60 }, (_, i) => add(`new-${i}`, `S${i}`));
    expect(() => run(many)).toThrow(/at most 60/);
  });
});

describe("RACI changes", () => {
  it("makes someone Accountable: the previous Accountable person becomes Responsible", () => {
    const a = leaves.find((x) => !x.isGate)!;
    const before = accountableOn(baseState().cells, a.id)[0];
    const r = run([setRaci(a.id, FINANCE.id, "ACCOUNTABLE")]);
    expect(accountableOn(r.cells, a.id)).toEqual([FINANCE.id]);
    expect(r.cells.find((c) => c.activityId === a.id && c.stakeholderId === before)?.role).toBe(
      "RESPONSIBLE"
    );
    expect(r.raciChanges).toBeGreaterThan(0);
    expect(r.summary[0]).toMatch(/Finance Lead is A on/);
  });

  it("clears a role with null", () => {
    const a = leaves.find((x) => !x.isGate)!;
    const c = baseState().cells.find((x) => x.activityId === a.id && x.role === "RESPONSIBLE")!;
    const r = run([setRaci(a.id, c.stakeholderId, null)]);
    expect(r.cells.some((x) => x.activityId === a.id && x.stakeholderId === c.stakeholderId)).toBe(
      false
    );
  });

  it("refuses a group, an unknown activity and an unknown stakeholder", () => {
    // The template has no groups: make one by nesting a task under another in the same workstream.
    const [g, child] = leaves.filter((x) => !x.isGate && x.workstreamId === leaves[0].workstreamId);
    const nested: GovernanceState = {
      ...baseState(),
      plan: {
        ...plan,
        activities: plan.activities.map((x) => (x.id === child.id ? { ...x, parentId: g.id } : x)),
      },
    };
    expect(() => run([setRaci(g.id, PM.id, "INFORMED")], nested)).toThrow(/group/);
    expect(() => run([setRaci("nope", PM.id, "INFORMED")])).toThrow(/activity does not exist/);
    expect(() => run([setRaci(leaves[0].id, "nope", "INFORMED")])).toThrow(
      /stakeholder does not exist/
    );
  });
});

describe("gate approvers", () => {
  it("changes the approver of a gate; refuses anything that is not a gate", () => {
    const r = run([setApprover(gates[0].id, FINANCE.id)]);
    expect(r.approvers.get(gates[0].id)).toBe(FINANCE.id);
    expect(() => run([setApprover(leaves.find((a) => !a.isGate)!.id, FINANCE.id)])).toThrow(
      /not an approval gate/
    );
  });
});

describe("removing a stakeholder", () => {
  it("is fine for someone nobody depends on, and drops their RACI cells", () => {
    const r = run([remove(FINANCE.id)]);
    expect(r.stakeholders.some((s) => s.id === FINANCE.id)).toBe(false);
    expect(r.cells.some((c) => c.stakeholderId === FINANCE.id)).toBe(false);
    expect(r.removed).toEqual([{ id: FINANCE.id, name: "Finance Lead" }]);
  });

  it("is BLOCKED while they approve a gate, naming the gate", () => {
    const err = (() => {
      try {
        run([remove(SPONSOR.id)]);
      } catch (e) {
        return e as Error;
      }
    })();
    expect(err).toBeInstanceOf(ChangeOpError);
    expect(err!.message).toContain(`"Project Sponsor" approves the gate`);
    expect(err!.message).toContain(gates[0].name);
  });

  it("is allowed once the same request gives every one of their gates another approver, in either order", () => {
    // Nobody else holds accountability on the gates either, so make the new approver Accountable on them too.
    const reassign = (otherThan: string) => [
      ...gates.map((g) => setApprover(g.id, otherThan)),
      ...leaves.flatMap((a) =>
        accountableOn(baseState().cells, a.id).includes(SPONSOR.id)
          ? [setRaci(a.id, otherThan, "ACCOUNTABLE")]
          : []
      ),
    ];
    const first = run([...reassign(FINANCE.id), remove(SPONSOR.id)]);
    const last = run([remove(SPONSOR.id), ...reassign(FINANCE.id)]);
    for (const r of [first, last]) {
      expect([...r.approvers.values()].every((v) => v === FINANCE.id || v === null)).toBe(true);
      expect(r.stakeholders.some((s) => s.id === SPONSOR.id)).toBe(false);
    }
    expect(first.cells).toEqual(last.cells);
  });

  it("is BLOCKED while they are the only Accountable person on an activity, listing it", () => {
    // Make Finance the only Accountable person on one task, then try to remove them.
    const a = leaves.find((x) => !x.isGate)!;
    const s = baseState();
    s.cells = s.cells.filter((c) => !(c.activityId === a.id && c.role === "ACCOUNTABLE"));
    s.cells.push({ activityId: a.id, stakeholderId: FINANCE.id, role: "ACCOUNTABLE" });
    const attempt = () => run([remove(FINANCE.id)], s);
    expect(attempt).toThrow(ChangeOpError);
    expect(attempt).toThrow(/no Accountable person/);
    expect(attempt).toThrow(a.name);
  });

  it("is allowed once the same request makes someone else Accountable there, before or after", () => {
    const a = leaves.find((x) => !x.isGate)!;
    const mk = () => {
      const s = baseState();
      s.cells = s.cells.filter((c) => !(c.activityId === a.id && c.role === "ACCOUNTABLE"));
      s.cells.push({ activityId: a.id, stakeholderId: FINANCE.id, role: "ACCOUNTABLE" });
      return s;
    };
    const after = run([remove(FINANCE.id), setRaci(a.id, PM.id, "ACCOUNTABLE")], mk());
    const before = run([setRaci(a.id, PM.id, "ACCOUNTABLE"), remove(FINANCE.id)], mk());
    for (const r of [after, before]) expect(accountableOn(r.cells, a.id)).toEqual([PM.id]);
  });

  it("is NOT blocked when someone else is Accountable already (Finance was only Responsible)", () => {
    const a = leaves.find((x) => !x.isGate)!;
    const s = baseState();
    s.cells.push({ activityId: a.id, stakeholderId: FINANCE.id, role: "CONSULTED" });
    expect(() => run([remove(FINANCE.id)], s)).not.toThrow();
  });
});

describe("who counts as the project sponsor", () => {
  it("is the users linked to a stakeholder named Project Sponsor", () => {
    expect([...sponsorUserIds(stakeholders)]).toEqual(["u-sponsor"]);
    expect(sponsorUserIds([st("x", "Venue Manager", { linkedUserId: "u-venue" })]).size).toBe(0);
  });

  it("changes are flagged in the summary when they change that set", () => {
    const relink = run([
      { op: "UPDATE_STAKEHOLDER", stakeholderId: SPONSOR.id, changes: { linkedUserId: "u-other" } },
    ]);
    expect(relink.sponsorChanged).toBe(true);
    expect(relink.summary.at(-1)).toMatch(/who can approve change requests/);

    const rename = run([
      {
        op: "UPDATE_STAKEHOLDER",
        stakeholderId: SPONSOR.id,
        changes: { name: "Executive Champion" },
      },
      setApprover(gates[0].id, PM.id),
    ]);
    expect(rename.sponsorChanged).toBe(true);

    const addOne = run([add("new-sp", "Project Sponsor", { linkedUserId: "u-me" })]);
    expect(addOne.sponsorChanged).toBe(true);

    const unrelated = run([
      { op: "UPDATE_STAKEHOLDER", stakeholderId: VENUE.id, changes: { power: 4 } },
    ]);
    expect(unrelated.sponsorChanged).toBe(false);
    expect(unrelated.summary.join(" ")).not.toMatch(/who can approve/);
  });
});
