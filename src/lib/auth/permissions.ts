/**
 * Role-based access control. Pure functions, no DB access, fully unit-tested.
 *
 * Org roles: ORG_ADMIN > PROJECT_MANAGER > TEAM_MEMBER > VIEWER.
 * A project-level role (ProjectMember) can override the org role for that one
 * project: it can grant MORE access (e.g. a TEAM_MEMBER made project EDITOR)
 * or restrict (a PROJECT_MANAGER made project VIEWER on someone else's
 * project). ORG_ADMIN is never restricted by project roles.
 */

export type OrgRole = "ORG_ADMIN" | "PROJECT_MANAGER" | "TEAM_MEMBER" | "VIEWER";
export type ProjectRole = "OWNER" | "EDITOR" | "CONTRIBUTOR" | "VIEWER";

export type Permission =
  // organization-level
  | "org:manage_users"
  | "org:manage_library"
  | "org:manage_calendars"
  | "org:manage_templates"
  | "org:manage_ai"
  | "org:view_ai_usage"
  | "org:manage_branding"
  | "org:manage_settings"
  | "project:create"
  | "template:use"
  // project-level
  | "project:view"
  | "project:edit" // full edit of plan structure
  | "project:delete"
  | "project:baseline"
  | "project:manage_members"
  | "project:update_progress" // own assigned activities
  | "project:comment"
  | "project:export";

const ORG_PERMISSIONS: Record<OrgRole, ReadonlySet<Permission>> = {
  ORG_ADMIN: new Set<Permission>([
    "org:manage_users",
    "org:manage_library",
    "org:manage_calendars",
    "org:manage_templates",
    "org:manage_ai",
    "org:view_ai_usage",
    "org:manage_branding",
    "org:manage_settings",
    "project:create",
    "template:use",
    "project:view",
    "project:edit",
    "project:delete",
    "project:baseline",
    "project:manage_members",
    "project:update_progress",
    "project:comment",
    "project:export",
  ]),
  PROJECT_MANAGER: new Set<Permission>(["project:create", "template:use"]),
  TEAM_MEMBER: new Set<Permission>([]),
  VIEWER: new Set<Permission>([]),
};

/** What a project-level role grants on that project. */
const PROJECT_ROLE_PERMISSIONS: Record<ProjectRole, ReadonlySet<Permission>> = {
  OWNER: new Set<Permission>([
    "project:view",
    "project:edit",
    "project:delete",
    "project:baseline",
    "project:manage_members",
    "project:update_progress",
    "project:comment",
    "project:export",
  ]),
  EDITOR: new Set<Permission>([
    "project:view",
    "project:edit",
    "project:baseline",
    "project:update_progress",
    "project:comment",
    "project:export",
  ]),
  CONTRIBUTOR: new Set<Permission>([
    "project:view",
    "project:update_progress",
    "project:comment",
    "project:export",
  ]),
  VIEWER: new Set<Permission>(["project:view", "project:export"]),
};

/** Default project role implied by org role when no ProjectMember row exists. */
function impliedProjectRole(orgRole: OrgRole, isOwner: boolean): ProjectRole | null {
  if (isOwner) return "OWNER";
  switch (orgRole) {
    case "PROJECT_MANAGER":
      // PMs only get access to projects they own or are added to.
      return null;
    case "TEAM_MEMBER":
    case "VIEWER":
      return null; // must be an explicit ProjectMember
    default:
      return null;
  }
}

/** Org-level permission check (no project context). */
export function hasOrgPermission(role: OrgRole, permission: Permission): boolean {
  return ORG_PERMISSIONS[role].has(permission);
}

export interface ProjectAccessContext {
  orgRole: OrgRole;
  /** Role from the ProjectMember row, if the user has one. */
  projectRole?: ProjectRole | null;
  /** True when Project.ownerId === user.id. */
  isOwner?: boolean;
}

/** Effective project role for a user, or null if they have no access. */
export function effectiveProjectRole(ctx: ProjectAccessContext): ProjectRole | null {
  if (ctx.orgRole === "ORG_ADMIN") return "OWNER";
  const explicit = ctx.projectRole ?? null;
  const implied = impliedProjectRole(ctx.orgRole, !!ctx.isOwner);
  if (!explicit) return implied;
  // Org-level VIEWER can never be elevated above read-only on a project, even
  // by a project role: executives are read-only by definition.
  if (ctx.orgRole === "VIEWER") return "VIEWER";
  // The owner keeps OWNER regardless of a lower explicit row.
  if (implied === "OWNER") return "OWNER";
  return explicit;
}

/**
 * Whether a person can be given work on a project: only someone who can report progress on it. A Viewer (on the project,
 * or in the organization, whatever their project role) cannot, so work is never assigned to them (Phase 10, slice B2).
 */
export function canTakeWork(ctx: ProjectAccessContext): boolean {
  return hasProjectPermission(ctx, "project:update_progress");
}

/** Project-level permission check, honoring project-role overrides. */
export function hasProjectPermission(ctx: ProjectAccessContext, permission: Permission): boolean {
  if (ctx.orgRole === "ORG_ADMIN") return ORG_PERMISSIONS.ORG_ADMIN.has(permission);
  const role = effectiveProjectRole(ctx);
  if (!role) return false;
  return PROJECT_ROLE_PERMISSIONS[role].has(permission);
}

export class ForbiddenError extends Error {
  constructor(message = "Forbidden") {
    super(message);
    this.name = "ForbiddenError";
  }
}

export function assertOrgPermission(role: OrgRole, permission: Permission): void {
  if (!hasOrgPermission(role, permission)) throw new ForbiddenError(`Missing ${permission}`);
}

export function assertProjectPermission(ctx: ProjectAccessContext, permission: Permission): void {
  if (!hasProjectPermission(ctx, permission)) throw new ForbiddenError(`Missing ${permission}`);
}
