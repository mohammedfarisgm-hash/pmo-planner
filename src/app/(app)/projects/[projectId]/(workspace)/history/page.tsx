import { notFound } from "next/navigation";
import { requireActor } from "@/lib/auth/session";
import { ForbiddenError } from "@/lib/auth/permissions";
import { loadTracking } from "@/server/tracking";
import { loadBaselineReadiness } from "@/server/baseline";
import { BaselineHistory } from "@/components/tracking/baseline-history";

export default async function HistoryPage({ params }: { params: Promise<{ projectId: string }> }) {
  const [{ projectId }, actor] = await Promise.all([params, requireActor()]);
  const guard = (e: unknown): never => {
    if (e instanceof ForbiddenError) notFound();
    throw e;
  };
  const view = await loadTracking(actor, projectId).catch(guard);
  const canBaseline = view.canBaseline && view.baseline !== null;
  const readiness = canBaseline ? await loadBaselineReadiness(actor, projectId).catch(guard) : null;
  return (
    <BaselineHistory
      projectId={projectId}
      baselines={view.baselines}
      readiness={readiness}
      canBaseline={canBaseline}
    />
  );
}
