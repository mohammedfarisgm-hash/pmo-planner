import Link from "next/link";
import { useTranslations } from "next-intl";
import { Progress } from "@/components/ui/progress";
import { useWizardProjectName } from "./wizard-project";

/** The steps, by the key of their title in the messages (`wizard.shell.steps`). */
export const STEP_KEYS = [
  "intake",
  "clarify",
  "wbs",
  "stakeholders",
  "timeline",
  "schedule",
  "review",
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
  const t = useTranslations("wizard.shell");
  const projectName = useWizardProjectName();
  const pct = Math.round((step / STEP_KEYS.length) * 100);
  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          {/* The project's name once there is a project; "New project" on the new-project form. */}
          <h1 className="text-2xl font-semibold">{(projectId && projectName) || t("title")}</h1>
          <div className="text-muted-foreground text-sm" aria-live="polite">
            {saveSlot}
          </div>
        </div>
        <Progress value={pct} aria-label={t("stepOf", { step, total: STEP_KEYS.length })} />
        <ol className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {STEP_KEYS.map((key, i) => {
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
                {n}. {t(`steps.${key}`)}
              </span>
            );
            return (
              <li key={key} aria-current={current ? "step" : undefined}>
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
