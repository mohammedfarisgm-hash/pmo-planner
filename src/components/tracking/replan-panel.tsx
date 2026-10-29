"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { confirmReplanAction } from "@/app/(app)/projects/tracking-actions";
import { Button } from "@/components/ui/button";
import type { ReplanView } from "@/lib/progress/view-types";
import { ChangeList, ConflictList } from "./change-list";

/**
 * Auto re-planning. What has really happened (progress, a later "today") moves the schedule; the new
 * dates are shown against the accepted plan and only take effect when the user accepts them. The
 * baseline is never touched.
 */
export function ReplanPanel({
  projectId,
  replan,
  canEdit,
}: {
  projectId: string;
  replan: ReplanView | null;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!replan || (replan.changes.length === 0 && replan.conflicts.length === 0)) return null;
  const confirm = async () => {
    setBusy(true);
    setError(null);
    const r = await confirmReplanAction(projectId, replan.hash);
    setBusy(false);
    if (!r.ok) setError(r.error ?? "Could not update the plan.");
    else router.refresh();
  };
  return (
    <section
      aria-labelledby="replan-h"
      className="space-y-3 rounded-md border border-amber-300 p-4"
      data-testid="replan-panel"
    >
      <h2 id="replan-h" className="text-lg font-semibold">
        {replan.changes.length > 0
          ? `The plan needs updating: ${replan.changes.length} activit${replan.changes.length === 1 ? "y has" : "ies have"} moved`
          : "Schedule warnings"}
      </h2>
      <p className="text-muted-foreground text-sm">
        Work done (and work not yet started) has changed what the schedule looks like. Review the
        new dates, then accept them. The baseline stays exactly as it was.
      </p>
      <ConflictList conflicts={replan.conflicts} />
      <ChangeList changes={replan.changes} />
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      {canEdit && replan.changes.length > 0 && (
        <Button type="button" onClick={() => void confirm()} disabled={busy}>
          Accept the new plan
        </Button>
      )}
    </section>
  );
}
