import { describe, expect, it } from "vitest";
import { templatePlan } from "@/lib/plan/templates";
import { PROJECT_TYPES } from "@/lib/plan/project-types";
import { hasErrors, validatePlan } from "@/lib/plan/ops";
import { STANDARD_KEYS } from "@/lib/plan/standard";
import {
  builtInContent,
  buildTemplateContent,
  instantiateTemplate,
  roleNameOf,
  scrubText,
  type TemplateSource,
} from "@/lib/templates/copy";
import {
  parseTemplateContent,
  parseTemplateFile,
  TEMPLATE_FORMAT,
  TEMPLATE_SCHEMA_VERSION,
  TemplateFormatError,
} from "@/lib/templates/schema";

// What a project gives a template, and what it never does.
const EMAIL = "ahmed.alharbi@acme-corp.example";
const PERSON = "Ahmed Alharbi";

function source(): TemplateSource {
  const plan = templatePlan("EVENT_CONFERENCE");
  // Things a real project has and a template must not carry.
  plan.activities[0] = {
    ...plan.activities[0],
    startNoEarlierThan: "2026-11-23",
    description: `Ask ${EMAIL} for the floor plan`,
  };
  const gate = plan.activities.find((a) => a.isGate)!;
  const leaf = plan.activities.find((a) => !a.isGate && a.eventDay)!;
  // A name written into free text: of the logistics person (a stakeholder) and of someone else the project knows.
  plan.activities[2] = { ...plan.activities[2], description: "Layla Hassan signs off" };
  return {
    plan,
    peopleNames: ["Layla Hassan"],
    gateApprovers: { [gate.id]: "st-sponsor" },
    stakeholders: [
      {
        id: "st-sponsor",
        name: "Project Sponsor",
        roleTitle: "Sponsor",
        isExternal: false,
        power: 5,
        interest: 4,
        attitude: "SUPPORTER",
        concerns: "Budget and image",
        engagementStrategy: `Monthly with ${EMAIL}`,
        linkedUserId: null,
        contactEmail: null,
      },
      {
        id: "st-person",
        name: PERSON,
        roleTitle: "Logistics Lead",
        isExternal: false,
        power: 3,
        interest: 5,
        attitude: "NEUTRAL",
        concerns: null,
        engagementStrategy: null,
        linkedUserId: "user-123",
        contactEmail: EMAIL,
      },
      {
        id: "st-pm",
        name: "Project Manager",
        roleTitle: "Project Manager",
        isExternal: false,
        power: 4,
        interest: 5,
        attitude: "SUPPORTER",
        concerns: null,
        engagementStrategy: null,
        linkedUserId: "user-owner",
        contactEmail: "pm@demo.test",
      },
    ],
    raci: [
      { activityId: leaf.id, stakeholderId: "st-pm", role: "ACCOUNTABLE_RESPONSIBLE" },
      { activityId: leaf.id, stakeholderId: "st-person", role: "RESPONSIBLE" },
      { activityId: leaf.id, stakeholderId: "st-sponsor", role: "INFORMED" },
    ],
    risks: [
      {
        title: "Venue double-booked",
        description: "The venue cancels; Layla Hassan is the contact",
        category: "EXTERNAL",
        cause: null,
        likelihood: 2,
        impact: 5,
        strategy: "MITIGATE",
        mitigationActions: `Escalate to ${PERSON}`,
        ownerRole: PERSON, // the person's own name used as an owner role
        trigger: `${PERSON.split(" ")[1]} reports a conflict`,
        workstreamId: plan.workstreams[0].id,
        activityIds: [leaf.id],
      },
    ],
    comms: [
      {
        stakeholderId: "st-person",
        audienceLabel: PERSON,
        informationNeeded: "Run of show",
        format: "Meeting",
        frequency: "Weekly",
        channel: "Teams",
        ownerRole: "Project Manager",
        isRecurringMeeting: true,
      },
    ],
  };
}

