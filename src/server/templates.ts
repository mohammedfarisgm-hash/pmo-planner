import "server-only";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { forOrg } from "@/lib/db/tenant";
import { writeAudit } from "@/lib/audit/audit";
import {
  assertOrgPermission,
  assertProjectPermission,
  ForbiddenError,
  hasOrgPermission,
} from "@/lib/auth/permissions";
import { loadProjectAccess } from "@/server/projects";
import { loadPlan } from "@/server/wizard";
import { cleanFileNamePart } from "@/lib/exports/sanitize";
import type { Actor } from "@/server/accounts";
import {
  PROJECT_TYPES,
  PROJECT_TYPE_LABELS as BUILT_IN_NAMES,
  isProjectType,
  type ProjectType,
} from "@/lib/plan/project-types";
import { templatePlan } from "@/lib/plan/templates";
import { COMM_FREQUENCIES, type CommFrequency } from "@/lib/comms/model";
import {
  builtInContent,
  buildTemplateContent,
  rekeyTemplate,
  type TemplateSource,
} from "@/lib/templates/copy";
import {
  TEMPLATE_LIMITS,
  TEMPLATE_SCHEMA_VERSION,
  TEMPLATE_FORMAT,
  TemplateFormatError,
  parseTemplateContent,
  parseTemplateFile,
  type TemplateFile,
  type TemplateContent,
} from "@/lib/templates/schema";
import {
  EMPTY_COUNTS,
  builtInRef,
  builtInTypeOf,
  countsOf,
  isBuiltInRef,
  previewOf,
  type TemplatePreview,
  type TemplateSummary,
  type TemplateVersionView,
} from "@/lib/templates/view";

/**
 * The template library: the PM's own templates (private), the ones an Org Admin has published to the organization, and the
 * 13 built-in templates (code, read-only, duplicable).
 *
 * Rules, all enforced here and never in the UI:
 * - Everything is scoped to the actor's organization (`forOrg`); a foreign, missing or invisible template is the same
 *   `ForbiddenError` (no oracle). Using the library needs `template:use`; publishing needs `org:manage_templates` (Org
 *   Admin only: the owner of a template cannot publish it themselves).
 * - A PM sees built-in templates, their own and the organization's shared ones. An Org Admin sees every template of the
 *   organization (the organization owns them). A shared template is USED directly; it is EDITED only through a private copy
 *   (`duplicateTemplate`), by its owner or an Org Admin.
 * - What is stored is always `TemplateContent` (src/lib/templates/schema.ts): validated when it is written AND when it is
 *   read. Nothing here ever returns a person, a date or a database id of the source project.
 * - Every write is audited with metadata only (name, visibility, counts), never the content.
 */
export class TemplateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TemplateError";
  }
}

const NOT_FOUND = "Template not found";

