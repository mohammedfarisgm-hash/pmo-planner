import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { prisma } from "@/lib/db/prisma";
import { requireActor } from "@/lib/auth/session";
import { ForbiddenError } from "@/lib/auth/permissions";
import { IntakeForm } from "@/components/wizard/intake-form";
import { QuestionsStep } from "@/components/wizard/questions-step";
import { WbsEditor } from "@/components/wizard/wbs-editor";
import { WizardShell, STEP_TITLES } from "@/components/wizard/wizard-shell";
import { loadPlan, loadWizard, WIZARD_STEPS } from "@/server/wizard";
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
    return (
      <WbsEditor
        key={plan.activities.length === 0 ? "empty" : "loaded"}
        projectId={project.id}
        initialPlan={plan}
        reached={project.wizardStep}
        canEdit={editable}
      />
    );
  }

  // Steps 4-7 arrive in later phases; the shell and navigation already exist.
  return (
    <WizardShell projectId={project.id} step={step} reached={project.wizardStep}>
      <div className="max-w-xl space-y-4">
        <h2 className="text-xl font-semibold">{STEP_TITLES[step - 1]}</h2>
        <p className="text-muted-foreground">
          This step is built in a later phase. Your work breakdown is saved and you can return to it
          at any time.
        </p>
        <Link href={`/projects/${project.id}/wizard/3`} className="underline">
          Back to work breakdown
        </Link>
      </div>
    </WizardShell>
  );
}
