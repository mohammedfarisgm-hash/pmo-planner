import {
  PROJECT_SCALE_LABELS,
  PROJECT_TYPE_LABELS,
  isProjectType,
  type ProjectScaleName,
} from "@/lib/plan/project-types";
import type { Plan } from "@/lib/plan/types";

/** Everything the model may see about a project. Contains no secrets and no other tenant's data. */
export interface ProjectContext {
  name: string;
  description: string;
  type: string;
  customType: string | null;
  department: string | null;
  budget: { amount: number; currency: string } | null;
  scale: string;
  teamSize: number | null;
  constraints: string | null;
  knownDeliverables: string | null;
  userPosition: string;
  clarifications: { question: string; answer: string }[];
  /** Working calendar summary (the AI is told this only so durations are sensible; it never computes dates). */
  calendar?: { workingDays: string; note: string };
  /** The organization's stakeholder library, offered first to the stakeholder capability. */
  stakeholderLibrary?: { role: string; external: boolean; concerns: string | null }[];
  /** Score (1-5) from which power or interest counts as high (the org's threshold). */
  highThreshold?: number;
}

export interface ProjectLike {
  name: string;
  description: string;
  type: string;
  customType: string | null;
  departmentUnit: string | null;
  budgetAmount: { toString(): string } | number | null;
  currency: string;
  scale: ProjectScaleName | string;
  teamSize: number | null;
  constraints: string | null;
  deliverables: string | null;
  pmPosition: string;
}

export function buildContext(
  project: ProjectLike,
  answers: { question: string; answer: string | null; skipped: boolean }[],
  extra: Pick<ProjectContext, "stakeholderLibrary" | "highThreshold"> = {}
): ProjectContext {
  const amount = project.budgetAmount == null ? null : Number(project.budgetAmount.toString());
  return {
    name: project.name,
    description: project.description,
    type: isProjectType(project.type) ? PROJECT_TYPE_LABELS[project.type] : project.type,
    customType: project.customType,
    department: project.departmentUnit,
    budget:
      amount != null && Number.isFinite(amount) ? { amount, currency: project.currency } : null,
    scale: PROJECT_SCALE_LABELS[project.scale as ProjectScaleName] ?? project.scale,
    teamSize: project.teamSize,
    constraints: project.constraints,
    knownDeliverables: project.deliverables,
    userPosition: project.pmPosition,
    clarifications: answers
      .filter((a) => !a.skipped && a.answer && a.answer.trim())
      .map((a) => ({ question: a.question, answer: a.answer!.trim() })),
    calendar: {
      workingDays: "Sunday to Thursday (Friday and Saturday are the weekend)",
      note: "Durations are in working days.",
    },
    ...extra,
  };
}

/** Compact, key-addressed view of an existing plan for regeneration prompts. */
export function planForPrompt(plan: Plan): { plan: unknown; keyToId: Map<string, string> } {
  const keyToId = new Map<string, string>();
  const keyOf = new Map<string, string>();
  plan.activities.forEach((a, i) => {
    const key = `e${i + 1}`;
    keyOf.set(a.id, key);
    keyToId.set(key, a.id);
  });
  return {
    keyToId,
    plan: {
      workstreams: plan.workstreams.map((w) => ({
        name: w.name,
        activities: plan.activities
          .filter((a) => a.workstreamId === w.id)
          .map((a) => ({
            key: keyOf.get(a.id),
            wbs: a.wbsCode,
            name: a.name,
            parentKey: a.parentId ? keyOf.get(a.parentId) : null,
            processGroup: a.processGroup,
            durationM: a.durationM,
            milestone: a.isMilestone,
            dependsOn: a.dependencies.map((d) => ({
              key: keyOf.get(d.predecessorId),
              type: d.type,
              lagDays: d.lagDays,
            })),
          })),
      })),
    },
  };
}
