import "server-only";
import { prisma } from "@/lib/db/prisma";
import { forOrg } from "@/lib/db/tenant";
import { writeAudit } from "@/lib/audit/audit";
import type { Actor } from "@/server/accounts";
import { loadProjectAccess } from "@/server/projects";
import {
  callMeta,
  createProjectFromIntake,
  ctxFor,
  loadEditable,
  replacePlanWith,
  setWizardStep,
  type IntakeInput,
} from "@/server/wizard";
import { saveStakeholders } from "@/server/stakeholders";
import { fillRaciGaps, saveComms, saveRaci, saveRisks } from "@/server/governance";
import { alignGateRaci } from "@/server/gate-raci";
import { setGateApprover } from "@/server/schedule";
import { loadTemplateContent } from "@/server/templates";
import { instantiateTemplate } from "@/lib/templates/copy";
import { isBuiltInRef, builtInTypeOf } from "@/lib/templates/view";
import { tailorTemplate } from "@/lib/ai/capabilities/templates";
import { roleKey } from "@/lib/stakeholders/model";
import { PROJECT_MANAGER_NAME } from "@/lib/raci/model";
import type { ProviderId } from "@/lib/ai/types";

/**
 * "Start from template": fills a new project's plan, stakeholder roles, RACI, risks and communication plan from a template
 * (a built-in one, the person's own, or one shared with the organization).
 *
 * What it never does: write a date. The plan goes in with durations and links only; the scheduler then computes every
 * date for THIS project's calendar and start, and Step 5's event dates pin the Execute Days, the tear-down and the
 * "as late as possible" work again (`applyEvent`), adding or removing Execute Day activities for the event's length
 * (`syncExecutionActivities`). Roles carry no person: the Project Manager role is linked to the person starting the
 * project, every other role stays a role. Gate approvers are found again by role name; with no match the approver stays
 * empty and the baseline readiness check names the gate.
 *
 * Optional AI tailoring (`tailor`) can rename work, change durations, remove and add work, under the rules in
 * `applyTailoring`; with no provider the template is used as it is, and a misconfigured AI setting is an error.
 */
export interface ApplyOptions {
  tailor?: boolean;
  override?: { providerId: ProviderId; model?: string } | null;
  onProgress?: (m: string) => void;
  signal?: AbortSignal;
}

export interface ApplyResult {
  activities: number;
  stakeholders: number;
  risks: number;
  tailored: { source: "ai" | "template"; notes: string[]; notice: string | null } | null;
}

