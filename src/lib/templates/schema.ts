import { z } from "zod";
import { DEPENDENCY_TYPES, PROCESS_GROUPS } from "@/lib/plan/types";
import { PROJECT_TYPES } from "@/lib/plan/project-types";
import { RACI_ROLES } from "@/lib/raci/model";
import { ATTITUDES } from "@/lib/stakeholders/model";
import { RISK_CATEGORIES, RISK_STRATEGIES } from "@/lib/risks/model";
import { COMM_FREQUENCIES } from "@/lib/comms/model";

/**
 * The template format. A template is STRUCTURE only: what the plan is made of, never who does it or when.
 *
 * - It holds no date of any kind (the scheduler computes every date again for the new calendar and event).
 * - It holds no person: stakeholders are ROLES (no name, e-mail or linked user), the RACI, the risk owners and the gate
 *   approvers are role names, and every free-text field is checked for an e-mail address.
 * - Nothing in it is a database id. Rows refer to each other by a short `key` that exists only inside the template;
 *   real ids are made by the server when a template is applied.
 * - Every object is strict: an unknown field is refused, so a field added to a project later cannot slip in by accident.
 *
 * `schemaVersion` is checked first, on save, on read and on import: a version this code does not know is refused with a
 * clear message instead of being half-read.
 */
export const TEMPLATE_SCHEMA_VERSION = 1;
export const TEMPLATE_FORMAT = "pmo-planner-template";

export const TEMPLATE_LIMITS = {
  workstreams: 60,
  activities: 2000,
  dependenciesPerActivity: 60,
  stakeholders: 80,
  raciCells: 5000,
  risks: 200,
  comms: 80,
  /** The largest template file accepted on import, in bytes. */
  fileBytes: 1_000_000,
} as const;

const EMAIL = /[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+/;
/** Text with no e-mail address in it. */
const text = (max: number) =>
  z
    .string()
    .max(max)
    .refine((v) => !EMAIL.test(v), "A template cannot contain an e-mail address");
const label = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((v) => !EMAIL.test(v), "A template cannot contain an e-mail address");

const key = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/, "A key is 1-40 letters, digits, - or _");
const days = z.number().finite().min(0).max(2000);
const scale = z.number().int().min(1).max(5);

export const templateWorkstreamSchema = z.strictObject({
  key,
  name: label(200),
  description: text(2000),
});

export const templateDependencySchema = z.strictObject({
  predecessorKey: key,
  type: z.enum(DEPENDENCY_TYPES),
  lagDays: z.number().int().min(-500).max(500),
});

export const templateActivitySchema = z.strictObject({
  key,
  workstreamKey: key,
  parentKey: key.nullable(),
  name: label(200),
  description: text(4000),
  deliverable: text(1000),
  processGroup: z.enum(PROCESS_GROUPS),
  durationO: days,
  durationM: days,
  durationP: days,
  effortHours: z.number().finite().min(0).max(1_000_000).nullable(),
  /** A role name (a stakeholder role of the template), never a person. */
  ownerRole: text(120),
  isMilestone: z.boolean(),
  isGate: z.boolean(),
  /** PMBOK standard artifact or gate id, so it is recognised after a rename. */
  standardKey: z.string().max(60).nullable(),
  dependencies: z.array(templateDependencySchema).max(TEMPLATE_LIMITS.dependenciesPerActivity),
  /** "Execute Day N": the day NUMBER of the event, never a date. */
  eventDay: z.number().int().min(1).max(60).nullable(),
  /** As late as possible before Event Day 1 (set-up, rehearsal, readiness review). */
  finishBeforeEvent: z.boolean(),
  /** Held to the last day of the event (tear-down). */
  heldToLastEventDay: z.boolean(),
  /** For a gate: the ROLE that approves it (re-linked by role name when the template is applied). */
  approverRole: label(120).nullable(),
});

export const templateStakeholderSchema = z.strictObject({
  key,
  /** The role or group ("Project Sponsor", "External Vendors / Suppliers"), never a person's name. */
  role: label(160),
  isExternal: z.boolean(),
  power: scale,
  interest: scale,
  attitude: z.enum(ATTITUDES),
  concerns: text(2000),
  engagementStrategy: text(2000),
});

export const templateRaciSchema = z.strictObject({
  activityKey: key,
  stakeholderKey: key,
  role: z.enum(RACI_ROLES),
});

export const templateRiskSchema = z.strictObject({
  title: label(200),
  description: text(2000),
  category: z.enum(RISK_CATEGORIES),
  cause: text(2000),
  likelihood: scale,
  impact: scale,
  strategy: z.enum(RISK_STRATEGIES),
  mitigationActions: text(2000),
  ownerRole: text(120),
  trigger: text(1000),
  workstreamKey: key.nullable(),
  activityKeys: z.array(key).max(50),
});

export const templateCommSchema = z.strictObject({
  stakeholderKey: key.nullable(),
  audienceLabel: label(160),
  informationNeeded: label(1000),
  format: label(120),
  frequency: z.enum(COMM_FREQUENCIES),
  channel: label(120),
  ownerRole: label(120),
  isRecurringMeeting: z.boolean(),
});

