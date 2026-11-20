import { notFound } from "next/navigation";
import { requireActor } from "@/lib/auth/session";
import { ForbiddenError } from "@/lib/auth/permissions";
import { getProject } from "@/server/projects";
import { WizardProjectProvider } from "@/components/wizard/wizard-project";

/**
 * Every step of the wizard of a project that exists: the project's name for the wizard's heading (it said "New project" on
 * every step: Phase 10, slice B2). This layout belongs to the step, so it is made again for each step and a name changed
 * on Step 1 is the heading of Step 2.
 */
export default async function WizardStepLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ projectId: string; step: string }>;
}) {
  const [{ projectId }, actor] = await Promise.all([params, requireActor()]);
  const project = await getProject(actor, projectId).catch((e) => {
    if (e instanceof ForbiddenError) notFound(); // foreign and missing projects look the same
    throw e;
  });
  return <WizardProjectProvider name={project.name}>{children}</WizardProjectProvider>;
}
