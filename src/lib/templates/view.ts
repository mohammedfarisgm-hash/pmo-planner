import type { TemplateContent } from "./schema";

/** How a template is listed: built-in (code, read-only), the PM's own (private) or shared with the organization. */
export type TemplateKind = "BUILT_IN" | "PRIVATE" | "ORG_SHARED";

export interface TemplateCounts {
  workstreams: number;
  activities: number;
  gates: number;
  stakeholders: number;
  raciCells: number;
  risks: number;
  comms: number;
  /** The number of event days the template has ("Execute Day N" activities); 0 for a project that is not an event. */
  eventDays: number;
}

export const EMPTY_COUNTS: TemplateCounts = {
  workstreams: 0,
  activities: 0,
  gates: 0,
  stakeholders: 0,
  raciCells: 0,
  risks: 0,
  comms: 0,
  eventDays: 0,
};

/** One line of a template's version history: counts and a note, never content. */
export interface TemplateVersionView {
  version: number;
  current: boolean;
  /** Why it was replaced (null for the current one). */
  note: string | null;
  changedByName: string | null;
  at: string;
  counts: TemplateCounts;
  /** The actor may bring this version back (an older one, a template they manage, not archived). */
  canRestore: boolean;
}

/** What a library row shows, and nothing that could carry a person. */
export interface TemplateSummary {
  /** `builtin:<PROJECT_TYPE>` for a built-in template, the template id otherwise. */
  ref: string;
  name: string;
  description: string;
  projectType: string;
  kind: TemplateKind;
  archived: boolean;
  /** How many projects were started from it in this organization. */
  usageCount: number;
  /** The creator's name for a stored template (an Org Admin and the creator see it); null for a built-in. */
  ownerName: string | null;
  isMine: boolean;
  /** The project type of the built-in template this is a copy of. */
  sourceBuiltIn: string | null;
  /** The caller may rename, archive or duplicate-over it (the owner or an Org Admin); a built-in never. */
  canManage: boolean;
  /** Only an Org Admin can publish; false for a built-in. */
  canPublish: boolean;
  /** The stored content did not pass validation on read (counts are zero; it cannot be used). */
  invalid: boolean;
  counts: TemplateCounts;
  updatedAt: string | null;
}

export const BUILT_IN_PREFIX = "builtin:";
export const builtInRef = (projectType: string) => `${BUILT_IN_PREFIX}${projectType}`;
export const isBuiltInRef = (ref: string) => ref.startsWith(BUILT_IN_PREFIX);
export const builtInTypeOf = (ref: string) => ref.slice(BUILT_IN_PREFIX.length);

export function countsOf(t: TemplateContent): TemplateCounts {
  const days = t.activities.map((a) => a.eventDay).filter((d): d is number => !!d);
  return {
    workstreams: t.workstreams.length,
    activities: t.activities.length,
    gates: t.activities.filter((a) => a.isGate).length,
    stakeholders: t.stakeholders.length,
    raciCells: t.raci.length,
    risks: t.risks.length,
    comms: t.comms.length,
    eventDays: new Set(days).size,
  };
}

/** The preview of a template: its workstreams with their activities, durations and links, in plan order. */
export interface TemplatePreview {
  workstreams: {
    name: string;
    activities: {
      name: string;
      depth: number;
      durationM: number;
      isGate: boolean;
      isMilestone: boolean;
      standard: boolean;
      eventDay: number | null;
      /** "as late as possible before the event" / "on the last event day" */
      placement: string | null;
      ownerRole: string;
      after: number;
    }[];
  }[];
  stakeholders: { role: string; isExternal: boolean; power: number; interest: number }[];
  risks: { title: string; score: number; ownerRole: string }[];
}

export function previewOf(t: TemplateContent): TemplatePreview {
  const byKey = new Map(t.activities.map((a) => [a.key, a]));
  const depth = (key: string): number => {
    let d = 0;
    for (let p = byKey.get(key)?.parentKey; p && d < 20; p = byKey.get(p)?.parentKey) d++;
    return d;
  };
  return {
    workstreams: t.workstreams.map((w) => ({
      name: w.name,
      activities: t.activities
        .filter((a) => a.workstreamKey === w.key)
        .map((a) => ({
          name: a.name,
          depth: depth(a.key),
          durationM: a.durationM,
          isGate: a.isGate,
          isMilestone: a.isMilestone,
          standard: !!a.standardKey,
          eventDay: a.eventDay,
          placement: a.heldToLastEventDay
            ? "On the last event day"
            : a.finishBeforeEvent
              ? "As late as possible before the event"
              : null,
          ownerRole: a.ownerRole,
          after: a.dependencies.length,
        })),
    })),
    stakeholders: t.stakeholders.map((s) => ({
      role: s.role,
      isExternal: s.isExternal,
      power: s.power,
      interest: s.interest,
    })),
    risks: t.risks.map((r) => ({
      title: r.title,
      score: r.likelihood * r.impact,
      ownerRole: r.ownerRole,
    })),
  };
}

/**
 * What a built-in template says about itself in the library. Written by the application, so a screen says it in the
 * reader's language (`TemplateDescription`); a description a person typed is shown as they typed it.
 */
export const BUILT_IN_DESCRIPTION =
  "The built-in plan for this project type: workstreams, PMBOK standard items and gates.";

/**
 * Shown when a project is saved as a template. The copy removes the names of people the project knows (its team, the register,
 * e-mail addresses) but cannot know the name of someone outside it, typed into a description or an activity.
 */
export const SAVE_TEMPLATE_WARNING =
  "Check the descriptions before you save. Names of people the project does not know (for example a supplier's contact typed into a description or an activity) may still be copied into the template.";

/**
 * Said with the confirmation once a project HAS been saved as a template: the same caution, about the template that now
 * exists (the form says it before the save; "before you save" would be wrong afterwards).
 */
export const SAVED_TEMPLATE_REMINDER =
  "Check its descriptions: names of people the project does not know (for example a supplier's contact typed into a description or an activity) may have been copied into the template.";

/**
 * Where a library form sends the person back to: only a path inside this app. A form field is user input, so an absolute
 * URL, a protocol-relative one (`//host`) and a backslash trick are all replaced by the library page.
 */
export function safeBackPath(to: unknown, fallback = "/templates"): string {
  if (typeof to !== "string") return fallback;
  if (!to.startsWith("/") || to.startsWith("//") || to.includes("\\")) return fallback;
  if (/[\u0000-\u001f]/.test(to)) return fallback;
  return to;
}
