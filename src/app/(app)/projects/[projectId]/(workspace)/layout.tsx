import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { enumLabel } from "@/i18n/enum-label";
import { requireActor } from "@/lib/auth/session";
import { ForbiddenError, hasOrgPermission } from "@/lib/auth/permissions";
import { getProject } from "@/server/projects";

import { Badge } from "@/components/ui/badge";
import { SaveAsTemplate } from "@/components/templates/save-as-template";
import { WorkspaceNav } from "@/components/tracking/workspace-nav";

/** The project workspace: a header and tabs (Dashboard, Gantt, Progress, History, Team). */
export default async function WorkspaceLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ projectId: string }>;
}) {
  const [{ projectId }, actor] = await Promise.all([params, requireActor()]);
  const project = await getProject(actor, projectId).catch((e) => {
    if (e instanceof ForbiddenError) notFound(); // foreign and missing projects look the same
    throw e;
  });
  const planning = project.status === "DRAFT" || project.status === "PLANNING";
  const t = await getTranslations("workspace");
  const te = await getTranslations("enums");
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <Link href="/dashboard" className="text-muted-foreground text-sm underline">
            {t("allProjects")}
          </Link>
          <h1 className="text-2xl font-semibold" data-testid="project-name">
            {project.name}
          </h1>
        </div>
        <div className="flex items-center gap-3">
          {hasOrgPermission(actor.role, "template:use") && (
            <SaveAsTemplate projectId={project.id} projectName={project.name} />
          )}
          {planning && (
            <Link
              href={`/projects/${project.id}/wizard/${project.wizardStep}`}
              className="text-sm underline"
            >
              {t("continuePlanning", { step: project.wizardStep })}
            </Link>
          )}
          <Badge variant="secondary" data-testid="project-status">
            {enumLabel(te, "projectStatus", project.status)}
          </Badge>
        </div>
      </div>
      <WorkspaceNav projectId={project.id} />
      {children}
    </section>
  );
}