describe("what a template copies", () => {
  const content = buildTemplateContent(source());
  const json = JSON.stringify(content);

  it("copies the WBS with durations, dependencies (type and lag), standard items and gates", () => {
    const src = source();
    expect(content.activities).toHaveLength(src.plan.activities.length);
    expect(content.workstreams).toHaveLength(src.plan.workstreams.length);
    const gates = content.activities.filter((a) => a.isGate);
    expect(gates.length).toBeGreaterThanOrEqual(4);
    expect(content.activities.filter((a) => a.standardKey).length).toBeGreaterThan(10);
    const withDeps = content.activities.filter((a) => a.dependencies.length > 0);
    expect(withDeps.length).toBeGreaterThan(10);
    const n = src.plan.activities.reduce((s, a) => s + a.dependencies.length, 0);
    expect(content.activities.reduce((s, a) => s + a.dependencies.length, 0)).toBe(n);
    const a = src.plan.activities[3];
    const c = content.activities[3];
    expect([c.name, c.durationO, c.durationM, c.durationP]).toEqual([
      a.name,
      a.durationO,
      a.durationM,
      a.durationP,
    ]);
  });

  it("copies the event-relative placement by number and flag, never by date", () => {
    const days = content.activities.filter((a) => a.eventDay).map((a) => a.eventDay);
    expect(days).toEqual([1, 2]);
    const teardown = content.activities.find((a) => a.name.startsWith("Venue tear-down"))!;
    expect(teardown.heldToLastEventDay).toBe(true);
    expect(content.activities.some((a) => a.finishBeforeEvent)).toBe(true);
  });

  it("copies the RACI by role (A/R included), the risk and the comm-plan pattern", () => {
    expect(content.raci.map((c) => c.role).sort()).toEqual([
      "ACCOUNTABLE_RESPONSIBLE",
      "INFORMED",
      "RESPONSIBLE",
    ]);
    expect(content.risks).toHaveLength(1);
    expect(content.risks[0].activityKeys).toHaveLength(1);
    expect(content.risks[0].workstreamKey).toBe("w1");
    expect(content.comms).toHaveLength(1);
    expect(content.comms[0].isRecurringMeeting).toBe(true);
  });

  it("stores the gate approver as a ROLE name", () => {
    const gate = content.activities.find((a) => a.isGate)!;
    expect(gate.approverRole).toBe("Project Sponsor");
    expect(content.activities.filter((a) => !a.isGate).every((a) => a.approverRole === null)).toBe(
      true
    );
  });

  it("copies no name, e-mail, linked user, date or id", () => {
    expect(json).not.toContain(PERSON);
    expect(json).not.toContain("Alharbi");
    expect(json).not.toContain(EMAIL);
    expect(json).not.toContain("acme-corp");
    expect(json).not.toContain("pm@demo.test");
    expect(json).not.toContain("user-123");
    expect(json).not.toContain("user-owner");
    expect(json).not.toContain("st-person");
    expect(json).not.toMatch(/\d{4}-\d{2}-\d{2}/); // no date, not even "start no earlier than"
    for (const id of source()
      .plan.activities.slice(0, 20)
      .map((a) => a.id))
      expect(json).not.toContain(id);
    expect(json).not.toContain("startNoEarlierThan");
  });

  it("describes a person by their role, never their name (owner roles, risk owners, audience)", () => {
    expect(content.stakeholders.map((s) => s.role).sort()).toEqual([
      "Logistics Lead",
      "Project Manager",
      "Project Sponsor",
    ]);
    expect(content.risks[0].ownerRole).toBe("Logistics Lead");
    expect(content.comms[0].audienceLabel).toBe("Logistics Lead");
    // A person's name written inside free text is replaced by their role (the whole name or a single word of it).
    expect(content.risks[0].mitigationActions).toBe("Escalate to Logistics Lead");
    expect(content.risks[0].trigger).toBe("Logistics Lead reports a conflict");
  });

  it("removes the names of the other people the project knows from free text", () => {
    expect(content.activities[1].description).toBe(
      "Identify stakeholders and assess their power, interest and expectations."
    );
    expect(content.activities[2].description).toBe("[name removed] signs off");
    expect(content.risks[0].description).toBe("The venue cancels; [name removed] is the contact");
  });

  it("does not damage ordinary words that are also part of a role", () => {
    const src = source();
    src.stakeholders = src.stakeholders.map((s) =>
      s.id === "st-person" ? { ...s, name: "Sales Manager Salma Khan", roleTitle: "Sales" } : s
    );
    src.plan.activities[1] = {
      ...src.plan.activities[1],
      description: "Sales Manager Salma Khan and Salma meet the Sales team and the Manager",
    };
    const d = buildTemplateContent(src).activities[1].description;
    expect(d).not.toContain("Salma");
    expect(d).not.toContain("Khan");
    expect(d).toContain("the Sales team");
    expect(d).toContain("the Manager");
  });

  it("removes an e-mail address from free text", () => {
    expect(scrubText(`Mail ${EMAIL} today`)).toBe("Mail today");
    const first = content.activities[0];
    expect(first.description).toBe("Ask for the floor plan");
    expect(content.stakeholders[0].engagementStrategy).toBe("Monthly with");
  });

  it("a stakeholder tied to a user or an e-mail is a person; the project manager keeps its role word", () => {
    const s = source().stakeholders;
    expect(roleNameOf(s[0])).toBe("Project Sponsor");
    expect(roleNameOf(s[1])).toBe("Logistics Lead");
    expect(roleNameOf(s[2])).toBe("Project Manager");
    expect(roleNameOf({ ...s[1], roleTitle: "" })).toBe("Stakeholder");
  });

  it("two people with the same role keep distinct roles", () => {
    const src = source();
    const twin = { ...src.stakeholders[1], id: "st-person2", name: "Sara Alqahtani" };
    const c = buildTemplateContent({ ...src, stakeholders: [...src.stakeholders, twin] });
    const roles = c.stakeholders.map((s) => s.role);
    expect(new Set(roles).size).toBe(roles.length);
    expect(JSON.stringify(c)).not.toContain("Sara");
  });

  it("is built by name: an unexpected field on the source never reaches the template", () => {
    const src = source() as unknown as {
      stakeholders: Record<string, unknown>[];
      plan: { activities: Record<string, unknown>[] };
    };
    src.stakeholders[0].password = "hunter2";
    src.plan.activities[0].assigneeId = "user-999";
    src.plan.activities[0].percentComplete = 40;
    src.plan.activities[0].actualStart = "2026-12-01";
    const out = JSON.stringify(buildTemplateContent(src as unknown as TemplateSource));
    for (const leak of ["hunter2", "user-999", "percentComplete", "actualStart", "2026-12-01"])
      expect(out).not.toContain(leak);
  });
});

