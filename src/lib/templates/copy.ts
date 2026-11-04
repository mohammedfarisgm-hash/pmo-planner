import type { Plan, PlanActivity, DependencyType, ProcessGroup } from "@/lib/plan/types";
import { newId } from "@/lib/plan/ops";
import { ensureStandardItems } from "@/lib/plan/standard";
import { renumber } from "@/lib/plan/ops";
import type { RaciRole } from "@/lib/raci/model";
import type { Attitude } from "@/lib/stakeholders/model";
import { roleKey } from "@/lib/stakeholders/model";
import type { RiskCategory, RiskStrategy } from "@/lib/risks/model";
import type { CommFrequency } from "@/lib/comms/model";
import { parseTemplateContent, TEMPLATE_SCHEMA_VERSION, type TemplateContent } from "./schema";

/**
 * What a project gives a template, and what it never does.
 *
 * `TemplateSource` is deliberately WIDER than a template: it carries the people and the personal fields a project has
 * (linked user, e-mail), so that the rules below visibly decide what is dropped. `buildTemplateContent` is a whitelist:
 * every field of the result is written by name, nothing is spread, and the result is checked against the strict schema.
 * Dates, progress, baselines, change requests, audit history and the intake answers are not in `TemplateSource` at all.
 */
export interface TemplateSource {
  plan: Plan;
  /** Names of people the project knows (owner, assignees, team members): removed from free text, never copied. */
  peopleNames?: readonly string[];
  /** Gate activity id -> approving stakeholder id. */
  gateApprovers: Readonly<Record<string, string | null>>;
  stakeholders: readonly {
    id: string;
    name: string;
    roleTitle: string;
    isExternal: boolean;
    power: number;
    interest: number;
    attitude: Attitude;
    concerns: string | null;
    engagementStrategy: string | null;
    /** Personal: never copied. A stakeholder that has one of these is a PERSON, see `roleNameOf`. */
    linkedUserId: string | null;
    contactEmail: string | null;
  }[];
  raci: readonly { activityId: string; stakeholderId: string; role: RaciRole }[];
  risks: readonly {
    title: string;
    description: string;
    category: RiskCategory;
    cause: string | null;
    likelihood: number;
    impact: number;
    strategy: RiskStrategy;
    mitigationActions: string | null;
    ownerRole: string | null;
    trigger: string | null;
    workstreamId: string | null;
    activityIds: readonly string[];
  }[];
  comms: readonly {
    stakeholderId: string | null;
    audienceLabel: string;
    informationNeeded: string;
    format: string;
    frequency: CommFrequency;
    channel: string;
    ownerRole: string;
    isRecurringMeeting: boolean;
  }[];
}

