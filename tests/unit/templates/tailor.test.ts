import { describe, expect, it } from "vitest";
import { templatePlan } from "@/lib/plan/templates";
import { builtInContent } from "@/lib/templates/copy";
import { applyTailoring, isSystemOwned, tailorBrief } from "@/lib/templates/tailor";
import { parseTemplateContent, type TemplateContent } from "@/lib/templates/schema";
import { tailorTemplateSchema, type TailorTemplateOutput } from "@/lib/ai/schema/templates";

// A model proposes changes to a template; these rules are what it cannot argue with.
const base = (): TemplateContent => {
  const c = builtInContent(templatePlan("EVENT_CONFERENCE"));
  // Roles and a RACI, so removal and ownership can be checked.
  c.stakeholders = [
    {
      key: "s1",
      role: "Logistics Lead",
      isExternal: false,
      power: 3,
      interest: 4,
      attitude: "NEUTRAL",
      concerns: "",
      engagementStrategy: "",
    },
  ];
  return parseTemplateContent(c);
};
const none = (): TailorTemplateOutput => ({
  rename: [],
  durations: [],
  remove: [],
  add: [],
  notes: "",
});
const find = (c: TemplateContent, name: string) => c.activities.find((a) => a.name === name)!;

describe("what a model may change", () => {
  it("renames ordinary work, not standard items, gates or event work", () => {
    const c = base();
    const speakers = find(c, "Identify and invite speakers");
    const charter = find(c, "Project Charter");
    const gate = find(c, "Go-Live Approval");
    const day = find(c, "Execute Day 1");
    const r = applyTailoring(c, {
      ...none(),
      rename: [
        { key: speakers.key, name: "  Identify and   invite keynote speakers " },
        { key: charter.key, name: "Renamed charter" },
        { key: gate.key, name: "Renamed gate" },
        { key: day.key, name: "Renamed day" },
        { key: "zz", name: "Ghost" },
      ],
    });
    expect(find(r.content, "Identify and invite keynote speakers")).toBeTruthy();
    expect(find(r.content, "Project Charter")).toBeTruthy();
    expect(find(r.content, "Go-Live Approval")).toBeTruthy();
    expect(find(r.content, "Execute Day 1")).toBeTruthy();
    expect(r.counts.renamed).toBe(1);
    expect(r.counts.ignored).toBe(4);
    expect(r.notes.join(" ")).toContain("keeps its name");
  });

  it("changes durations (put in order), not those of gates, milestones or event days", () => {
    const c = base();
    const speakers = find(c, "Identify and invite speakers");
    const gate = find(c, "Go-Live Approval");
    const day = find(c, "Execute Day 2");
    const r = applyTailoring(c, {
      ...none(),
      durations: [
        { key: speakers.key, durationO: 20, durationM: 5, durationP: 10 }, // out of order
        { key: gate.key, durationO: 5, durationM: 5, durationP: 5 },
        { key: day.key, durationO: 5, durationM: 5, durationP: 5 },
      ],
    });
    const s = find(r.content, "Identify and invite speakers");
    expect([s.durationO, s.durationM, s.durationP]).toEqual([5, 10, 20]);
    expect(find(r.content, "Go-Live Approval").durationM).toBe(0);
    expect(find(r.content, "Execute Day 2").durationM).toBe(1);
    expect(r.counts.retimed).toBe(1);
  });

  it("removes ordinary work and reconnects what waited for it", () => {
    const c = base();
    const speakers = find(c, "Identify and invite speakers");
    const content = find(c, "Collect speaker content and AV requirements");
    expect(content.dependencies.map((d) => d.predecessorKey)).toContain(speakers.key);
    const before = speakers.dependencies.map((d) => d.predecessorKey);
    const r = applyTailoring(c, { ...none(), remove: [speakers.key] });
    expect(r.content.activities.some((a) => a.key === speakers.key)).toBe(false);
    const after = find(r.content, "Collect speaker content and AV requirements");
    expect(after.dependencies.map((d) => d.predecessorKey)).not.toContain(speakers.key);
    for (const p of before) expect(after.dependencies.map((d) => d.predecessorKey)).toContain(p);
    expect(r.counts.removed).toBe(1);
    // The result is still a valid template (every reference resolves).
    expect(() => parseTemplateContent(r.content)).not.toThrow();
  });

  it("never removes standard items, gates, milestones, event days or the set-up and tear-down", () => {
    const c = base();
    const protectedNames = [
      "Project Charter",
      "Risk Register",
      "Plan Approval",
      "Registration closes",
      "Execute Day 1",
      "Venue set-up and technical rehearsal",
      "Final readiness review",
      "Venue tear-down and equipment return",
    ];
    const keys = protectedNames.map((n) => find(c, n).key);
    const r = applyTailoring(c, { ...none(), remove: keys });
    expect(r.content.activities.length).toBe(c.activities.length);
    expect(r.counts.removed).toBe(0);
    expect(r.counts.ignored).toBe(keys.length);
    for (const n of protectedNames)
      expect(isSystemOwned(find(c, n)) || find(c, n).isMilestone).toBe(true);
  });

  it("removing work also drops it from the RACI and the risks", () => {
    const c = base();
    const speakers = find(c, "Identify and invite speakers");
    c.raci = [{ activityKey: speakers.key, stakeholderKey: "s1", role: "RESPONSIBLE" }];
    c.risks = [
      {
        title: "Speakers cancel",
        description: "d",
        category: "RESOURCE",
        cause: "",
        likelihood: 3,
        impact: 3,
        strategy: "MITIGATE",
        mitigationActions: "",
        ownerRole: "Logistics Lead",
        trigger: "",
        workstreamKey: null,
        activityKeys: [speakers.key],
      },
    ];
    const r = applyTailoring(c, { ...none(), remove: [speakers.key] });
    expect(r.content.raci).toEqual([]);
    expect(r.content.risks[0].activityKeys).toEqual([]);
  });

  it("adds work that follows the work it names, with a role from the template, and refuses a key that exists", () => {
    const c = base();
    const venue = find(c, "Negotiate and sign venue contract");
    const ws = c.workstreams[2].key;
    const r = applyTailoring(c, {
      ...none(),
      add: [
        {
          key: "n1",
          workstream: ws,
          name: "Arrange accessibility audit",
          description: "Check step-free access",
          deliverable: "Audit report",
          durationO: 4,
          durationM: 2,
          durationP: 3,
          ownerRole: "logistics lead",
          after: [venue.key, "ghost", venue.key],
        },
        {
          key: venue.key,
          workstream: ws,
          name: "Clash",
          description: "",
          deliverable: "",
          durationO: 1,
          durationM: 1,
          durationP: 1,
          ownerRole: "",
          after: [],
        },
        {
          key: "n2",
          workstream: "nope",
          name: "Lost",
          description: "",
          deliverable: "",
          durationO: 1,
          durationM: 1,
          durationP: 1,
          ownerRole: "",
          after: [],
        },
        {
          key: "n3",
          workstream: ws,
          name: "Mail ann@example.com",
          description: "",
          deliverable: "",
          durationO: 1,
          durationM: 1,
          durationP: 1,
          ownerRole: "",
          after: [],
        },
      ],
    });
    const a = find(r.content, "Arrange accessibility audit");
    expect([a.durationO, a.durationM, a.durationP]).toEqual([2, 3, 4]);
    expect(a.ownerRole).toBe("Logistics Lead"); // the template's own spelling of the role
    expect(a.dependencies).toEqual([{ predecessorKey: venue.key, type: "FS", lagDays: 0 }]);
    expect(a.standardKey).toBeNull();
    expect(a.isGate).toBe(false);
    expect(a.eventDay).toBeNull();
    expect(r.counts.added).toBe(1);
    expect(r.counts.ignored).toBe(3);
  });

  it("a role the template does not have becomes the Project Manager, never a made-up person", () => {
    const c = base();
    const r = applyTailoring(c, {
      ...none(),
      add: [
        {
          key: "n1",
          workstream: c.workstreams[1].key,
          name: "Brief the ambassadors",
          description: "",
          deliverable: "",
          durationO: 1,
          durationM: 1,
          durationP: 1,
          ownerRole: "Fatima Alharbi",
          after: [],
        },
      ],
    });
    expect(find(r.content, "Brief the ambassadors").ownerRole).toBe("Project Manager");
  });

  it("no change is a valid answer, and the original is never modified", () => {
    const c = base();
    const copy = structuredClone(c);
    const r = applyTailoring(c, none());
    expect(r.content).toEqual(copy);
    expect(c).toEqual(copy);
    expect(r.notes).toEqual(["No changes were needed."]);
  });

  it("the model's own note comes first", () => {
    const r = applyTailoring(base(), { ...none(), notes: "Scaled the venue work down." });
    expect(r.notes[0]).toBe("Scaled the venue work down.");
  });
});