const nameSchema = z.string().trim().min(1, "Give the template a name").max(200);
const descriptionSchema = z.string().trim().max(2000);
const EMAIL = /[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+/;
const noEmail = (v: string) => !EMAIL.test(v);

const detailsSchema = z.object({
  name: nameSchema.refine(noEmail, "A template name cannot contain an e-mail address"),
  description: descriptionSchema
    .refine(noEmail, "A description cannot contain an e-mail address")
    .optional()
    .default(""),
});
export type TemplateDetails = z.input<typeof detailsSchema>;

const isAdmin = (actor: Actor) => hasOrgPermission(actor.role, "org:manage_templates");

function parseDetails(input: unknown) {
  const r = detailsSchema.safeParse(input);
  if (!r.success) throw new TemplateError(r.error.issues[0]?.message ?? "Invalid template details");
  return r.data;
}

type Row = Prisma.TemplateGetPayload<object>;

/** A stored template the actor may see (their own, an organization-shared one, or any for an Org Admin). */
async function findVisible(actor: Actor, id: string): Promise<Row> {
  assertOrgPermission(actor.role, "template:use");
  const row = await forOrg(actor.organizationId).template.findFirst({ where: { id } });
  if (
    !row ||
    !(row.visibility === "ORG_SHARED" || row.createdById === actor.userId || isAdmin(actor))
  )
    throw new ForbiddenError(NOT_FOUND);
  return row;
}

const canManageRow = (actor: Actor, row: Row) => row.createdById === actor.userId || isAdmin(actor);

async function findManageable(actor: Actor, id: string): Promise<Row> {
  const row = await findVisible(actor, id);
  if (!canManageRow(actor, row)) throw new ForbiddenError("You cannot change this template");
  return row;
}

/** Reads and validates stored content. An unreadable or unknown-version template is an error, never half-read. */
function readContent(row: Row): TemplateContent {
  return parseTemplateContent(row.structure);
}

function summarize(
  actor: Actor,
  row: Row,
  uses: ReadonlyMap<string, number>,
  owners: ReadonlyMap<string, string>
): TemplateSummary {
  let counts = EMPTY_COUNTS;
  let invalid = false;
  try {
    counts = countsOf(readContent(row));
  } catch {
    invalid = true;
  }
  return {
    ref: row.id,
    name: row.name,
    description: row.description ?? "",
    projectType: row.projectType,
    kind: row.visibility === "ORG_SHARED" ? "ORG_SHARED" : "PRIVATE",
    archived: row.archivedAt !== null,
    usageCount: uses.get(row.id) ?? 0,
    ownerName: row.createdById ? (owners.get(row.createdById) ?? null) : null,
    isMine: row.createdById === actor.userId,
    sourceBuiltIn: row.sourceBuiltIn,
    canManage: canManageRow(actor, row),
    canPublish: isAdmin(actor),
    invalid,
    counts,
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function usageCounts(actor: Actor) {
  const rows = await forOrg(actor.organizationId).templateUse.groupBy({
    by: ["templateId", "builtIn"],
    _count: { _all: true },
  });
  const byId = new Map<string, number>();
  const byBuiltIn = new Map<string, number>();
  for (const r of rows) {
    if (r.templateId) byId.set(r.templateId, r._count._all);
    else if (r.builtIn) byBuiltIn.set(r.builtIn, (byBuiltIn.get(r.builtIn) ?? 0) + r._count._all);
  }
  return { byId, byBuiltIn };
}

const builtInSummary = (type: ProjectType, uses: number): TemplateSummary => {
  const content = builtInContent(templatePlan(type));
  return {
    ref: builtInRef(type),
    name: BUILT_IN_NAMES[type],
    description: `The built-in plan for this project type: workstreams, PMBOK standard items and gates.`,
    projectType: type,
    kind: "BUILT_IN",
    archived: false,
    usageCount: uses,
    ownerName: null,
    isMine: false,
    sourceBuiltIn: null,
    canManage: false,
    canPublish: false,
    invalid: false,
    counts: countsOf(content),
    updatedAt: null,
  };
};

export interface ListFilter {
  projectType?: string;
  includeArchived?: boolean;
}

/** The library: built-in templates, then the actor's own and the shared ones (an Org Admin: all of the organization). */
export async function listTemplates(
  actor: Actor,
  filter: ListFilter = {}
): Promise<TemplateSummary[]> {
  assertOrgPermission(actor.role, "template:use");
  const type = filter.projectType && isProjectType(filter.projectType) ? filter.projectType : null;
  const db = forOrg(actor.organizationId);
  const [rows, uses] = await Promise.all([
    db.template.findMany({
      where: {
        ...(type ? { projectType: type } : {}),
        ...(filter.includeArchived ? {} : { archivedAt: null }),
        ...(isAdmin(actor)
          ? {}
          : { OR: [{ visibility: "ORG_SHARED" }, { createdById: actor.userId }] }),
      },
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    }),
    usageCounts(actor),
  ]);
  const ownerIds = [...new Set(rows.map((r) => r.createdById).filter((v): v is string => !!v))];
  const owners = new Map(
    (ownerIds.length
      ? await prisma.user.findMany({
          where: { id: { in: ownerIds }, organizationId: actor.organizationId },
          select: { id: true, name: true },
        })
      : []
    ).map((u) => [u.id, u.name])
  );
  const builtIns = PROJECT_TYPES.filter((t) => !type || t === type).map((t) =>
    builtInSummary(t, uses.byBuiltIn.get(t) ?? 0)
  );
  return [...builtIns, ...rows.map((r) => summarize(actor, r, uses.byId, owners))];
}

export interface TemplateDetail {
  summary: TemplateSummary;
  preview: TemplatePreview;
}

/** One template with its preview. `ref` is a template id or `builtin:<TYPE>`. */
export async function getTemplate(actor: Actor, ref: string): Promise<TemplateDetail> {
  assertOrgPermission(actor.role, "template:use");
  const uses = await usageCounts(actor);
  if (isBuiltInRef(ref)) {
    const type = builtInTypeOf(ref);
    if (!isProjectType(type)) throw new ForbiddenError(NOT_FOUND);
    return {
      summary: builtInSummary(type, uses.byBuiltIn.get(type) ?? 0),
      preview: previewOf(builtInContent(templatePlan(type))),
    };
  }
  const row = await findVisible(actor, ref);
  const owner = row.createdById
    ? await prisma.user.findFirst({
        where: { id: row.createdById, organizationId: actor.organizationId },
        select: { id: true, name: true },
      })
    : null;
  const summary = summarize(actor, row, uses.byId, new Map(owner ? [[owner.id, owner.name]] : []));
  return { summary, preview: previewOf(readContent(row)) };
}

/**
 * The content of a template the actor may use, validated. Used by "Start from template" and by export.
 * A built-in template is built fresh from code; an archived stored template cannot be used.
 */
export async function loadTemplateContent(
  actor: Actor,
  ref: string,
  opts: { allowArchived?: boolean } = {}
): Promise<{ content: TemplateContent; projectType: string; name: string; description: string }> {
  assertOrgPermission(actor.role, "template:use");
  if (isBuiltInRef(ref)) {
    const type = builtInTypeOf(ref);
    if (!isProjectType(type)) throw new ForbiddenError(NOT_FOUND);
    return {
      content: builtInContent(templatePlan(type)),
      projectType: type,
      name: BUILT_IN_NAMES[type],
      description: "",
    };
  }
  const row = await findVisible(actor, ref);
  if (row.archivedAt && !opts.allowArchived) throw new TemplateError("This template is archived.");
  return {
    content: readContent(row),
    projectType: row.projectType,
    name: row.name,
    description: row.description ?? "",
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Save a project as a template
// ---------------------------------------------------------------------------------------------------------------

/** What the project gives a template, read from the database. Only the rows of THIS project; see `buildTemplateContent`. */
async function loadSource(actor: Actor, projectId: string): Promise<TemplateSource> {
  const { project, ctx } = await loadProjectAccess(actor, projectId);
  assertProjectPermission(ctx, "project:view");
  const plan = await loadPlan(actor, projectId);
  const [stakeholders, activities, raci, risks, comms, members, assignees] = await Promise.all([
    prisma.stakeholder.findMany({
      where: { projectId: project.id },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
    prisma.activity.findMany({
      where: { projectId: project.id },
      select: { id: true, approverStakeholderId: true },
    }),
    prisma.raciAssignment.findMany({ where: { projectId: project.id } }),
    prisma.risk.findMany({
      where: { projectId: project.id },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      include: { activityLinks: { select: { activityId: true } } },
    }),
    prisma.commPlanItem.findMany({
      where: { projectId: project.id },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
    prisma.projectMember.findMany({
      where: { projectId: project.id },
      select: { user: { select: { name: true } } },
    }),
    prisma.activity.findMany({
      where: { projectId: project.id, assigneeId: { not: null } },
      select: { assignee: { select: { name: true } } },
    }),
  ]);
  const linked = stakeholders.map((s) => s.linkedUserId).filter((v): v is string => !!v);
  const linkedUsers = linked.length
    ? await prisma.user.findMany({
        where: { id: { in: linked }, organizationId: actor.organizationId },
        select: { name: true },
      })
    : [];
  const owner = await prisma.user.findFirst({
    where: { id: project.ownerId, organizationId: actor.organizationId },
    select: { name: true },
  });
  const peopleNames = [
    owner?.name,
    ...members.map((m) => m.user.name),
    ...assignees.map((a) => a.assignee?.name),
    ...linkedUsers.map((u) => u.name),
  ].filter((n): n is string => !!n && n.trim().length > 1);

  return {
    plan,
    peopleNames,
    gateApprovers: Object.fromEntries(activities.map((a) => [a.id, a.approverStakeholderId])),
    stakeholders: stakeholders.map((s) => ({
      id: s.id,
      name: s.name,
      roleTitle: s.roleTitle,
      isExternal: s.isExternal,
      power: s.power,
      interest: s.interest,
      attitude: s.attitude,
      concerns: s.concerns,
      engagementStrategy: s.engagementStrategy,
      linkedUserId: s.linkedUserId,
      contactEmail: s.contactEmail,
    })),
    raci: raci.map((c) => ({
      activityId: c.activityId,
      stakeholderId: c.stakeholderId,
      role: c.role,
    })),
    risks: risks.map((r) => ({
      title: r.title,
      description: r.description,
      category: r.category,
      cause: r.cause,
      likelihood: r.likelihood,
      impact: r.impact,
      strategy: r.strategy,
      mitigationActions: r.mitigationActions,
      ownerRole: r.ownerRole,
      trigger: r.trigger,
      workstreamId: r.workstreamId,
      activityIds: r.activityLinks.map((l) => l.activityId),
    })),
    comms: comms.map((c) => ({
      stakeholderId: c.stakeholderId,
      audienceLabel: c.audienceLabel,
      informationNeeded: c.informationNeeded,
      format: c.format,
      frequency: ((COMM_FREQUENCIES as readonly string[]).includes(c.frequency)
        ? c.frequency
        : "As needed") as CommFrequency,
      channel: c.channel,
      ownerRole: c.ownerRole,
      isRecurringMeeting: c.isRecurringMeeting,
    })),
  };
}

function assertSize(content: TemplateContent) {
  if (JSON.stringify(content).length > TEMPLATE_LIMITS.fileBytes)
    throw new TemplateError("This template is too large to save.");
}

const metaOf = (row: Row) => ({
  name: row.name,
  visibility: row.visibility,
  archived: row.archivedAt !== null,
  projectType: row.projectType,
});

/** "Save as template": any project the actor can view becomes a PRIVATE template of theirs. */
export async function saveProjectAsTemplate(
  actor: Actor,
  projectId: string,
  details: TemplateDetails
): Promise<TemplateSummary> {
  assertOrgPermission(actor.role, "template:use");
  const d = parseDetails(details);
  const source = await loadSource(actor, projectId);
  const content = buildTemplateContent(source);
  assertSize(content);
  const project = await forOrg(actor.organizationId).project.findFirst({
    where: { id: projectId },
    select: { type: true },
  });
  const row = await prisma.$transaction(async (tx) => {
    const created = await tx.template.create({
      data: {
        organizationId: actor.organizationId,
        name: d.name,
        description: d.description || null,
        projectType: project?.type ?? "CUSTOM",
        visibility: "PRIVATE",
        structure: content as unknown as Prisma.InputJsonValue,
        schemaVersion: TEMPLATE_SCHEMA_VERSION,
        createdById: actor.userId,
      },
    });
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "Template",
        entityId: created.id,
        action: "CREATE",
        after: { ...metaOf(created), via: "save-as-template", counts: countsOf(content) },
      },
      tx
    );
    return created;
  });
  return summarize(actor, row, new Map(), new Map());
}

// ---------------------------------------------------------------------------------------------------------------
// Rename, publish, archive, duplicate
// ---------------------------------------------------------------------------------------------------------------

async function update(
  actor: Actor,
  row: Row,
  data: Prisma.TemplateUpdateInput,
  action: string
): Promise<TemplateSummary> {
  const saved = await prisma.$transaction(async (tx) => {
    const next = await tx.template.update({ where: { id: row.id }, data });
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "Template",
        entityId: row.id,
        action: "UPDATE",
        before: metaOf(row),
        after: { ...metaOf(next), via: action },
      },
      tx
    );
    return next;
  });
  const uses = await usageCounts(actor);
  return summarize(actor, saved, uses.byId, new Map());
}

/** Rename (and re-describe) a template: its owner or an Org Admin. */
export async function renameTemplate(
  actor: Actor,
  id: string,
  details: TemplateDetails
): Promise<TemplateSummary> {
  const row = await findManageable(actor, id);
  const d = parseDetails(details);
  return update(actor, row, { name: d.name, description: d.description || null }, "rename");
}

/** Publish to the organization, or take it back to private. Org Admin only (`org:manage_templates`). */
export async function setTemplatePublished(
  actor: Actor,
  id: string,
  published: boolean
): Promise<TemplateSummary> {
  assertOrgPermission(actor.role, "org:manage_templates");
  const row = await findVisible(actor, id);
  if (row.archivedAt && published)
    throw new TemplateError("Restore the template before publishing it.");
  return update(
    actor,
    row,
    { visibility: published ? "ORG_SHARED" : "PRIVATE" },
    published ? "publish" : "unpublish"
  );
}

/** Archive or restore: the owner or an Org Admin. An archived template is hidden and cannot be used. */
export async function setTemplateArchived(
  actor: Actor,
  id: string,
  archived: boolean
): Promise<TemplateSummary> {
  const row = await findManageable(actor, id);
  return update(
    actor,
    row,
    { archivedAt: archived ? new Date() : null },
    archived ? "archive" : "restore"
  );
}

/**
 * A private copy for the actor: of a built-in template, a shared one, or their own. It is an ordinary template (a copy of a
 * built-in notes `sourceBuiltIn`; later changes to the built-in do not flow in). This is how a shared template is edited.
 */
export async function duplicateTemplate(
  actor: Actor,
  ref: string,
  name?: string
): Promise<TemplateSummary> {
  assertOrgPermission(actor.role, "template:use");
  let content: TemplateContent;
  let projectType: string;
  let baseName: string;
  let description: string;
  let sourceBuiltIn: string | null = null;
  let sourceId: string | null = null;
  if (isBuiltInRef(ref)) {
    const t = await loadTemplateContent(actor, ref);
    content = t.content;
    projectType = t.projectType;
    baseName = t.name;
    description = "";
    sourceBuiltIn = t.projectType;
  } else {
    const row = await findVisible(actor, ref);
    content = readContent(row);
    projectType = row.projectType;
    baseName = row.name;
    description = row.description ?? "";
    sourceBuiltIn = row.sourceBuiltIn;
    sourceId = row.id;
  }
  const d = parseDetails({ name: name ?? `${baseName} (copy)`, description });
  const row = await prisma.$transaction(async (tx) => {
    const created = await tx.template.create({
      data: {
        organizationId: actor.organizationId,
        name: d.name,
        description: d.description || null,
        projectType,
        visibility: "PRIVATE",
        structure: content as unknown as Prisma.InputJsonValue,
        schemaVersion: TEMPLATE_SCHEMA_VERSION,
        sourceBuiltIn,
        createdById: actor.userId,
      },
    });
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "Template",
        entityId: created.id,
        action: "CREATE",
        after: {
          ...metaOf(created),
          via: "duplicate",
          from: sourceId ?? builtInRef(sourceBuiltIn ?? ""),
        },
      },
      tx
    );
    return created;
  });
  return summarize(actor, row, new Map(), new Map());
}

// ---------------------------------------------------------------------------------------------------------------
// JSON export and import

// ---------------------------------------------------------------------------------------------------------------
// Version history
// ---------------------------------------------------------------------------------------------------------------

/**
 * A template's content can be replaced (from a project, or by restoring an older version). The content it had is kept as a
 * version first, append-only (a DB trigger refuses to change a version), so nothing is lost and any version can be brought
 * back; bringing one back is itself a new version. Who may do it: whoever may manage the template (its owner or an Org Admin).
 * Built-in templates have no history (they live in code). History lists show counts and notes, never content.
 */
const noteSchema = z
  .string()
  .trim()
  .max(300, "The note is too long (300 characters at most)")
  .refine(noEmail, "A note cannot contain an e-mail address");

function parseNote(note: unknown): string | null {
  const r = noteSchema.safeParse(note ?? "");
  if (!r.success) throw new TemplateError(r.error.issues[0]?.message ?? "Invalid note");
  return r.data || null;
}

function assertEditable(row: Row) {
  if (row.archivedAt) throw new TemplateError("Restore the template before changing its content.");
}

/** Replaces the content with a new one, keeping the old as a version. Refuses if someone else changed it in between. */
async function replaceContent(
  actor: Actor,
  row: Row,
  next: { structure: Prisma.InputJsonValue; schemaVersion: number },
  note: string | null,
  audit: Record<string, unknown>
): Promise<TemplateSummary> {
  const saved = await prisma
    .$transaction(async (tx) => {
      await tx.templateVersion.create({
        data: {
          templateId: row.id,
          version: row.version,
          structure: row.structure as Prisma.InputJsonValue,
          schemaVersion: row.schemaVersion,
          note,
          createdById: actor.userId,
        },
      });
      const r = await tx.template.updateMany({
        where: { id: row.id, version: row.version },
        data: {
          structure: next.structure,
          schemaVersion: next.schemaVersion,
          version: row.version + 1,
        },
      });
      if (r.count !== 1)
        throw new TemplateError(
          "Someone else changed this template a moment ago. Reload and try again."
        );
      const after = await tx.template.findUniqueOrThrow({ where: { id: row.id } });
      await writeAudit(
        {
          organizationId: actor.organizationId,
          userId: actor.userId,
          entityType: "Template",
          entityId: row.id,
          action: "UPDATE",
          before: { ...metaOf(row), version: row.version },
          after: { ...metaOf(after), version: after.version, ...audit },
        },
        tx
      );
      return after;
    })
    .catch((e: unknown) => {
      // Two people replacing the same version at once: the second one hits the unique (template, version) key.
      if (typeof e === "object" && e !== null && (e as { code?: string }).code === "P2002")
        throw new TemplateError(
          "Someone else changed this template a moment ago. Reload and try again."
        );
      throw e;
    });
  const uses = await usageCounts(actor);
  return summarize(actor, saved, uses.byId, new Map());
}

/** "Update from a project": the template's content becomes this project's structure; the old content is kept as a version. */
export async function updateTemplateFromProject(
  actor: Actor,
  id: string,
  projectId: string,
  note?: string
): Promise<TemplateSummary> {
  const row = await findManageable(actor, id);
  assertEditable(row);
  const n = parseNote(note);
  const content = buildTemplateContent(await loadSource(actor, projectId));
  assertSize(content);
  return replaceContent(
    actor,
    row,
    {
      structure: content as unknown as Prisma.InputJsonValue,
      schemaVersion: TEMPLATE_SCHEMA_VERSION,
    },
    n ?? "Replaced from a project",
    { via: "update-from-project", counts: countsOf(content) }
  );
}

/** Brings an older version back as the current content (a NEW version: the history only grows). */
export async function restoreTemplateVersion(
  actor: Actor,
  id: string,
  version: number,
  note?: string
): Promise<TemplateSummary> {
  const row = await findManageable(actor, id);
  assertEditable(row);
  if (!Number.isInteger(version) || version < 1)
    throw new TemplateError("That version does not exist.");
  if (version === row.version) throw new TemplateError("That is already the current version.");
  const old = await prisma.templateVersion.findUnique({
    where: { templateId_version: { templateId: row.id, version } },
  });
  if (!old) throw new TemplateError("That version does not exist.");
  // Read with the same strict schema as everything else: an unreadable or too-new version is refused, never half-restored.
  let content: TemplateContent;
  try {
    content = parseTemplateContent(old.structure);
  } catch (e) {
    throw new TemplateError(
      e instanceof TemplateFormatError
        ? `Version ${version} cannot be restored: ${e.message}`
        : "That version cannot be read."
    );
  }
  const n = parseNote(note);
  return replaceContent(
    actor,
    row,
    { structure: old.structure as Prisma.InputJsonValue, schemaVersion: old.schemaVersion },
    n ?? `Replaced by a restore of version ${version}`,
    { via: "restore-version", restoredVersion: version, counts: countsOf(content) }
  );
}

/** The history: the current version first, then the earlier ones. Visible to whoever can see the template. */
export async function listTemplateVersions(
  actor: Actor,
  id: string
): Promise<TemplateVersionView[]> {
  const row = await findVisible(actor, id);
  const old = await prisma.templateVersion.findMany({
    where: { templateId: row.id },
    orderBy: { version: "desc" },
  });
  const people = await prisma.user.findMany({
    where: {
      organizationId: actor.organizationId,
      id: { in: old.map((v) => v.createdById).filter((v): v is string => !!v) },
    },
    select: { id: true, name: true },
  });
  const names = new Map(people.map((p) => [p.id, p.name]));
  const countsOrEmpty = (structure: unknown) => {
    try {
      return countsOf(parseTemplateContent(structure));
    } catch {
      return EMPTY_COUNTS;
    }
  };
  return [
    {
      version: row.version,
      current: true,
      note: null,
      changedByName: null,
      at: row.updatedAt.toISOString(),
      counts: countsOrEmpty(row.structure),
      canRestore: false,
    },
    ...old.map((v) => ({
      version: v.version,
      current: false,
      note: v.note,
      changedByName: v.createdById ? (names.get(v.createdById) ?? null) : null,
      at: v.createdAt.toISOString(),
      counts: countsOrEmpty(v.structure),
      canRestore: canManageRow(actor, row) && !row.archivedAt,
    })),
  ];
}

// ---------------------------------------------------------------------------------------------------------------

export interface TemplateDownload {
  fileName: string;
  contentType: string;
  body: Buffer;
}

/** The template as a file in the template format (see `parseTemplateFile`). Anyone who may use it may export it. */
export async function exportTemplate(actor: Actor, ref: string): Promise<TemplateDownload> {
  const t = await loadTemplateContent(actor, ref, { allowArchived: true });
  const file: TemplateFile = {
    format: TEMPLATE_FORMAT,
    name: t.name,
    description: t.description,
    projectType: t.projectType as TemplateFile["projectType"],
    content: t.content,
  };
  // The same check an import does: a file this app writes is a file this app reads.
  parseTemplateFile(file);
  const body = Buffer.from(JSON.stringify(file, null, 2), "utf8");
  await writeAudit({
    organizationId: actor.organizationId,
    userId: actor.userId,
    entityType: "TemplateExport",
    entityId: ref,
    action: "CREATE",
    after: { name: t.name, bytes: body.length },
  });
  return {
    fileName: `${cleanFileNamePart(t.name) || "template"}.template.json`,
    contentType: "application/json",
    body,
  };
}

/**
 * Imports a template file as a PRIVATE template of the actor. The text is size-limited BEFORE it is parsed, parsed as
 * JSON, then validated by the same strict schema as everything else (version first). The file chooses nothing about the
 * result except its content: the id, the owner, the visibility and the organization are the server's, and the keys inside
 * are replaced by canonical ones.
 */
export async function importTemplate(actor: Actor, text: string): Promise<TemplateSummary> {
  assertOrgPermission(actor.role, "template:use");
  if (typeof text !== "string" || Buffer.byteLength(text, "utf8") > TEMPLATE_LIMITS.fileBytes)
    throw new TemplateError(
      `The template file is too large (at most ${Math.round(TEMPLATE_LIMITS.fileBytes / 1000)} KB).`
    );
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new TemplateError("This is not a template file (it is not valid JSON).");
  }
  const file = parseTemplateFile(raw);
  const content = rekeyTemplate(file.content);
  assertSize(content);
  const row = await prisma.$transaction(async (tx) => {
    const created = await tx.template.create({
      data: {
        organizationId: actor.organizationId,
        name: file.name,
        description: file.description || null,
        projectType: file.projectType,
        visibility: "PRIVATE",
        structure: content as unknown as Prisma.InputJsonValue,
        schemaVersion: TEMPLATE_SCHEMA_VERSION,
        createdById: actor.userId,
      },
    });
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "Template",
        entityId: created.id,
        action: "CREATE",
        after: { ...metaOf(created), via: "import", counts: countsOf(content) },
      },
      tx
    );
    return created;
  });
  return summarize(actor, row, new Map(), new Map());
}

/** Whether the type string of a template is one the library knows (guards a hand-edited row). */
export const isKnownType = (t: string): t is ProjectType => isProjectType(t);

export { TemplateFormatError };
