import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { applyChangeOps, parseChangeOps } from "@/lib/change/ops";
import { applyGovernanceOps, type GovernanceState } from "@/lib/change/governance";
import { changeLine, isKnownChangeLine } from "@/lib/exports/change-lines";
import { labeller } from "@/lib/exports/lang";
import { templatePlan } from "@/lib/plan/templates";
import { defaultRaciFor } from "@/lib/raci/model";
import { quadrantFor, type StakeholderRowInput } from "@/lib/stakeholders/model";
import type { Plan } from "@/lib/plan/types";
import { countsAsDigits, leftoverEnglish } from "../../helpers/export-text";

/**
 * The lines that describe a change request are written in English when the request is raised and stored with it. An Arabic
 * export reads them back and writes the same sentence in Arabic. Here every kind of line is made by the REAL functions (not
 * typed by hand) and must be understood, keep every figure, code and name, and leave no English word of the application's.
 */
const ar = labeller("ar");
const en = labeller("en");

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
const ws = plan.workstreams[0].id;
const ops = (list: unknown[]) => parseChangeOps(list);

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
const gates = leaves.filter((a) => a.isGate);

function state(): GovernanceState {
  const stakeholders = [PM, SPONSOR, VENUE];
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

/** One real summary line of every kind the two functions write. */
function realLines(): string[] {
  const a = leaves.filter((x) => !x.isGate && !x.isMilestone && !x.standardKey);
  const [x] = a;
  const fromActivities = applyChangeOps(
    plan,
    ops([
      {
        op: "ADD_ACTIVITY",
        id: "new-a",
        workstreamId: ws,
        parentId: null,
        name: "Plan the VIP reception",
        duration: 3,
        dependencies: [{ predecessorId: x.id, type: "FS", lagDays: 0 }],
      },
      {
        op: "ADD_ACTIVITY",
        id: "new-b",
        workstreamId: ws,
        parentId: null,
        name: "Book a photo booth",
        duration: 1,
      },
      {
        op: "ADD_ACTIVITY",
        id: "new-m",
        workstreamId: ws,
        parentId: null,
        name: "Doors open",
        duration: 0,
        isMilestone: true,
      },
      {
        op: "ADD_ACTIVITY",
        id: "new-g",
        workstreamId: ws,
        parentId: null,
        name: "Venue sign-off",
        duration: 0,
        isGate: true,
      },
      { op: "SET_DEPENDENCY", successorId: "new-b", predecessorId: x.id, type: "SS", lagDays: 2 },
      { op: "SET_DEPENDENCY", successorId: "new-b", predecessorId: x.id, type: "FS", lagDays: -1 },
      { op: "REMOVE_DEPENDENCY", successorId: "new-b", predecessorId: x.id },
      { op: "REMOVE_ACTIVITY", activityId: a[3].id },
    ]),
    { startedIds: new Set(), stakeholderIds: new Set([PM.id, SPONSOR.id, VENUE.id]) }
  ).summary;
  // a group that already exists (two activities under another one), removed with what is under it
  const same = plan.workstreams
    .map((w) => a.filter((t) => t.workstreamId === w.id))
    .sort((m, n) => n.length - m.length)[0];
  const grouped: Plan = {
    ...plan,
    activities: plan.activities.map((t) =>
      t.id === same[1].id || t.id === same[2].id ? { ...t, parentId: same[0].id } : t
    ),
  };
  const removedGroup = applyChangeOps(
    grouped,
    ops([{ op: "REMOVE_ACTIVITY", activityId: same[0].id }]),
    { startedIds: new Set(), stakeholderIds: new Set([PM.id, SPONSOR.id, VENUE.id]) }
  ).summary;
  const gate = gates[0];
  const fromGovernance = applyGovernanceOps(
    ops([
      { op: "ADD_STAKEHOLDER", id: "new-s1", name: "Caterer", power: 3, interest: 3 },
      {
        op: "ADD_STAKEHOLDER",
        id: "new-s2",
        name: "Event Host",
        power: 3,
        interest: 3,
        linkedUserId: "u-host",
      },
      {
        op: "UPDATE_STAKEHOLDER",
        stakeholderId: VENUE.id,
        changes: { power: 4, concerns: "Noise", contactEmail: "v@example.com" },
      },
      { op: "SET_RACI", activityId: x.id, stakeholderId: VENUE.id, role: "CONSULTED" },
      { op: "SET_RACI", activityId: x.id, stakeholderId: VENUE.id, role: null },
      { op: "SET_GATE_APPROVER", activityId: gate.id, stakeholderId: "new-s1" },
      { op: "REMOVE_STAKEHOLDER", stakeholderId: VENUE.id },
      // the sponsor's user changes: the sentence about who can approve requests
      { op: "UPDATE_STAKEHOLDER", stakeholderId: SPONSOR.id, changes: { linkedUserId: null } },
    ]),
    state(),
    { addedActivities: [] }
  ).summary;
  // Written in change-control.ts (they need the project): the shape is pinned by the test below.
  const fromServer = [
    "Move the event from 2027-06-03 - 2027-06-05 to 2027-06-10 - 2027-06-12",
    "Execution activities: add Execute Day 4, Execute Day 5; remove Execute Day 3",
    "Execution activities: add Execute Day 4",
    "Execution activities: remove Execute Day 3",
  ];
  return [...fromActivities, ...removedGroup, ...fromGovernance, ...fromServer];
}

const names = [
  ...plan.activities.map((p) => p.name),
  "Plan the VIP reception",
  "Book a photo booth",
  "Doors open",
  "Side events",
  "Gala dinner",
  "Venue sign-off",
  "Caterer",
  "Event Host",
  "Project Manager",
  "Project Sponsor",
  "Venue Manager",
  "Execute Day 3",
  "Execute Day 4",
  "Execute Day 5",
];

describe("the lines that describe a change request", () => {
  const lines = realLines();

  it("covers every kind of line the code writes", () => {
    expect(lines.length).toBeGreaterThanOrEqual(18);
    for (const must of [
      /^Add activity "/,
      /^Add milestone "/,
      /^Add gate "/,
      /^Remove "/,
      /^Add link: /,
      /^Change link: /,
      /^Remove link: /,
      /^Add stakeholder "/,
      / \(linked to a user\)$/,
      /^Edit stakeholder "/,
      /^Remove stakeholder "/,
      /^RACI: .* is /,
      /^RACI: .* no longer has a role/,
      /^Gate .* is now approved by /,
      /^This changes who counts as the project sponsor/,
      /^Move the event from /,
      /^Execution activities: /,
      / under it$/,
      /, \d+ links?$/,
    ])
      expect(
        lines.some((l) => must.test(l)),
        String(must)
      ).toBe(true);
  });

  it("the two lines written in change-control.ts still have the shape this file pins", () => {
    const src = readFileSync("src/server/change-control.ts", "utf8");
    expect(src).toContain(
      "Move the event from ${toDay(project.eventStartDate!)} - ${toDay(project.eventFinishDate!)} to ${eventOp.eventStartDate} - ${eventOp.eventFinishDate}"
    );
    expect(src).toContain(
      '`Execution activities: ${synced.added.length ? `add ${synced.added.join(", ")}` : ""}'
    );
  });

  it.each(lines.map((l) => [l]))("%s", (line) => {
    expect(isKnownChangeLine(line)).toBe(true);
    // English is returned as it is
    expect(changeLine(line, en)).toBe(line);
    const out = changeLine(line, ar);
    expect(out).not.toBe(line);
    expect(out).toMatch(/[ء-ي]/);
    // every figure, code, link type and name is still there, in the same order of appearance of the figures
    // (Arabic writes one and two as words: "رابط واحد", "يوما عمل"; they are read back as 1 and 2)
    const figures = (t: string) => (countsAsDigits(t).match(/[+-]?\d+(?:\.\d+)*/g) ?? []).join(" ");
    expect(figures(out)).toBe(figures(line));
    for (const quoted of line.match(/"[^"]*"/g) ?? []) expect(out).toContain(quoted);
    for (const type of line.match(/\((FS|SS|FF|SF)\b/g) ?? []) expect(out).toContain(type);
    // no English of the application's own is left
    expect(leftoverEnglish(out, [...names, "FS", "SS", "FF", "SF"])).toEqual([]);
  });

  it("a line of a kind it does not know comes back as it is, never guessed", () => {
    expect(isKnownChangeLine("Something new")).toBe(false);
    expect(changeLine("Something new", ar)).toBe("Something new");
  });
});
