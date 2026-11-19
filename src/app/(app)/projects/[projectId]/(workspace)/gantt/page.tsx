import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { localeOfTag } from "@/i18n/config";
import { labeller } from "@/lib/exports/lang";
import { screenText } from "@/lib/screen-text";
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
      <p className="text-muted-foreground text-sm">
        {view.notReadyReason
          ? screenText(view.notReadyReason, labeller(localeOfTag(await getLocale())))
          : t("noSchedule")}
      </p>
    );
  }
  return <ProjectGantt projectId={projectId} view={view} />;
}