describe("the template schema", () => {
  const good = () => structuredClone(buildTemplateContent(source()));

  it("accepts what the builder writes and carries a version", () => {
    expect(good().schemaVersion).toBe(TEMPLATE_SCHEMA_VERSION);
    expect(() => parseTemplateContent(good())).not.toThrow();
  });
  it("refuses a missing or unknown version with a clear message, before anything else", () => {
    const v2 = { ...good(), schemaVersion: 2 };
    expect(() => parseTemplateContent(v2)).toThrow(/Unsupported template version 2/);
    const none = { ...good() } as Record<string, unknown>;
    delete none.schemaVersion;
    expect(() => parseTemplateContent(none)).toThrow(/Unsupported template version \(none\)/);
    expect(() => parseTemplateContent(null)).toThrow(TemplateFormatError);
    expect(() => parseTemplateContent("x")).toThrow(TemplateFormatError);
  });
  it("is strict: an unknown field anywhere is refused", () => {
    const top = { ...good(), extra: 1 };
    expect(() => parseTemplateContent(top)).toThrow(/extra|Unrecognized/i);
    const c = good();
    (c.activities[0] as Record<string, unknown>).plannedStart = "2027-01-01";
    expect(() => parseTemplateContent(c)).toThrow(TemplateFormatError);
    const s = good();
    (s.stakeholders[0] as Record<string, unknown>).contactEmail = "a@b.example";
    expect(() => parseTemplateContent(s)).toThrow(TemplateFormatError);
    const l = good();
    (l.stakeholders[0] as Record<string, unknown>).linkedUserId = "u1";
    expect(() => parseTemplateContent(l)).toThrow(TemplateFormatError);
  });
  it("refuses an e-mail address in any free-text field", () => {
    const c = good();
    c.activities[2].description = "write to someone@example.com";
    expect(() => parseTemplateContent(c)).toThrow(/e-mail/);
    const r = good();
    r.risks[0].ownerRole = "sam@example.com";
    expect(() => parseTemplateContent(r)).toThrow(/e-mail/);
  });
  it("refuses references that do not resolve and duplicate keys", () => {
    const a = good();
    a.activities[1].dependencies.push({ predecessorKey: "nope", type: "FS", lagDays: 0 });
    expect(() => parseTemplateContent(a)).toThrow(/Unknown predecessor/);
    const b = good();
    b.activities[1].dependencies = [
      { predecessorKey: b.activities[1].key, type: "FS", lagDays: 0 },
    ];
    expect(() => parseTemplateContent(b)).toThrow(/Unknown predecessor/);
    const c = good();
    c.activities[1].key = c.activities[0].key;
    expect(() => parseTemplateContent(c)).toThrow(/Duplicate activity key/);
    const d = good();
    d.raci.push({ activityKey: "zz", stakeholderKey: d.stakeholders[0].key, role: "INFORMED" });
    expect(() => parseTemplateContent(d)).toThrow(/Unknown activity/);
    const e = good();
    e.activities[0].workstreamKey = "zz";
    expect(() => parseTemplateContent(e)).toThrow(/Unknown workstream/);
    const f = good();
    f.raci.push({ ...f.raci[0] });
    expect(() => parseTemplateContent(f)).toThrow(/One role per person/);
  });
  it("refuses inverted durations, out-of-range numbers and too many rows", () => {
    const a = good();
    a.activities[0].durationO = 5;
    a.activities[0].durationM = 2;
    expect(() => parseTemplateContent(a)).toThrow(/optimistic/);
    const b = good();
    b.activities[0].durationP = 99999;
    expect(() => parseTemplateContent(b)).toThrow(TemplateFormatError);
    const c = good();
    c.stakeholders[0].power = 9;
    expect(() => parseTemplateContent(c)).toThrow(TemplateFormatError);
    const d = good();
    d.activities = [];
    expect(() => parseTemplateContent(d)).toThrow(TemplateFormatError);
    const e = good();
    e.risks = Array.from({ length: 201 }, () => ({ ...e.risks[0] }));
    expect(() => parseTemplateContent(e)).toThrow(TemplateFormatError);
  });
  it("a template file needs the right format marker, a known project type and valid content", () => {
    const file = {
      format: TEMPLATE_FORMAT,
      name: "My template",
      description: "",
      projectType: "EVENT_CONFERENCE",
      content: good(),
    };
    expect(parseTemplateFile(file).name).toBe("My template");
    expect(() => parseTemplateFile({ ...file, format: "other" })).toThrow(/not a PMO Planner/);
    expect(() => parseTemplateFile({ ...file, projectType: "ROCKET" })).toThrow(
      TemplateFormatError
    );
    expect(() => parseTemplateFile({ ...file, owner: "x" })).toThrow(TemplateFormatError);
    expect(() =>
      parseTemplateFile({ ...file, content: { ...file.content, schemaVersion: 9 } })
    ).toThrow(/Unsupported template version 9/);
    expect(() => parseTemplateFile(undefined)).toThrow(TemplateFormatError);
  });
});