describe("a model cannot set a date", () => {
  it("the answer has no field for a date, a person or a link type", () => {
    const shape = Object.keys(tailorTemplateSchema.shape);
    expect(shape.sort()).toEqual(["add", "durations", "notes", "remove", "rename"]);
    const json = JSON.stringify(
      (tailorTemplateSchema.shape.add.element as unknown as { shape: object }).shape,
      (_k, v) => (typeof v === "function" ? undefined : v)
    );
    expect(json).not.toMatch(/date|start|finish|assignee|email/i);
  });
  it("a date in an answer is dropped, and none gets into the template", () => {
    const parsed = tailorTemplateSchema.parse({
      ...none(),
      add: [
        {
          key: "n1",
          workstream: "w2",
          name: "Rehearse the keynote",
          description: "",
          deliverable: "",
          durationO: 1,
          durationM: 1,
          durationP: 1,
          ownerRole: "Project Manager",
          after: [],
          plannedStart: "2027-02-01",
          startNoEarlierThan: "2027-02-01",
          assignee: "Sam",
        },
      ],
    });
    const r = applyTailoring(base(), parsed);
    expect(JSON.stringify(r.content)).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(JSON.stringify(r.content)).not.toContain("Sam");
    expect(find(r.content, "Rehearse the keynote")).toBeTruthy();
  });
  it("the model is shown no id, no person and no date", () => {
    const brief = JSON.stringify(tailorBrief(base()));
    expect(brief).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(brief).toContain('"standard":true');
    expect(brief).toContain('"eventDay":1');
    expect(brief).not.toMatch(/new-|cl[a-z0-9]{20}/);
  });
});
