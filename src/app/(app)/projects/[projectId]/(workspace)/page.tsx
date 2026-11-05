import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle } from "lucide-react";
import { requireActor } from "@/lib/auth/session";
import { ForbiddenError } from "@/lib/auth/permissions";
import { loadTracking } from "@/server/tracking";
import { ChangeList } from "@/components/tracking/change-list";
import {
  PREPARATION_COUNT_EXPLAINED,
  contingencyShortText,
  eventAtRiskText,
  preparationCountText,
} from "@/lib/progress/feasibility-text";
import { DUE_WINDOW_EMPTY, DUE_WINDOW_LABEL, noRisksText } from "@/lib/progress/metrics";
import { PercentBar, RagBadge, StatusBadge, fmtDay } from "@/components/tracking/format";
import type { TrackedRow, TrackingView } from "@/lib/progress/view-types";

function RowList({
  rows,
  empty,
  testId,
  projectId,
}: {
  rows: TrackedRow[];
  empty: string;
  testId: string;
  projectId: string;
}) {
  if (rows.length === 0) return <p className="text-muted-foreground text-sm">{empty}</p>;
  return (
    <ul className="divide-y rounded-md border text-sm" data-testid={testId}>
      {rows.slice(0, 8).map((r) => (
        <li key={r.id} className="flex items-center justify-between gap-3 p-2">
          <span>
            <span className="text-muted-foreground mr-1 tabular-nums">{r.code}</span>
            {r.name}
            {r.assigneeName && <span className="text-muted-foreground"> ({r.assigneeName})</span>}
          </span>
          <span className="flex items-center gap-2 whitespace-nowrap">
            {fmtDay(r.plannedFinish)}
            <StatusBadge status={r.status} />
          </span>
        </li>
      ))}
      {rows.length > 8 && (
        <li className="p-2 text-xs">
          and {rows.length - 8} more.{" "}
          <Link className="underline" href={`/projects/${projectId}/progress`}>
            See them in Progress
          </Link>
        </li>
      )}
    </ul>
  );
}

function Stat({
  label,
  children,
  testId,
}: {
  label: string;
  children: React.ReactNode;
  testId?: string;
}) {
  return (
    <div className="rounded-md border p-3" data-testid={testId}>
      <div className="text-muted-foreground text-xs">{label}</div>
      <div className="mt-1 text-lg font-semibold">{children}</div>
    </div>
  );
}