describe("applying a template", () => {
  const content = buildTemplateContent(source());

  it("makes fresh ids every time, none of them from the template or the source project", () => {
    const a = instantiateTemplate(content);
    const b = instantiateTemplate(content);
    const ids = (d: ReturnType<typeof instantiateTemplate>) => [
      ...d.plan.activities.map((x) => x.id),
      ...d.plan.workstreams.map((x) => x.id),
      ...d.stakeholders.map((x) => x.id),
    ];
    const all = [...ids(a), ...ids(b)];
    expect(new Set(all).size).toBe(all.length);
    for (const id of all) expect(id.startsWith("new-")).toBe(true);
    for (const k of content.activities.map((x) => x.key)) expect(all).not.toContain(k);
  });

  it("gives a valid plan with the same structure, event days by number and tear-down on the last day", () => {
    const d = instantiateTemplate(content);
    expect(hasErrors(validatePlan(d.plan, STANDARD_KEYS))).toBe(false);
    expect(d.plan.activities.length).toBeGreaterThanOrEqual(content.activities.length);
    expect(d.plan.activities.filter((a) => a.eventDay).map((a) => a.eventDay)).toEqual([1, 2]);
    expect(
      d.plan.activities.find((a) => a.name.startsWith("Venue tear-down"))?.heldToLastEventDay
    ).toBe(true);
    expect(d.plan.activities.some((a) => a.finishBeforeEvent)).toBe(true);
    expect(JSON.stringify(d)).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });

  it("re-links the gate approver by role name; with no matching role the approver stays empty", () => {
    const d = instantiateTemplate(content);
    const gate = d.plan.activities.find((a) => a.isGate && a.standardKey)!;
    const sponsor = d.stakeholders.find((s) => s.name === "Project Sponsor")!;
    expect(Object.values(d.gateApprovers)).toContain(sponsor.id);
    const without = {
      ...content,
      stakeholders: content.stakeholders.filter((s) => s.role !== "Project Sponsor"),
      raci: [],
      comms: [],
    };
    const e = instantiateTemplate(without);
    expect(Object.keys(e.gateApprovers)).toHaveLength(0);
    expect(gate.isGate).toBe(true);
  });

  it("maps the RACI, risks and comms to the fresh ids", () => {
    const d = instantiateTemplate(content);
    const act = new Set(d.plan.activities.map((a) => a.id));
    const st = new Set(d.stakeholders.map((s) => s.id));
    expect(d.raci).toHaveLength(3);
    for (const c of d.raci) {
      expect(act.has(c.activityId)).toBe(true);
      expect(st.has(c.stakeholderId)).toBe(true);
    }
    expect(d.raci.some((c) => c.role === "ACCOUNTABLE_RESPONSIBLE")).toBe(true);
    expect(d.risks[0].activityIds.every((id) => act.has(id))).toBe(true);
    expect(
      d.risks[0].workstreamId && d.plan.workstreams.some((w) => w.id === d.risks[0].workstreamId)
    ).toBeTruthy();
    expect(d.comms[0].stakeholderId && st.has(d.comms[0].stakeholderId)).toBeTruthy();
  });

  it("adds the PMBOK standard items a template (for example an imported one) lacks", () => {
    const thin = structuredClone(content);
    const drop = thin.activities.find((a) => a.standardKey === "RISK_REGISTER")!;
    thin.activities = thin.activities.filter((a) => a.key !== drop.key);
    for (const a of thin.activities)
      a.dependencies = a.dependencies.filter((d) => d.predecessorKey !== drop.key);
    thin.raci = thin.raci.filter((c) => c.activityKey !== drop.key);
    thin.risks.forEach((r) => (r.activityKeys = r.activityKeys.filter((k) => k !== drop.key)));
    const d = instantiateTemplate(thin);
    expect(d.plan.activities.some((a) => a.standardKey === "RISK_REGISTER")).toBe(true);
    expect(hasErrors(validatePlan(d.plan, STANDARD_KEYS))).toBe(false);
  });

  it("refuses content that is not a valid template", () => {
    expect(() => instantiateTemplate({ ...content, schemaVersion: 7 })).toThrow(
      TemplateFormatError
    );
    expect(() => instantiateTemplate({})).toThrow(TemplateFormatError);
  });
});

describe("the built-in templates", () => {
  for (const type of PROJECT_TYPES)
    it(`${type}: valid content, and it applies to a valid plan`, () => {
      const c = builtInContent(templatePlan(type));
      expect(c.stakeholders).toEqual([]);
      expect(JSON.stringify(c)).not.toMatch(/\d{4}-\d{2}-\d{2}/);
      const d = instantiateTemplate(c);
      expect(hasErrors(validatePlan(d.plan, STANDARD_KEYS))).toBe(false);
    });
});
