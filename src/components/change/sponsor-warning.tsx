"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle } from "lucide-react";
import { addSponsorAsViewerAction } from "@/app/(app)/projects/change-actions";
import { Button } from "@/components/ui/button";
import type { SponsorAccessWarning } from "@/lib/change/view-types";

/**
 * The Project Sponsor stakeholder is linked to a user who is not on the project, so that person cannot open
 * it, see a change request or approve one. The PM can add them as a Viewer in one click.
 */
export function SponsorWarning({
  projectId,
  warning,
}: {
  projectId: string;
  warning: SponsorAccessWarning;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const names = warning.users.map((u) => u.name).join(", ");
  return (
    <div
      role="alert"
      className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100"
      data-testid="sponsor-warning"
    >
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
        <p>
          {names} {warning.users.length === 1 ? "is" : "are"} linked to the Project Sponsor but{" "}
          {warning.users.length === 1 ? "is" : "are"} not on this project, so{" "}
          {warning.users.length === 1 ? "they cannot" : "they cannot"} see or approve change
          requests.
        </p>
      </div>
      {warning.canFix ? (
        <Button
          type="button"
          size="sm"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError(null);
            const r = await addSponsorAsViewerAction(projectId);
            setBusy(false);
            if (!r.ok) return setError(r.error ?? "Could not add them.");
            router.refresh();
          }}
        >
          Add sponsor as Viewer
        </Button>
      ) : (
        <p className="text-xs">
          Ask the project owner or an Org Admin to add them on the Team tab.
        </p>
      )}
      {error && (
        <p role="alert" className="text-red-700 dark:text-red-300">
          {error}
        </p>
      )}
    </div>
  );
}