export async function applyTemplateToProject(
  actor: Actor,
  projectId: string,
  ref: string,
  opts: ApplyOptions = {}
): Promise<ApplyResult> {
  const project = await loadEditable(actor, projectId);
  // Template access (template:use, visibility, not archived) is decided here, not by the caller.
  const loaded = await loadTemplateContent(actor, ref);
  let content = loaded.content;
  let tailored: ApplyResult["tailored"] = null;
  if (opts.tailor) {
    opts.onProgress?.("Adapting the template to your project...");
    const { ai } = await ctxFor(project.id, actor.organizationId);
    const t = await tailorTemplate(ai, content, callMeta(actor, project.id, opts));
    content = t.content;
    tailored = { source: t.source, notes: t.notes, notice: t.notice?.message ?? null };
  }
  const drafts = instantiateTemplate(content);

  opts.onProgress?.("Saving the plan...");
  const ids = await replacePlanWith(actor, project.id, drafts.plan);

  // Stakeholder roles. The Project Manager role is the person starting the project; no other role is linked to anyone.
  if (drafts.stakeholders.length > 0) {
    const rows = drafts.stakeholders.map((s) => ({
      id: s.id,
      name: s.name,
      roleTitle: s.roleTitle,
      isExternal: s.isExternal,
      power: s.power,
      interest: s.interest,
      attitude: s.attitude,
      concerns: s.concerns,
      engagementStrategy: s.engagementStrategy,
      linkedUserId: roleKey(s.name) === roleKey(PROJECT_MANAGER_NAME) ? actor.userId : null,
      contactEmail: null,
    }));
    const saved = await saveStakeholders(actor, project.id, rows);
    // The register keeps the order it was given (explicit, increasing creation times).
    const dbStakeholder = new Map(drafts.stakeholders.map((s, i) => [s.id, saved[i].id]));
    const act = (id: string) => ids.activities.get(id);

    for (const [gateDraftId, stDraftId] of Object.entries(drafts.gateApprovers)) {
      const gate = act(gateDraftId);
      const st = dbStakeholder.get(stDraftId);
      if (gate && st) await setGateApprover(actor, project.id, gate, st);
    }
    if (drafts.raci.length > 0)
      await saveRaci(
        actor,
        project.id,
        drafts.raci
          .filter((c) => act(c.activityId) && dbStakeholder.get(c.stakeholderId))
          .map((c) => ({
            activityId: act(c.activityId)!,
            stakeholderId: dbStakeholder.get(c.stakeholderId)!,
            role: c.role,
          }))
      );
    // Work the template's RACI does not cover (added by tailoring, or a PMBOK item it lacked) gets the default roles.
    await fillRaciGaps(actor, project.id, "template");
    // A template's matrix may name another Accountable person for a gate than the approver found for it here.
    await alignGateRaci(actor, project.id, "template");
    if (drafts.comms.length > 0)
      await saveComms(
        actor,
        project.id,
        drafts.comms.map((c, i) => ({
          id: `new-c${i}`,
          stakeholderId: c.stakeholderId ? (dbStakeholder.get(c.stakeholderId) ?? null) : null,
          audienceLabel: c.audienceLabel,
          informationNeeded: c.informationNeeded,
          format: c.format,
          frequency: c.frequency,
          channel: c.channel,
          ownerRole: c.ownerRole,
          isRecurringMeeting: c.isRecurringMeeting,
        }))
      );
  }
  if (drafts.risks.length > 0)
    await saveRisks(
      actor,
      project.id,
      drafts.risks.map((r, i) => ({
        id: `new-r${i}`,
        title: r.title,
        description: r.description,
        category: r.category,
        cause: r.cause,
        likelihood: r.likelihood,
        impact: r.impact,
        strategy: r.strategy,
        mitigationActions: r.mitigationActions,
        ownerRole: r.ownerRole,
        status: "OPEN" as const,
        trigger: r.trigger,
        workstreamId: r.workstreamId ? (ids.workstreams.get(r.workstreamId) ?? null) : null,
        activityIds: r.activityIds
          .map((a) => ids.activities.get(a))
          .filter((v): v is string => !!v),
      }))
    );

  // The plan, stakeholders, RACI, risks and communication plan are in: Step 3 (review the work breakdown) is next.
  await setWizardStep(actor, project.id, 3);
  const db = forOrg(actor.organizationId);
  await db.templateUse.create({
    data: {
      organizationId: actor.organizationId,
      templateId: isBuiltInRef(ref) ? null : ref,
      builtIn: isBuiltInRef(ref) ? builtInTypeOf(ref) : null,
      projectId: project.id,
      usedById: actor.userId,
    },
  });
  await writeAudit({
    organizationId: actor.organizationId,
    userId: actor.userId,
    entityType: "TemplateApply",
    entityId: project.id,
    action: "CREATE",
    after: {
      template: ref,
      name: loaded.name,
      tailored: tailored ? tailored.source : false,
      tailoringNotes: tailored?.notes ?? null,
      activities: drafts.plan.activities.length,
      stakeholders: drafts.stakeholders.length,
      risks: drafts.risks.length,
    },
  });
  return {
    activities: drafts.plan.activities.length,
    stakeholders: drafts.stakeholders.length,
    risks: drafts.risks.length,
    tailored,
  };
}

export interface TemplateApplication {
  templateName: string;
  /** "ai": the model's changes were applied; "template": the template as it is (no provider, or every provider failed). */
  tailored: "ai" | "template" | null;
  notes: string[];
}

/**
 * How the project's plan came from a template, for Step 3: which template, and what the AI changed (or that it changed
 * nothing). Read from the audit entry written when the template was applied; null for a project that did not start from one.
 */
export async function loadTemplateApplication(
  actor: Actor,
  projectId: string
): Promise<TemplateApplication | null> {
  const { project } = await loadProjectAccess(actor, projectId);
  const row = await forOrg(actor.organizationId).auditLog.findFirst({
    where: { entityType: "TemplateApply", entityId: project.id },
    orderBy: { createdAt: "desc" },
    select: { after: true },
  });
  if (!row?.after || typeof row.after !== "object") return null;
  const a = row.after as { name?: unknown; tailored?: unknown; tailoringNotes?: unknown };
  return {
    templateName: typeof a.name === "string" ? a.name : "a template",
    tailored: a.tailored === "ai" || a.tailored === "template" ? a.tailored : null,
    notes: Array.isArray(a.tailoringNotes)
      ? a.tailoringNotes.filter((n): n is string => typeof n === "string")
      : [],
  };
}

/**
 * The whole of "Start from template": creates the project from the intake form, then fills it from the template. If the
 * template cannot be applied (it is archived, unreadable, a model setting is wrong), the half-made project is removed, so
 * a failed start leaves nothing behind.
 */
export async function createProjectFromTemplate(
  actor: Actor,
  intake: IntakeInput,
  ref: string,
  opts: ApplyOptions = {}
) {
  // Look at the template before creating anything: a template the person may not use fails here.
  await loadTemplateContent(actor, ref);
  const project = await createProjectFromIntake(actor, intake);
  try {
    const applied = await applyTemplateToProject(actor, project.id, ref, opts);
    return { project, applied };
  } catch (e) {
    await prisma.project.deleteMany({
      where: { id: project.id, organizationId: actor.organizationId },
    });
    throw e;
  }
}
