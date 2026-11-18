import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { useTranslations } from "next-intl";
import { useLabeller } from "@/i18n/labeller";
import { blockerText, warningText } from "@/lib/baseline/readiness-text";
import type { Blocker, ReadinessWarning } from "@/lib/baseline/readiness";

/** The wizard step where a blocker is fixed; the link's words are `tracking.readiness.fix`. */
const FIX_STEP: Partial<Record<Blocker["fixIn"], number>> = {
  plan: 3,
  timeline: 5,
  schedule: 6,
  raci: 7,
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
  const t = useTranslations("tracking.readiness");
  const L = useLabeller();
  if (blockers.length === 0) return null;
  return (
    <ul className="space-y-1" aria-label={t("thingsToFix")} data-testid="blocker-list">
      {blockers.map((b, i) => {
        const step = FIX_STEP[b.fixIn];
        return (
          <li
            key={`${b.kind}-${i}`}
            data-testid="blocker"
            data-kind={b.kind}
            className="flex items-start gap-2 rounded border border-red-300 bg-red-50 p-2 text-sm text-red-900 dark:bg-red-950 dark:text-red-100"
          >
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              {blockerText(b, L)}
              {wizard && step && (
                <>
                  {" "}
                  <Link className="underline" href={`/projects/${projectId}/wizard/${step}`}>
                    {t(`fix.${b.fixIn}`)}
                  </Link>
                </>
              )}
              {b.fixIn === "replan" && (
                <>
                  {" "}
                  <Link className="underline" href={`/projects/${projectId}/progress`}>
                    {t("reviewReplan")}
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

/** The wizard step a warning points to; the link's words are `tracking.readiness.open`. */
const WARNING_STEP: Record<ReadinessWarning["fixIn"], number> = {
  intake: 1,
  risks: 7,
  comms: 7,
  schedule: 5,
};

/** Things worth a look before baselining. They never stop it. */
export function WarningList({
  projectId,
  warnings,
  wizard,
}: {
  projectId: string;
  warnings: readonly ReadinessWarning[];
  wizard: boolean;
}) {
  const t = useTranslations("tracking.readiness");
  const L = useLabeller();
  if (warnings.length === 0) return null;
  return (
    <ul className="space-y-1" aria-label={t("worthALook")} data-testid="warning-list">
      {warnings.map((w) => {
        const step = WARNING_STEP[w.fixIn];
        return (
          <li
            key={w.kind}
            data-testid="warning"
            data-kind={w.kind}
            className="flex items-start gap-2 rounded border border-amber-300 bg-amber-50 p-2 text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-100"
          >
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              {warningText(w, L)}
              {wizard && (
                <>
                  {" "}
                  <Link className="underline" href={`/projects/${projectId}/wizard/${step}`}>
                    {t(`open.${w.fixIn}`)}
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
