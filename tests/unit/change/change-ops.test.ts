import { describe, expect, it } from "vitest";
import {
  ChangeOpError,
  applyChangeOps,
  parseChangeOps,
  type AddActivityOp,
  type ChangeOp,
} from "@/lib/change/ops";
import { buildImpact, changeImpactSchema, impactFingerprint } from "@/lib/change/impact";
import { templatePlan } from "@/lib/plan/templates";
import { STANDARD_KEYS } from "@/lib/plan/standard";
import { createCalendar, schedulePlan, type SchedActivity } from "@/lib/scheduler";
import type { Plan } from "@/lib/plan/types";

/** A template plan, with ids that look like database ids (the editor's own ids start with new-, as request keys do). */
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
const plan: Plan = withRealIds(templatePlan("EVENT_CONFERENCE"));
const leaves = (p: Plan) => {
  const parents = new Set(p.activities.map((a) => a.parentId).filter(Boolean));
  return p.activities.filter((a) => !parents.has(a.id));
};
const tasks = leaves(plan).filter((a) => !a.isMilestone && !a.standardKey);
const ws = plan.workstreams[0].id;

const opts = (over: Partial<Parameters<typeof applyChangeOps>[2]> = {}) => ({
  startedIds: new Set<string>(),
  stakeholderIds: new Set(["s1"]),
  requiredStandardKeys: STANDARD_KEYS,
  ...over,
});
const add = (over: Partial<AddActivityOp> = {}): AddActivityOp => ({
  op: "ADD_ACTIVITY",
  id: "new-x",
  workstreamId: ws,
  parentId: null,
  name: "Extra rehearsal",
  description: "",
  deliverable: "",
  processGroup: "EXECUTING",
  duration: 3,
  isMilestone: false,
  isGate: false,
  ownerRole: "",
  approverStakeholderId: null,
  dependencies: [],
  ...over,
});

describe("parseChangeOps", () => {
  it("accepts valid operations and fills the defaults", () => {
    const ops = parseChangeOps([{ op: "REMOVE_ACTIVITY", activityId: "a" }]);
    expect(ops).toEqual([{ op: "REMOVE_ACTIVITY", activityId: "a" }]);
    const [a] = parseChangeOps([
      {
        op: "ADD_ACTIVITY",
        id: "new-1",
        workstreamId: "w",
        parentId: null,
        name: " X ",
        duration: 2,
      },
    ]) as AddActivityOp[];
    expect(a).toMatchObject({
      name: "X",
      processGroup: "EXECUTING",
      isGate: false,
      dependencies: [],
    });
  });

  it.each([
    ["nothing", []],
    ["not a list", { op: "REMOVE_ACTIVITY", activityId: "a" }],
    ["unknown operation", [{ op: "DROP_TABLE" }]],
    ["a key that is not new-", [add({ id: "abc" })]],
    ["a blank name", [add({ name: "  " })]],
    ["a negative duration", [add({ duration: -1 })]],
    [
      "a fractional lag",
      [{ op: "SET_DEPENDENCY", successorId: "a", predecessorId: "b", type: "FS", lagDays: 0.5 }],
    ],
    [
      "an unknown link type",
      [{ op: "SET_DEPENDENCY", successorId: "a", predecessorId: "b", type: "XX", lagDays: 0 }],
    ],
    [
      "too many changes",
      Array.from({ length: 61 }, () => ({ op: "REMOVE_ACTIVITY", activityId: "a" })),
    ],
  ])("refuses %s", (_label, input) => {
    expect(() => parseChangeOps(input)).toThrow(ChangeOpError);
  });

  it("refuses two added activities with the same key", () => {
    expect(() => parseChangeOps([add(), add()])).toThrow(/share a key/);
  });
});

