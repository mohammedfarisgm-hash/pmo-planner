import Link from "next/link";
import { Progress } from "@/components/ui/progress";

export const STEP_TITLES = [
  "Intake",
  "Clarify",
  "Work breakdown",
  "Stakeholders",
  "Timeline",
  "Schedule",
  "Review",
] as const;

/**
 * Progress bar + step list. Steps up to the project's high-water mark are
 * links (resume anywhere you've already been); later steps are inert.
 */
export function WizardShell({
  projectId,
  step,
  reached,
  saveSlot,
  children,
}: {
  projectId: string | null;
  step: number;
  reached: number;
  saveSlot?: React.ReactNode;
  children: React.ReactNode;
}) {
  const pct = Math.round((step / STEP_TITLES.length) * 100);
  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-semibold">New project</h1>
          <div className="text-muted-foreground text-sm" aria-live="polite">
            {saveSlot}
          </div>
        </div>
        <Progress value={pct} aria-label={`Step ${step} of ${STEP_TITLES.length}`} />
        <ol className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {STEP_TITLES.map((title, i) => {
            const n = i + 1;
            const current = n === step;
            const label = (
              <span
                className={
                  current
                    ? "font-semibold"
                    : n <= reached
                      ? "underline-offset-4 hover:underline"
                      : "text-muted-foreground"
                }
              >
                {n}. {title}
              </span>
            );
            return (
              <li key={title} aria-current={current ? "step" : undefined}>
                {projectId && n <= reached && !current ? (
                  <Link href={`/projects/${projectId}/wizard/${n}`}>{label}</Link>
                ) : (
                  label
                )}
              </li>
            );
          })}
        </ol>
      </div>
      {children}
    </div>
  );
}