export const templateContentSchema = z
  .strictObject({
    schemaVersion: z.literal(TEMPLATE_SCHEMA_VERSION),
    workstreams: z.array(templateWorkstreamSchema).max(TEMPLATE_LIMITS.workstreams),
    activities: z.array(templateActivitySchema).min(1).max(TEMPLATE_LIMITS.activities),
    stakeholders: z.array(templateStakeholderSchema).max(TEMPLATE_LIMITS.stakeholders),
    raci: z.array(templateRaciSchema).max(TEMPLATE_LIMITS.raciCells),
    risks: z.array(templateRiskSchema).max(TEMPLATE_LIMITS.risks),
    comms: z.array(templateCommSchema).max(TEMPLATE_LIMITS.comms),
  })
  .superRefine((t, ctx) => {
    const fail = (message: string, path: (string | number)[]) =>
      ctx.addIssue({ code: "custom", message, path });
    const unique = (what: string, keys: string[], listPath: string) => {
      const seen = new Set<string>();
      keys.forEach((k, i) => {
        if (seen.has(k)) fail(`Duplicate ${what} key "${k}"`, [listPath, i, "key"]);
        seen.add(k);
      });
      return seen;
    };
    const ws = unique(
      "workstream",
      t.workstreams.map((w) => w.key),
      "workstreams"
    );
    const acts = unique(
      "activity",
      t.activities.map((a) => a.key),
      "activities"
    );
    const sts = unique(
      "stakeholder",
      t.stakeholders.map((s) => s.key),
      "stakeholders"
    );
    const roles = new Set<string>();
    t.stakeholders.forEach((s, i) => {
      const k = s.role.trim().toLowerCase();
      if (roles.has(k)) fail(`Duplicate stakeholder role "${s.role}"`, ["stakeholders", i, "role"]);
      roles.add(k);
    });
    t.activities.forEach((a, i) => {
      if (!ws.has(a.workstreamKey))
        fail(`Unknown workstream "${a.workstreamKey}"`, ["activities", i, "workstreamKey"]);
      if (a.parentKey !== null && (!acts.has(a.parentKey) || a.parentKey === a.key))
        fail(`Unknown parent "${a.parentKey}"`, ["activities", i, "parentKey"]);
      a.dependencies.forEach((d, j) => {
        if (!acts.has(d.predecessorKey) || d.predecessorKey === a.key)
          fail(`Unknown predecessor "${d.predecessorKey}"`, [
            "activities",
            i,
            "dependencies",
            j,
            "predecessorKey",
          ]);
      });
      if (a.durationO > a.durationM || a.durationM > a.durationP)
        fail("Durations must satisfy optimistic <= most likely <= pessimistic", [
          "activities",
          i,
          "durationM",
        ]);
    });
    t.raci.forEach((c, i) => {
      if (!acts.has(c.activityKey))
        fail(`Unknown activity "${c.activityKey}"`, ["raci", i, "activityKey"]);
      if (!sts.has(c.stakeholderKey))
        fail(`Unknown stakeholder "${c.stakeholderKey}"`, ["raci", i, "stakeholderKey"]);
    });
    const cell = new Set<string>();
    t.raci.forEach((c, i) => {
      const k = `${c.activityKey}|${c.stakeholderKey}`;
      if (cell.has(k)) fail("One role per person per activity", ["raci", i, "role"]);
      cell.add(k);
    });
    t.risks.forEach((r, i) => {
      if (r.workstreamKey !== null && !ws.has(r.workstreamKey))
        fail(`Unknown workstream "${r.workstreamKey}"`, ["risks", i, "workstreamKey"]);
      r.activityKeys.forEach((k, j) => {
        if (!acts.has(k)) fail(`Unknown activity "${k}"`, ["risks", i, "activityKeys", j]);
      });
    });
    t.comms.forEach((c, i) => {
      if (c.stakeholderKey !== null && !sts.has(c.stakeholderKey))
        fail(`Unknown stakeholder "${c.stakeholderKey}"`, ["comms", i, "stakeholderKey"]);
    });
  });
export type TemplateContent = z.infer<typeof templateContentSchema>;
export type TemplateActivity = z.infer<typeof templateActivitySchema>;

/** The file written by "Export template" and read by "Import template". */
export const templateFileSchema = z.strictObject({
  format: z.literal(TEMPLATE_FORMAT),
  name: label(200),
  description: text(2000),
  projectType: z.enum(PROJECT_TYPES),
  content: templateContentSchema,
});
export type TemplateFile = z.infer<typeof templateFileSchema>;

export class TemplateFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TemplateFormatError";
  }
}

const describe = (error: z.ZodError) =>
  error.issues
    .slice(0, 5)
    .map((i) => (i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message))
    .join("; ");

/** Reads the `schemaVersion` of an untrusted value without trusting anything else about it. */
function versionOf(raw: unknown): unknown {
  return raw && typeof raw === "object"
    ? (raw as { schemaVersion?: unknown }).schemaVersion
    : undefined;
}

/**
 * Validates stored or imported template content. The version is looked at first so that a newer file gets
 * "made by a newer version" and not a wall of field errors.
 */
export function parseTemplateContent(raw: unknown): TemplateContent {
  const v = versionOf(raw);
  if (v !== TEMPLATE_SCHEMA_VERSION)
    throw new TemplateFormatError(
      `Unsupported template version ${typeof v === "number" ? v : "(none)"}; this app reads version ${TEMPLATE_SCHEMA_VERSION}.`
    );
  const r = templateContentSchema.safeParse(raw);
  if (!r.success) throw new TemplateFormatError(`Invalid template: ${describe(r.error)}`);
  return r.data;
}

/** Validates an imported template file (size is checked by the caller before parsing). */
export function parseTemplateFile(raw: unknown): TemplateFile {
  if (!raw || typeof raw !== "object" || (raw as { format?: unknown }).format !== TEMPLATE_FORMAT)
    throw new TemplateFormatError("This is not a PMO Planner template file.");
  const content = (raw as { content?: unknown }).content;
  parseTemplateContent(content); // the version message first
  const r = templateFileSchema.safeParse(raw);
  if (!r.success) throw new TemplateFormatError(`Invalid template: ${describe(r.error)}`);
  return r.data;
}
