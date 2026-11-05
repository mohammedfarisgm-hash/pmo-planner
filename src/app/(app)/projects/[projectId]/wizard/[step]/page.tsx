import { notFound, redirect } from "next/navigation";
import { prisma } from "@/lib/db/prisma";
import { requireActor } from "@/lib/auth/session";
import { ForbiddenError } from "@/lib/auth/permissions";
import { IntakeForm } from "@/components/wizard/intake-form";
import { QuestionsStep } from "@/components/wizard/questions-step";
import { WbsEditor } from "@/components/wizard/wbs-editor";
import { TemplateApplied } from "@/components/wizard/template-applied";
import { loadTemplateApplication } from "@/server/template-apply";
import { StakeholdersStep } from "@/components/wizard/stakeholders-step";
import { TimelineStep } from "@/components/wizard/timeline-step";
import { ScheduleStep } from "@/components/wizard/schedule-step";
import { ReviewStep } from "@/components/wizard/review-step";
import { loadPlan, loadWizard, WIZARD_STEPS } from "@/server/wizard";
import { loadStakeholders } from "@/server/stakeholders";
import { computeScheduleView, loadTimeline } from "@/server/schedule";
import { loadComms, loadRaci, loadRisks } from "@/server/governance";
import { loadBaselineReadiness } from "@/server/baseline";
import type { ProjectScaleName, ProjectType } from "@/lib/plan/project-types";

export default async function WizardStepPage({
  params,
}: PageProps<"/projects/[projectId]/wizard/[step]">) {
  const { projectId, step: stepParam } = await params;
  const step = Number(stepParam);
  if (!Number.isInteger(step) || step < 1 || step > WIZARD_STEPS) notFound();
  const actor = await requireActor();

  let wiz;
  try {
    wiz = await loadWizard(actor, projectId);
  } catch (e) {
    if (e instanceof ForbiddenError) notFound(); // foreign and missing projects look identical
    throw e;
  }
  const { project, answers, canEdit } = wiz;
  const editable = canEdit && (project.status === "DRAFT" || project.status === "PLANNING");
  // Don't let the URL skip ahead of what has been completed.
  if (step > project.wizardStep) redirect(`/projects/${projectId}/wizard/${project.wizardStep}`);

  if (step === 1) {
    const org = await prisma.organization.findUniqueOrThrow({
      where: { id: actor.organizationId },
      select: { defaultCurrency: true },
    });
    return (
      <IntakeForm
        projectId={project.id}
        reached={project.wizardStep}
        canEdit={editable}
        defaultCurrency={org.defaultCurrency}
        initial={{
          name: project.name,
          description: project.description,
          type: project.type as ProjectType,
          customType: project.customType ?? "",
          departmentUnit: project.departmentUnit ?? "",
          budgetAmount: project.budgetAmount != null ? String(project.budgetAmount) : "",
          currency: project.currency,
          scale: project.scale as ProjectScaleName,
          teamSize: project.teamSize != null ? String(project.teamSize) : "",
          constraints: project.constraints ?? "",
          deliverables: project.deliverables ?? "",
          pmPosition: (project.pmPosition as never) ?? "Project Manager",
        }}
      />
    );
  }
  if (step === 2) {
    return (
      <QuestionsStep
        key={answers.map((a) => a.id).join(",")}
        projectId={project.id}
        reached={project.wizardStep}
        canEdit={editable}
        initial={answers.map((a) => ({
          id: a.id,
          question: a.question,
          rationale: a.rationale,
          options: Array.isArray(a.options) ? (a.options as string[]) : null,
          answer: a.answer,
          skipped: a.skipped,
        }))}
      />
    );
  }
  if (step === 3) {
    const plan = await loadPlan(actor, projectId);
    const applied = await loadTemplateApplication(actor, projectId);
    return (
      <WbsEditor
        key={plan.activities.length === 0 ? "empty" : "loaded"}
        banner={applied && <TemplateApplied applied={applied} />}
        projectId={project.id}
        initialPlan={plan}
        reached={project.wizardStep}
        canEdit={editable}
      />
    );
  }

  if (step === 4) {
    const reg = await loadStakeholders(actor, projectId);
    return (
      <StakeholdersStep
        // A suggestion run refreshes the page; a new key remounts the editor with the new register.
        key={reg.rows.map((r) => r.id).join(",") || "empty"}
        projectId={project.id}
        initial={reg.rows}
        users={reg.users}
        threshold={reg.threshold}
        missingOwnerRoles={reg.missingOwnerRoles}
        reached={project.wizardStep}
        canEdit={editable}
      />
    );
  }

  if (step === 5) {
    const timeline = await loadTimeline(actor, projectId);
    return (
      <TimelineStep
        // A blackout added or removed refreshes the page; a new key remounts the form with fresh data.
        key={timeline.projectBlackouts.map((b) => b.id).join(",") || "none"}
        projectId={project.id}
        initial={{ ...timeline, canEdit: timeline.canEdit && editable }}
        reached={project.wizardStep}
      />
    );
  }
  if (step === 6) {
    const view = await computeScheduleView(actor, projectId);
    return (
      <ScheduleStep
        projectId={project.id}
        initial={{ ...view, canEdit: view.canEdit && editable }}
        reached={project.wizardStep}
      />
    );
  }

  const [raci, risks, comms, readiness] = await Promise.all([
    loadRaci(actor, projectId),
    loadRisks(actor, projectId),
    loadComms(actor, projectId),
    loadBaselineReadiness(actor, projectId),
  ]);
  return (
    <ReviewStep
      projectId={project.id}
      reached={project.wizardStep}
      canEdit={raci.canEdit && editable}
      data={{
        // Generating refreshes the page; a changed key remounts that tab alone (the chosen tab stays).
        keys: {
          raci: [
            raci.cells.length,
            raci.cells.reduce(
              (n, c) => n + c.role.charCodeAt(0) + c.activityId.charCodeAt(c.activityId.length - 1),
              0
            ),
            raci.stakeholders.length,
          ].join("|"),
          risks: risks.rows.map((r) => r.id).join(","),
          comms: comms.rows.map((r) => r.id).join(","),
        },
        raci: {
          activities: raci.activities,
          stakeholders: raci.stakeholders,
          cells: raci.cells,
          violationCount: raci.violations.length,
        },
        risks: { rows: risks.rows, workstreams: risks.workstreams, activities: risks.activities },
        comms: {
          rows: comms.rows,
          stakeholders: comms.stakeholders,
          meetings: comms.meetings,
          hasTimeline: comms.hasTimeline,
        },
        readiness,
      }}
    />
  );
}
