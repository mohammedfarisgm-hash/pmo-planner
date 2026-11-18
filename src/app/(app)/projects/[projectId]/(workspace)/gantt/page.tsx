import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireActor } from "@/lib/auth/session";
import { ForbiddenError } from "@/lib/auth/permissions";
import { loadTracking } from "@/server/tracking";
import { ProjectGantt } from "@/components/tracking/project-gantt";

export default async function GanttPage({ params }: { params: Promise<{ projectId: string }> }) {
  const [{ projectId }, actor] = await Promise.all([params, requireActor()]);
  const view = await loadTracking(actor, projectId).catch((e) => {
    if (e instanceof ForbiddenError) notFound();
    throw e;
  });
  if (!view.ready) {
    const t = await getTranslations("workspace");
    return (
      <p className="text-muted-foreground text-sm">{view.notReadyReason ?? t("noSchedule")}</p>
    );
  }
  return <ProjectGantt projectId={projectId} view={view} />;
}