const EMAIL_G = /[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+/g;

/** Free text with any e-mail address removed (the schema refuses text that still has one). */
export function scrubText(value: string | null | undefined): string {
  return (value ?? "")
    .replace(EMAIL_G, "")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

/**
 * The role a stakeholder stands for in a template. A stakeholder is normally a role or group already ("Project Sponsor",
 * "Partners"). One that is tied to a real user or has a contact e-mail is a PERSON, and its `name` may be theirs: it is
 * then described by its role title instead, and the name is dropped.
 */
export function roleNameOf(s: {
  name: string;
  roleTitle: string;
  linkedUserId: string | null;
  contactEmail: string | null;
}): string {
  const personal = !!s.linkedUserId || !!s.contactEmail?.trim();
  if (!personal) return scrubText(s.name);
  // The project manager is the one linked person every project has: the role is the same word.
  if (roleKey(s.name) === roleKey("Project Manager")) return "Project Manager";
  return scrubText(s.roleTitle) || "Stakeholder";
}

const clampText = (v: string, max: number) => (v.length > max ? v.slice(0, max) : v);

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const NAME_REMOVED = "[name removed]";

/**
 * The cleaner for free text: e-mail addresses are removed, and so are the NAMES of the people the project knows. A
 * personal stakeholder's full name becomes its role; the names in `peopleNames` (the owner, assignees, team members)
 * become "[name removed]". A single word of a name (a first or last name on its own) is replaced too, unless that word is
 * also part of a role or owner role in the plan ("Sales", "Lead"), which would damage ordinary text.
 */
function personScrubber(
  source: TemplateSource,
  roles: readonly string[]
): (v: string | null | undefined) => string {
  const roleWords = new Set(
    roles.flatMap((r) => roleKey(r).split(" ")).filter((w) => w.length > 0)
  );
  const rules: { pattern: RegExp; to: string }[] = [];
  const addName = (name: string, to: string) => {
    const full = name.trim();
    if (full.length < 2) return;
    const parts = full.split(/\s+/);
    const words = parts.length > 1 ? parts.filter((w) => w.length >= 3) : [];
    for (const w of [full, ...words]) {
      if (w !== full && roleWords.has(roleKey(w))) continue;
      rules.push({
        pattern: new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(w)}(?![\\p{L}\\p{N}])`, "giu"),
        to,
      });
    }
  };
  for (const s of source.stakeholders) {
    const personal = !!s.linkedUserId || !!s.contactEmail?.trim();
    if (personal && roleKey(s.name) !== roleKey("Project Manager"))
      addName(s.name, roleNameOf(s) || "Stakeholder");
  }
  for (const n of source.peopleNames ?? []) addName(n, NAME_REMOVED);
  // Longest first, so "Ahmed Alharbi" is replaced as a whole before "Ahmed" on its own.
  rules.sort((a, b) => b.pattern.source.length - a.pattern.source.length);
  return (v) => {
    // Addresses first: a name inside an address must not be picked out of it.
    let t = scrubText(v);
    for (const r of rules) t = t.replace(r.pattern, r.to);
    return scrubText(t);
  };
}

/**
 * Builds the template content of a project. Copies: the WBS with durations, dependencies (type and lag), standard PMBOK
 * items and gates, event-relative placement (Execute Day N by number, tear-down on the last event day, "as late as
 * possible"), stakeholder roles, the RACI by role (A/R included), risks with the owner by role, the communication-plan
 * pattern. Never copies: dates (not even "start no earlier than"), people, progress, baselines, change requests, audit
 * history, assignees, intake answers.
 */
export function buildTemplateContent(source: TemplateSource): TemplateContent {
  const plan = source.plan;
  const wsKey = new Map(plan.workstreams.map((w, i) => [w.id, `w${i + 1}`]));
  const actKey = new Map(plan.activities.map((a, i) => [a.id, `a${i + 1}`]));

  // Roles, unique within the template; a person's own name never becomes a role.
  const roleById = new Map<string, string>();
  const nameToRole = new Map<string, string>();
  const used = new Set<string>();
  for (const s of source.stakeholders) {
    let role = roleNameOf(s) || "Stakeholder";
    if (used.has(roleKey(role))) {
      let n = 2;
      while (used.has(roleKey(`${role} (${n})`))) n++;
      role = `${role} (${n})`;
    }
    used.add(roleKey(role));
    roleById.set(s.id, role);
    nameToRole.set(roleKey(s.name), role);
  }

  // Free text is cleaned of e-mail addresses and of the names of the people the project knows (see `personScrubber`).
  const clean = personScrubber(source, [
    ...roleById.values(),
    ...plan.activities.map((a) => a.ownerRole),
  ]);
  const stakeholders = source.stakeholders.map((s, i) => ({
    key: `s${i + 1}`,
    role: clampText(roleById.get(s.id)!, 160),
    isExternal: s.isExternal,
    power: s.power,
    interest: s.interest,
    attitude: s.attitude,
    concerns: clampText(clean(s.concerns), 2000),
    engagementStrategy: clampText(clean(s.engagementStrategy), 2000),
  }));
  const stKey = new Map(source.stakeholders.map((s, i) => [s.id, `s${i + 1}`]));
  /** A role text that names a stakeholder by its (possibly personal) name is rewritten to that stakeholder's role. */
  const asRole = (v: string | null | undefined, max: number) => {
    const t = clean(v);
    return clampText(nameToRole.get(roleKey(t)) ?? t, max);
  };

  const activities = plan.activities.map((a) => ({
    key: actKey.get(a.id)!,
    workstreamKey: wsKey.get(a.workstreamId) ?? "w1",
    parentKey: a.parentId ? (actKey.get(a.parentId) ?? null) : null,
    name: clampText(clean(a.name), 200) || "Activity",
    description: clampText(clean(a.description), 4000),
    deliverable: clampText(clean(a.deliverable), 1000),
    processGroup: a.processGroup,
    durationO: a.durationO,
    durationM: a.durationM,
    durationP: a.durationP,
    effortHours: a.effortHours,
    ownerRole: asRole(a.ownerRole, 120),
    isMilestone: a.isMilestone,
    isGate: a.isGate,
    standardKey: a.standardKey,
    dependencies: a.dependencies
      .filter((d) => actKey.has(d.predecessorId))
      .map((d) => ({
        predecessorKey: actKey.get(d.predecessorId)!,
        type: d.type,
        lagDays: d.lagDays,
      })),
    eventDay: a.eventDay ?? null,
    finishBeforeEvent: !!a.finishBeforeEvent,
    heldToLastEventDay: !!a.heldToLastEventDay,
    approverRole:
      a.isGate && source.gateApprovers[a.id]
        ? (roleById.get(source.gateApprovers[a.id]!) ?? null)
        : null,
  }));

  const content: TemplateContent = {
    schemaVersion: TEMPLATE_SCHEMA_VERSION,
    workstreams: plan.workstreams.map((w) => ({
      key: wsKey.get(w.id)!,
      name: clampText(clean(w.name), 200) || "Workstream",
      description: clampText(clean(w.description), 2000),
    })),
    activities,
    stakeholders,
    raci: source.raci
      .filter((c) => actKey.has(c.activityId) && stKey.has(c.stakeholderId))
      .map((c) => ({
        activityKey: actKey.get(c.activityId)!,
        stakeholderKey: stKey.get(c.stakeholderId)!,
        role: c.role,
      })),
    risks: source.risks.map((r) => ({
      title: clampText(clean(r.title), 200) || "Risk",
      description: clampText(clean(r.description), 2000),
      category: r.category,
      cause: clampText(clean(r.cause), 2000),
      likelihood: r.likelihood,
      impact: r.impact,
      strategy: r.strategy,
      mitigationActions: clampText(clean(r.mitigationActions), 2000),
      ownerRole: asRole(r.ownerRole, 120),
      trigger: clampText(clean(r.trigger), 1000),
      workstreamKey: r.workstreamId ? (wsKey.get(r.workstreamId) ?? null) : null,
      activityKeys: r.activityIds.filter((id) => actKey.has(id)).map((id) => actKey.get(id)!),
    })),
    comms: source.comms.map((c) => ({
      stakeholderKey: c.stakeholderId ? (stKey.get(c.stakeholderId) ?? null) : null,
      audienceLabel: asRole(c.audienceLabel, 160) || "Audience",
      informationNeeded: clampText(clean(c.informationNeeded), 1000) || "Information",
      format: clampText(clean(c.format), 120) || "Update",
      frequency: c.frequency,
      channel: clampText(clean(c.channel), 120) || "Email",
      ownerRole: asRole(c.ownerRole, 120) || "Project Manager",
      isRecurringMeeting: c.isRecurringMeeting,
    })),
  };
  // The last line of defence: strict schema, so an unexpected field or an address that got through is an error.
  return parseTemplateContent(content);
}

// ---------------------------------------------------------------------------------------------------------------
// Applying a template: content -> drafts with fresh ids
// ---------------------------------------------------------------------------------------------------------------

export interface TemplateDrafts {
  plan: Plan;
  /** Template activity key -> the (fresh) activity id in `plan`. */
  activityIds: ReadonlyMap<string, string>;
  stakeholders: {
    id: string;
    name: string;
    roleTitle: string;
    isExternal: boolean;
    power: number;
    interest: number;
    attitude: Attitude;
    concerns: string;
    engagementStrategy: string;
  }[];
  /** Gate activity id -> approving stakeholder id (empty when the template has no match: readiness flags it). */
  gateApprovers: Record<string, string>;
  raci: { activityId: string; stakeholderId: string; role: RaciRole }[];
  risks: {
    title: string;
    description: string;
    category: RiskCategory;
    cause: string;
    likelihood: number;
    impact: number;
    strategy: RiskStrategy;
    mitigationActions: string;
    ownerRole: string;
    trigger: string;
    workstreamId: string | null;
    activityIds: string[];
  }[];
  comms: {
    stakeholderId: string | null;
    audienceLabel: string;
    informationNeeded: string;
    format: string;
    frequency: CommFrequency;
    channel: string;
    ownerRole: string;
    isRecurringMeeting: boolean;
  }[];
}

/**
 * Turns template content into the rows of a new project. Every id is made here, fresh, so a template (stored or
 * imported) can never decide an id. Content is validated again first. The plan gets its PMBOK standard items if the
 * template lacks any, and its WBS codes are derived. Pure: dates are not computed here, the scheduler does that.
 */
export function instantiateTemplate(raw: unknown): TemplateDrafts {
  const t = parseTemplateContent(raw);
  const wsId = new Map(t.workstreams.map((w) => [w.key, newId("new-ws")]));
  const actId = new Map(t.activities.map((a) => [a.key, newId("new-a")]));
  const stId = new Map(t.stakeholders.map((s) => [s.key, newId("new-st")]));

  const activities: PlanActivity[] = t.activities.map((a) => ({
    id: actId.get(a.key)!,
    workstreamId: wsId.get(a.workstreamKey)!,
    parentId: a.parentKey ? actId.get(a.parentKey)! : null,
    wbsCode: "",
    name: a.name,
    description: a.description,
    deliverable: a.deliverable,
    processGroup: a.processGroup as ProcessGroup,
    durationO: a.durationO,
    durationM: a.durationM,
    durationP: a.durationP,
    effortHours: a.effortHours,
    ownerRole: a.ownerRole,
    isMilestone: a.isMilestone,
    isGate: a.isGate,
    standardKey: a.standardKey,
    dependencies: a.dependencies.map((d) => ({
      predecessorId: actId.get(d.predecessorKey)!,
      type: d.type as DependencyType,
      lagDays: d.lagDays,
    })),
    eventDay: a.eventDay,
    finishBeforeEvent: a.finishBeforeEvent,
    heldToLastEventDay: a.heldToLastEventDay,
  }));
  let plan: Plan = renumber({
    workstreams: t.workstreams.map((w) => ({
      id: wsId.get(w.key)!,
      name: w.name,
      description: w.description,
    })),
    activities,
  });
  plan = renumber(ensureStandardItems(plan));

  const stakeholders = t.stakeholders.map((s) => ({
    id: stId.get(s.key)!,
    name: s.role,
    roleTitle: s.role,
    isExternal: s.isExternal,
    power: s.power,
    interest: s.interest,
    attitude: s.attitude as Attitude,
    concerns: s.concerns,
    engagementStrategy: s.engagementStrategy,
  }));
  const byRole = new Map(t.stakeholders.map((s) => [roleKey(s.role), stId.get(s.key)!]));
  const gateApprovers: Record<string, string> = {};
  for (const a of t.activities) {
    if (!a.isGate || !a.approverRole) continue;
    const id = byRole.get(roleKey(a.approverRole));
    if (id) gateApprovers[actId.get(a.key)!] = id; // no match: left empty, baseline readiness flags it
  }
  return {
    plan,
    activityIds: actId,
    stakeholders,
    gateApprovers,
    raci: t.raci.map((c) => ({
      activityId: actId.get(c.activityKey)!,
      stakeholderId: stId.get(c.stakeholderKey)!,
      role: c.role,
    })),
    risks: t.risks.map((r) => ({
      title: r.title,
      description: r.description,
      category: r.category as RiskCategory,
      cause: r.cause,
      likelihood: r.likelihood,
      impact: r.impact,
      strategy: r.strategy as RiskStrategy,
      mitigationActions: r.mitigationActions,
      ownerRole: r.ownerRole,
      trigger: r.trigger,
      workstreamId: r.workstreamKey ? (wsId.get(r.workstreamKey) ?? null) : null,
      activityIds: r.activityKeys.map((k) => actId.get(k)!),
    })),
    comms: t.comms.map((c) => ({
      stakeholderId: c.stakeholderKey ? (stId.get(c.stakeholderKey) ?? null) : null,
      audienceLabel: c.audienceLabel,
      informationNeeded: c.informationNeeded,
      format: c.format,
      frequency: c.frequency as CommFrequency,
      channel: c.channel,
      ownerRole: c.ownerRole,
      isRecurringMeeting: c.isRecurringMeeting,
    })),
  };
}

/** The template content of a built-in template: the plan of the project type (stakeholders, RACI and risks are generated). */
export function builtInContent(plan: Plan): TemplateContent {
  return buildTemplateContent({
    plan,
    gateApprovers: {},
    stakeholders: [],
    raci: [],
    risks: [],
    comms: [],
  });
}

/**
 * Gives every row a canonical key (w1.., a1.., s1..) in list order and rewrites every reference. An imported file chooses
 * its own keys; the server does not keep them, so a key is never anything but a position in the template.
 */
export function rekeyTemplate(content: TemplateContent): TemplateContent {
  const ws = new Map(content.workstreams.map((w, i) => [w.key, `w${i + 1}`]));
  const act = new Map(content.activities.map((a, i) => [a.key, `a${i + 1}`]));
  const st = new Map(content.stakeholders.map((s, i) => [s.key, `s${i + 1}`]));
  return parseTemplateContent({
    ...content,
    workstreams: content.workstreams.map((w) => ({ ...w, key: ws.get(w.key)! })),
    activities: content.activities.map((a) => ({
      ...a,
      key: act.get(a.key)!,
      workstreamKey: ws.get(a.workstreamKey)!,
      parentKey: a.parentKey ? act.get(a.parentKey)! : null,
      dependencies: a.dependencies.map((d) => ({
        ...d,
        predecessorKey: act.get(d.predecessorKey)!,
      })),
    })),
    stakeholders: content.stakeholders.map((s) => ({ ...s, key: st.get(s.key)! })),
    raci: content.raci.map((c) => ({
      ...c,
      activityKey: act.get(c.activityKey)!,
      stakeholderKey: st.get(c.stakeholderKey)!,
    })),
    risks: content.risks.map((r) => ({
      ...r,
      workstreamKey: r.workstreamKey ? ws.get(r.workstreamKey)! : null,
      activityKeys: r.activityKeys.map((k) => act.get(k)!),
    })),
    comms: content.comms.map((c) => ({
      ...c,
      stakeholderKey: c.stakeholderKey ? st.get(c.stakeholderKey)! : null,
    })),
  });
}