function Dashboard({ view }: { view: TrackingView }) {
  const m = view.metrics;
  const slip = m.finishVarianceDays;
  return (
    <div className="space-y-6">
      {m.fixedDate && m.eventAtRiskDays > 0 && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-900 dark:bg-red-950 dark:text-red-100"
          data-testid="event-at-risk"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <strong>{eventAtRiskText(m.eventAtRiskDays)}</strong>
        </div>
      )}
      {m.fixedDate && m.contingencyShort && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100"
          data-testid="contingency-warning"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <strong>{contingencyShortText(m.contingencyShort)}</strong>
        </div>
      )}
      {m.fixedDate && m.preparation && (
        <p className="text-muted-foreground text-sm" data-testid="preparation-count">
          <strong className="text-foreground">{preparationCountText(m.preparation)}</strong>{" "}
          {PREPARATION_COUNT_EXPLAINED} Counted from today, {fmtDay(view.today)}.
        </p>
      )}
      {!m.fixedDate && view.metrics.forecastFits === false && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-900 dark:bg-red-950 dark:text-red-100"
          data-testid="feasibility-warning"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            <strong>The forecast finish is after the requested finish.</strong> The plan is forecast
            to finish on {fmtDay(m.forecastFinish)}; the requested finish is{" "}
            {fmtDay(m.requestedFinish)}.
          </span>
        </div>
      )}
      {view.replan && view.replan.changes.length > 0 && (
        <div className="rounded-md border border-amber-300 p-3 text-sm" data-testid="replan-banner">
          <strong>
            {view.replan.changes.length} activit
            {view.replan.changes.length === 1 ? "y has" : "ies have"} moved
          </strong>{" "}
          since the plan was last accepted.{" "}
          <Link className="underline" href={`/projects/${view.projectId}/progress`}>
            Review and accept the new plan
          </Link>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Schedule health" testId="stat-rag">
          <RagBadge rag={m.rag} />
        </Stat>
        <Stat label="Complete" testId="stat-complete">
          {m.overallPercent}%
        </Stat>
        <Stat label="Schedule Performance Index" testId="stat-spi">
          {m.spi === null ? "n/a" : m.spi.toFixed(2)}
        </Stat>
        <Stat label="Forecast finish" testId="stat-forecast">
          <span className="text-base">{fmtDay(m.forecastFinish)}</span>
        </Stat>
      </div>
      {m.ragReasons.length > 0 && (
        <ul className="list-disc pl-5 text-sm" aria-label="Why the status is not green">
          {m.ragReasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      )}
      <dl className="grid gap-x-8 gap-y-1 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-muted-foreground inline">Baseline finish: </dt>
          <dd className="inline" data-testid="baseline-finish">
            {fmtDay(m.baselineFinish)}
            {view.baseline ? ` (version ${view.baseline.version})` : ""}
          </dd>
        </div>
        {!m.fixedDate && (
          <div>
            <dt className="text-muted-foreground inline">Requested finish: </dt>
            <dd className="inline">{fmtDay(m.requestedFinish)}</dd>
          </div>
        )}
        <div>
          <dt className="text-muted-foreground inline">Against baseline: </dt>
          <dd className="inline" data-testid="finish-variance">
            {slip === null
              ? "n/a"
              : slip === 0
                ? "on the baseline finish"
                : `${Math.abs(slip)} working day${Math.abs(slip) === 1 ? "" : "s"} ${slip > 0 ? "later" : "earlier"}`}
          </dd>
        </div>
      </dl>

      <section aria-labelledby="streams-h" className="space-y-2">
        <h2 id="streams-h" className="text-lg font-semibold">
          Progress by workstream
        </h2>
        <ul className="space-y-2" data-testid="stream-progress">
          {view.workstreams.map((w) => (
            <li key={w.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span>{w.name}</span>
              <PercentBar value={w.percentComplete} label={`${w.name} complete`} />
            </li>
          ))}
        </ul>
      </section>

      <div className="grid gap-6 md:grid-cols-2">
        <section aria-labelledby="up-h" className="space-y-2">
          <h2 id="up-h" className="text-lg font-semibold">
            Upcoming milestones and gates
          </h2>
          <RowList
            rows={view.upcomingMilestones}
            empty="No milestones are coming up."
            testId="upcoming"
            projectId={view.projectId}
          />
        </section>
        <section aria-labelledby="over-h" className="space-y-2">
          <h2 id="over-h" className="text-lg font-semibold">
            Overdue ({view.overdue.length})
          </h2>
          <RowList
            rows={view.overdue}
            empty="Nothing is overdue."
            testId="overdue"
            projectId={view.projectId}
          />
        </section>
        <section aria-labelledby="week-h" className="space-y-2">
          <h2 id="week-h" className="text-lg font-semibold">
            {DUE_WINDOW_LABEL} ({view.dueThisWeek.length})
          </h2>
          <RowList
            rows={view.dueThisWeek}
            empty={DUE_WINDOW_EMPTY}
            testId="due-week"
            projectId={view.projectId}
          />
        </section>
        <section aria-labelledby="risk-h" className="space-y-2">
          <h2 id="risk-h" className="text-lg font-semibold">
            Top risks
          </h2>
          {view.topRisks.length === 0 ? (
            <p className="text-muted-foreground text-sm" data-testid="no-risks">
              {noRisksText(view.riskCount)}
            </p>
          ) : (
            <ul className="divide-y rounded-md border text-sm" data-testid="top-risks">
              {view.topRisks.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3 p-2">
                  <span>{r.title}</span>
                  <span className="whitespace-nowrap">
                    Score {r.score} ({r.likelihood} x {r.impact})
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {view.replan && view.replan.changes.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm underline">
            What would change in the plan
          </summary>
          <div className="mt-2">
            <ChangeList changes={view.replan.changes} limit={10} />
          </div>
        </details>
      )}
    </div>
  );
}

export default async function WorkspaceDashboardPage({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const [{ projectId }, actor] = await Promise.all([params, requireActor()]);
  const view = await loadTracking(actor, projectId).catch((e) => {
    if (e instanceof ForbiddenError) notFound();
    throw e;
  });
  if (view.projectStatus === "DRAFT" || view.projectStatus === "PLANNING")
    return (
      <div className="space-y-2" data-testid="not-baselined">
        <p>
          This project does not have a baseline yet, so there is nothing to track. Finish the plan
          and use <strong>Approve &amp; Baseline</strong> in the last step of the wizard.
        </p>
        <Link href={`/projects/${projectId}/wizard/7`} className="underline">
          Go to the last wizard step
        </Link>
      </div>
    );
  return <Dashboard view={view} />;
}