describe("applyChangeOps", () => {
  it("adds an activity with its links, renumbers, and leaves the input plan alone", () => {
    const pred = tasks[0];
    const before = JSON.stringify(plan);
    const r = applyChangeOps(
      plan,
      [add({ dependencies: [{ predecessorId: pred.id, type: "FS", lagDays: 1 }] })],
      opts()
    );
    expect(JSON.stringify(plan)).toBe(before);
    const made = r.plan.activities.find((a) => a.name === "Extra rehearsal")!;
    expect(made.id).toBe("new-x");
    expect(made.dependencies).toEqual([{ predecessorId: pred.id, type: "FS", lagDays: 1 }]);
    expect([made.durationO, made.durationM, made.durationP]).toEqual([3, 3, 3]);
    expect(made.standardKey).toBeNull();
    expect(r.plan.activities).toHaveLength(plan.activities.length + 1);
    expect(r.added).toEqual([{ key: "new-x", id: "new-x", name: "Extra rehearsal" }]);
    expect(r.summary[0]).toMatch(/Add activity "Extra rehearsal".*3 working days.*1 link/);
    // Appending leaves every existing code alone.
    const oldCodes = new Map(plan.activities.map((a) => [a.id, a.wbsCode]));
    for (const a of r.plan.activities)
      if (oldCodes.has(a.id)) expect(a.wbsCode).toBe(oldCodes.get(a.id));
  });

  it("uses the id the caller chooses for an added activity, and resolves later references to it", () => {
    const r = applyChangeOps(
      plan,
      [
        add({ id: "new-1", name: "First" }),
        add({
          id: "new-2",
          name: "Second",
          dependencies: [{ predecessorId: "new-1", type: "FS", lagDays: 0 }],
        }),
        {
          op: "SET_DEPENDENCY",
          successorId: tasks[1].id,
          predecessorId: "new-2",
          type: "SS",
          lagDays: 0,
        },
      ],
      opts({ idFor: (k) => `real-${k}` })
    );
    expect(r.plan.activities.find((a) => a.name === "Second")!.dependencies[0].predecessorId).toBe(
      "real-new-1"
    );
    expect(
      r.plan.activities
        .find((a) => a.id === tasks[1].id)!
        .dependencies.some((d) => d.predecessorId === "real-new-2")
    ).toBe(true);
    expect(r.plan.activities.some((a) => a.id.startsWith("new-"))).toBe(false);
  });

  it("a milestone or gate has no duration; a gate is a milestone", () => {
    const g = applyChangeOps(
      plan,
      [add({ isGate: true, duration: 9, name: "Pilot gate" })],
      opts()
    );
    const made = g.plan.activities.find((a) => a.name === "Pilot gate")!;
    expect(made).toMatchObject({ isGate: true, isMilestone: true, durationM: 0 });
  });

  it("removes an activity and everything under it, and reports the links that vanish", () => {
    const withSuccessor = tasks.find((t) =>
      plan.activities.some((x) => x.dependencies.some((d) => d.predecessorId === t.id))
    )!;
    const r = applyChangeOps(
      plan,
      [{ op: "REMOVE_ACTIVITY", activityId: withSuccessor.id }],
      opts()
    );
    expect(r.plan.activities.some((a) => a.id === withSuccessor.id)).toBe(false);
    expect(r.removed.map((x) => x.id)).toContain(withSuccessor.id);
    expect(r.droppedLinks.length).toBeGreaterThan(0);
    for (const a of r.plan.activities)
      expect(a.dependencies.some((d) => d.predecessorId === withSuccessor.id)).toBe(false);
  });

  it("changes and removes a link", () => {
    const succ = tasks.find((t) => t.dependencies.length > 0)!;
    const pred = succ.dependencies[0].predecessorId;
    const changed = applyChangeOps(
      plan,
      [{ op: "SET_DEPENDENCY", successorId: succ.id, predecessorId: pred, type: "SS", lagDays: 2 }],
      opts()
    );
    expect(
      changed.plan.activities
        .find((a) => a.id === succ.id)!
        .dependencies.find((d) => d.predecessorId === pred)
    ).toMatchObject({ type: "SS", lagDays: 2 });
    expect(changed.summary[0]).toMatch(/^Change link/);
    const gone = applyChangeOps(
      plan,
      [{ op: "REMOVE_DEPENDENCY", successorId: succ.id, predecessorId: pred }],
      opts()
    );
    expect(
      gone.plan.activities
        .find((a) => a.id === succ.id)!
        .dependencies.some((d) => d.predecessorId === pred)
    ).toBe(false);
  });

  const refused: [
    string,
    () => ChangeOp[],
    RegExp,
    Partial<Parameters<typeof applyChangeOps>[2]>?,
  ][] = [
    [
      "a standard PMBOK item cannot be removed",
      () => [{ op: "REMOVE_ACTIVITY", activityId: plan.activities.find((a) => a.standardKey)!.id }],
      /PMBOK/,
    ],
    [
      "a new activity cannot be removed in the same request",
      () => [add(), { op: "REMOVE_ACTIVITY", activityId: "new-x" }],
      /already in the plan/,
    ],
    [
      "an unknown activity cannot be removed",
      () => [{ op: "REMOVE_ACTIVITY", activityId: "nope" }],
      /does not exist/,
    ],
    ["an unknown workstream", () => [add({ workstreamId: "nope" })], /workstream/],
    ["an unknown parent", () => [add({ parentId: "nope" })], /does not exist/],
    [
      "a key not added earlier",
      () => [add({ dependencies: [{ predecessorId: "new-later", type: "FS", lagDays: 0 }] })],
      /not an activity added earlier/,
    ],
    [
      "a self link",
      () => [
        {
          op: "SET_DEPENDENCY",
          successorId: tasks[0].id,
          predecessorId: tasks[0].id,
          type: "FS",
          lagDays: 0,
        },
      ],
      /itself/,
    ],
    [
      "a link that does not exist cannot be removed",
      () => [
        {
          op: "REMOVE_DEPENDENCY",
          successorId: tasks[0].id,
          predecessorId: tasks[1].id === tasks[0].id ? tasks[2].id : "zzz",
        },
      ],
      /does not exist|no such link/,
    ],
    [
      "an approver outside the project",
      () => [add({ isGate: true, approverStakeholderId: "other-project-stakeholder" })],
      /not a stakeholder/,
    ],
    [
      "a task of zero length",
      () => [add({ duration: 0 })],
      /duration above zero|plan would have errors/,
    ],
  ];
  it.each(refused)("refuses: %s", (_label, ops, message, extra) => {
    expect(() => applyChangeOps(plan, ops(), opts(extra))).toThrow(message);
  });

  it("names the operation that failed", () => {
    expect(() =>
      applyChangeOps(plan, [add(), { op: "REMOVE_ACTIVITY", activityId: "nope" }], opts())
    ).toThrow(/Change 2:/);
  });

  it("refuses a link that would close a cycle, naming it", () => {
    const [a, b] = tasks;
    expect(() =>
      applyChangeOps(
        plan,
        [
          { op: "SET_DEPENDENCY", successorId: b.id, predecessorId: a.id, type: "FS", lagDays: 0 },
          { op: "SET_DEPENDENCY", successorId: a.id, predecessorId: b.id, type: "FS", lagDays: 0 },
        ],
        opts()
      )
    ).toThrow(/ircular/);
  });

  it("work that has started cannot be removed, and nothing can be added under it", () => {
    const started = tasks[2];
    const o = opts({ startedIds: new Set([started.id]) });
    expect(() =>
      applyChangeOps(plan, [{ op: "REMOVE_ACTIVITY", activityId: started.id }], o)
    ).toThrow(/progress recorded/);
    expect(() => applyChangeOps(plan, [add({ parentId: started.id })], o)).toThrow(
      /progress recorded/
    );
    // A group is refused when any activity under it has started.
    const group = plan.activities.find(
      (a) =>
        plan.activities.some((c) => c.parentId === a.id) &&
        !a.standardKey &&
        plan.activities.filter((c) => c.parentId === a.id).some((c) => c.id === started.id)
    );
    if (group)
      expect(() =>
        applyChangeOps(plan, [{ op: "REMOVE_ACTIVITY", activityId: group.id }], o)
      ).toThrow(/progress recorded/);
  });

  it("nothing can be added under a milestone or a gate", () => {
    const gate = plan.activities.find((a) => a.isGate)!;
    expect(() => applyChangeOps(plan, [add({ parentId: gate.id })], opts())).toThrow(
      /milestone or gate/
    );
  });

  it("a plan that would lose a required item is refused", () => {
    const withoutKey = {
      ...plan,
      activities: plan.activities.filter((a) => a.standardKey !== STANDARD_KEYS[0]),
    };
    expect(() => applyChangeOps(withoutKey, [add()], opts())).toThrow(/plan would have errors/);
  });
});

