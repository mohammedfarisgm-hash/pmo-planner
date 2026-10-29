import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import type { Blocker } from "@/lib/baseline/readiness";

const FIX_STEP: Partial<Record<Blocker["fixIn"], { step: number; label: string }>> = {
  plan: { step: 3, label: "Fix in the work breakdown" },
  timeline: { step: 5, label: "Fix in the timeline" },
  schedule: { step: 6, label: "Fix in the schedule" },
  raci: { step: 7, label: "Fix in the RACI matrix" },
};

/**
 * What stops the baseline, one line each, with where to fix it. In the wizard the fix is a link; for a
 * re-baseline (the wizard is closed by then) the text alone says what to do.
 */
export function BlockerList({
  projectId,
  blockers,
  wizard,
}: {
  projectId: string;
  blockers: readonly Blocker[];
  wizard: boolean;
}) {
  if (blockers.length === 0) return null;
  return (
    <ul className="space-y-1" aria-label="Things to fix" data-testid="blocker-list">
      {blockers.map((b, i) => {
        const fix = FIX_STEP[b.fixIn];
        return (
          <li
            key={`${b.kind}-${i}`}
            data-testid="blocker"
            data-kind={b.kind}
            className="flex items-start gap-2 rounded border border-red-300 bg-red-50 p-2 text-sm text-red-900 dark:bg-red-950 dark:text-red-100"
          >
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              {b.message}
              {wizard && fix && (
                <>
                  {" "}
                  <Link className="underline" href={`/projects/${projectId}/wizard/${fix.step}`}>
                    {fix.label}
                  </Link>
                </>
              )}
              {b.fixIn === "replan" && (
                <>
                  {" "}
                  <Link className="underline" href={`/projects/${projectId}/progress`}>
                    Review the re-plan
                  </Link>
                </>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
