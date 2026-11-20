import type {
  AICapability,
  AIProviderId,
  AuditAction,
  ChangeRequestStatus,
  DependencyType,
  OrgRole,
  ProjectRole,
  ProjectStatus,
  ScheduleBasis,
  TemplateVisibility,
} from "@prisma/client";

/**
 * Words for the database enums, for every screen. A value like `ORG_ADMIN` or `CONTRIBUTOR` is never shown to a
 * person: use `labelOf(MAP, value)` (or the maps directly). The maps are typed by the Prisma enums, so a new enum
 * value is a compile error until it has a label, and `tests/unit/labels.test.ts` checks every enum value at run time.
 * Pure; safe in client components (the Prisma import is type-only).
 */

export const ORG_ROLE_LABELS: Record<OrgRole, string> = {
  ORG_ADMIN: "Org Admin",
  PROJECT_MANAGER: "Project Manager",
  TEAM_MEMBER: "Team Member",
  VIEWER: "Viewer",
};

export const PROJECT_ROLE_LABELS: Record<ProjectRole, string> = {
  OWNER: "Owner",
  EDITOR: "Editor",
  CONTRIBUTOR: "Contributor",
  VIEWER: "Viewer",
};

export const PROJECT_STATUS_LABELS: Record<ProjectStatus, string> = {
  DRAFT: "Draft",
  PLANNING: "Planning",
  BASELINED: "Baselined",
  EXECUTING: "Executing",
  CLOSED: "Closed",
};

export const CHANGE_REQUEST_STATUS_LABELS: Record<ChangeRequestStatus, string> = {
  PENDING: "Pending",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  WITHDRAWN: "Withdrawn",
};

export const AI_CAPABILITY_LABELS: Record<AICapability, string> = {
  CLARIFYING_QUESTIONS: "Clarifying questions",
  GENERATE_WBS: "Generate the work breakdown",
  SUGGEST_STAKEHOLDERS: "Suggest stakeholders",
  GENERATE_RACI: "Generate the RACI matrix",
  GENERATE_RISKS: "Generate risks",
  GENERATE_COMM_PLAN: "Generate the communication plan",
  ESTIMATE_FEASIBILITY: "Estimate feasibility",
  REGENERATE_SECTION: "Regenerate a section",
  STATUS_SUMMARY: "Status summary",
  TAILOR_TEMPLATE: "Adapt a template to a project",
};

export const AI_PROVIDER_LABELS: Record<AIProviderId, string> = {
  ANTHROPIC: "Anthropic",
  OPENAI: "OpenAI",
  GEMINI: "Google Gemini",
  AZURE_OPENAI: "Azure OpenAI",
  BEDROCK: "AWS Bedrock",
  OPENROUTER: "OpenRouter",
  OLLAMA: "Ollama / OpenAI-compatible",
  MOCK: "Mock (development)",
};

export const DEPENDENCY_TYPE_LABELS: Record<DependencyType, string> = {
  FS: "Finish to start",
  SS: "Start to start",
  FF: "Finish to finish",
  SF: "Start to finish",
};

export const SCHEDULE_BASIS_LABELS: Record<ScheduleBasis, string> = {
  MOST_LIKELY: "Most likely",
  PERT: "PERT estimate",
};

export const TEMPLATE_VISIBILITY_LABELS: Record<TemplateVisibility, string> = {
  PRIVATE: "Private",
  ORG_SHARED: "Shared with the organization",
  BUILT_IN: "Built in",
};

export const AUDIT_ACTION_LABELS: Record<AuditAction, string> = {
  CREATE: "Created",
  UPDATE: "Updated",
  DELETE: "Deleted",
};

/** "ORG_ADMIN" -> "Org admin": the last resort for a value that has no entry in a label map. */
export function humanize(value: string): string {
  const words = value.replace(/[_-]+/g, " ").trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The label for an enum value; an unknown value (an older row, a new enum value) is humanized, never shown raw. */
export function labelOf(map: Readonly<Record<string, string>>, value: string): string {
  return map[value] ?? humanize(value);
}

/**
 * The choices of a provider select: each provider under the name the screens use for it, never its database value
 * (the default / fallback selects of the AI settings page once listed "OLLAMA" and "AZURE OPENAI").
 */
export function providerOptions(ids: readonly string[]): { id: string; label: string }[] {
  return ids.map((id) => ({ id, label: labelOf(AI_PROVIDER_LABELS, id) }));
}