describe("impact", () => {
  const cal = createCalendar({ weekendDays: [5, 6], holidays: [] });
  const toSched = (p: Plan): SchedActivity[] =>
    p.activities.map((a) => ({
      id: a.id,
      parentId: a.parentId,
      name: a.name,
      wbsCode: a.wbsCode,
      workstreamId: a.workstreamId,
      durationO: a.durationO,
      durationM: a.durationM,
      durationP: a.durationP,
      isMilestone: a.isMilestone,
      isGate: a.isGate,
      protected: !!a.standardKey,
      dependencies: a.dependencies.map((d) => ({ ...d })),
    }));
  const run = (p: Plan) =>
    schedulePlan(toSched(p), { calendar: cal, startDay: "2027-03-07", basis: "MOST_LIKELY" });

  it("compares two schedules into plain numbers and survives the stored schema", () => {
    const pred = tasks[0];
    const after = applyChangeOps(
      plan,
      [add({ duration: 40, dependencies: [{ predecessorId: pred.id, type: "FS", lagDays: 0 }] })],
      opts()
    ).plan;
    const s1 = run(plan);
    const s2 = run(after);
    const impact = buildImpact({
      calendar: cal,
      summary: ["x"],
      droppedLinks: [],
      repairs: [],
      beforeActivities: plan.activities,
      afterActivities: after.activities,
      before: { schedule: s1, projectedFinish: s1.finishDay, fits: true },
      after: { schedule: s2, projectedFinish: s2.finishDay, fits: true, shortfallDays: 0 },
      baselineFinish: s1.finishDay,
      requestedFinish: null,
      changes: [],
      conflicts: [],
      blockers: [],
      missedFinish: null,
      addedCount: 1,
      removedCount: 0,
      governance: {
        stakeholdersAdded: 0,
        stakeholdersEdited: 0,
        stakeholdersRemoved: 0,
        raciChanges: 0,
        commRowsUnlinked: 0,
        sponsorChanged: false,
      },
    });
    expect(impact.activities).toEqual({
      before: plan.activities.length,
      after: plan.activities.length + 1,
      added: 1,
      removed: 0,
    });
    expect(impact.finish.shiftWorkingDays).toBeGreaterThanOrEqual(0);
    expect(changeImpactSchema.parse(JSON.parse(JSON.stringify(impact)))).toEqual(impact);
    expect(impactFingerprint(impact)).toBe(impactFingerprint(JSON.parse(JSON.stringify(impact))));
  });

  it("the fingerprint ignores the id of an added activity but not its name or dates", () => {
    const base = {
      summary: [],
      droppedLinks: [],
      repairs: [],
      finish: {
        before: "2027-03-07",
        after: "2027-03-08",
        shiftWorkingDays: 1,
        baseline: "2027-03-07",
        requested: null,
        fitsBefore: true,
        fitsAfter: true,
        shortfallDaysAfter: 0,
      },
      event: null,
      criticalPath: { before: 1, after: 1, joined: [], left: [] },
      activities: { before: 1, after: 2, added: 1, removed: 0 },
      governance: {
        stakeholdersAdded: 0,
        stakeholdersEdited: 0,
        stakeholdersRemoved: 0,
        raciChanges: 0,
        commRowsUnlinked: 0,
        sponsorChanged: false,
      },
      conflicts: [],
      blockers: [],
      missedFinish: null,
    };
    const change = (id: string, name: string, finish = "2027-03-09") => ({
      id,
      name,
      wbsCode: "1.9",
      kinds: ["added"],
      before: null,
      after: { start: "2027-03-08", finish },
      startShiftDays: null,
      finishShiftDays: null,
    });
    const a = impactFingerprint({ ...base, changes: [change("new-a", "Rehearsal")] });
    const b = impactFingerprint({ ...base, changes: [change("c123realid", "Rehearsal")] });
    expect(a).toBe(b);
    expect(impactFingerprint({ ...base, changes: [change("new-a", "Other name")] })).not.toBe(a);
    expect(
      impactFingerprint({ ...base, changes: [change("new-a", "Rehearsal", "2027-03-10")] })
    ).not.toBe(a);
  });
});
