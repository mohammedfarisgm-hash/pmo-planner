import { describe, expect, it } from "vitest";
import { templatePlan } from "@/lib/plan/templates";
import { buildTemplateContent, rekeyTemplate } from "@/lib/templates/copy";
import { parseTemplateContent, type TemplateContent } from "@/lib/templates/schema";

// An imported file chooses its own keys; the server replaces them by positions.
function original(): TemplateContent {
  const plan = templatePlan("EVENT_CONFERENCE");
  const leaf = plan.activities.find((a) => a.eventDay)!;
  return buildTemplateContent({
    plan,
    gateApprovers: {},
    stakeholders: [
      {
        id: "s-a",
        name: "Project Sponsor",
        roleTitle: "Sponsor",
        isExternal: false,
        power: 5,
        interest: 4,
        attitude: "SUPPORTER",
        concerns: null,
        engagementStrategy: null,
        linkedUserId: null,
        contactEmail: null,
      },
      {
        id: "s-b",
        name: "Partners",
        roleTitle: "Partners",
        isExternal: true,
        power: 2,
        interest: 4,
        attitude: "NEUTRAL",
        concerns: null,
        engagementStrategy: null,
        linkedUserId: null,
        contactEmail: null,
      },
    ],
    raci: [
      { activityId: leaf.id, stakeholderId: "s-a", role: "INFORMED" },
      { activityId: leaf.id, stakeholderId: "s-b", role: "CONSULTED" },
    ],
    risks: [
      {
        title: "Venue unavailable",
        description: "The venue cancels",
        category: "EXTERNAL",
        cause: null,
        likelihood: 2,
        impact: 5,
        strategy: "MITIGATE",
        mitigationActions: null,
        ownerRole: "Project Sponsor",
        trigger: null,
        workstreamId: plan.workstreams[1].id,
        activityIds: [leaf.id],
      },
    ],
    comms: [
      {
        stakeholderId: "s-b",
        audienceLabel: "Partners",
        informationNeeded: "Programme",
        format: "Email",
        frequency: "Monthly",
        channel: "Email",
        ownerRole: "Project Manager",
        isRecurringMeeting: false,
      },
    ],
  });
}

function withForeignKeys(c: TemplateContent): TemplateContent {
  const x = structuredClone(c);
  const m = (k: string) => `zz_${k}_x`;
  x.workstreams.forEach((w) => (w.key = m(w.key)));
  x.activities.forEach((a) => {
    a.key = m(a.key);
    a.workstreamKey = m(a.workstreamKey);
    a.parentKey = a.parentKey ? m(a.parentKey) : null;
    a.dependencies.forEach((d) => (d.predecessorKey = m(d.predecessorKey)));
  });
  x.stakeholders.forEach((s) => (s.key = m(s.key)));
  x.raci.forEach((r) => {
    r.activityKey = m(r.activityKey);
    r.stakeholderKey = m(r.stakeholderKey);
  });
  x.risks.forEach((r) => {
    r.workstreamKey = r.workstreamKey ? m(r.workstreamKey) : null;
    r.activityKeys = r.activityKeys.map(m);
  });
  x.comms.forEach((c2) => (c2.stakeholderKey = c2.stakeholderKey ? m(c2.stakeholderKey) : null));
  return x;
}

describe("rekeying an imported template", () => {
  it("replaces every key by its position and keeps every reference intact", () => {
    const o = original();
    const foreign = withForeignKeys(o);
    expect(() => parseTemplateContent(foreign)).not.toThrow(); // a valid file with odd keys...
    expect(JSON.stringify(foreign)).toContain("zz_");
    const out = rekeyTemplate(foreign);
    expect(JSON.stringify(out)).not.toContain("zz_"); // ...whose keys the server does not keep
    expect(out).toEqual(o);
  });

  it("is the identity on content that already has canonical keys", () => {
    const o = original();
    expect(rekeyTemplate(o)).toEqual(o);
  });
});
