import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { getTranslations } from "next-intl/server";
import { useLabeller } from "@/i18n/labeller";
import { countOf } from "@/lib/exports/lang";
import { AlertTriangle } from "lucide-react";
import { requireActor } from "@/lib/auth/session";
import { forReader } from "@/server/reader-language";
import { ForbiddenError } from "@/lib/auth/permissions";
import { loadTracking } from "@/server/tracking";
import { ChangeList } from "@/components/tracking/change-list";
import {
  contingencyShortText,
  eventAtRiskText,
  preparationCountText,
  preparationExplained,
} from "@/lib/progress/feasibility-text";
import { bufferText } from "@/lib/progress/buffer";
import { DUE_WINDOW_DAYS, ragReasonsIn } from "@/lib/progress/metrics";
import { PercentBar, RagBadge, StatusBadge, fmtDay } from "@/components/tracking/format";
import type { TrackedRow, TrackingView } from "@/lib/progress/view-types";

const strong = (chunks: ReactNode) => <strong>{chunks}</strong>;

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
  const t = useTranslations("workspace.dashboard");
  const tag = useLocale();
  if (rows.length === 0) return <p className="text-muted-foreground text-sm">{empty}</p>;
  return (
    <ul className="divide-y rounded-md border text-sm" data-testid={testId}>
      {rows.slice(0, 8).map((r) => (
        <li key={r.id} className="flex items-center justify-between gap-3 p-2">
          <span>
            <span className="text-muted-foreground me-1 tabular-nums">{r.code}</span>
            {r.name}
            {r.assigneeName && <span className="text-muted-foreground"> ({r.assigneeName})</span>}
          </span>
          <span className="flex items-center gap-2 whitespace-nowrap">
            {fmtDay(r.plannedFinish, tag)}
            <StatusBadge status={r.status} />
          </span>
        </li>
      ))}
      {rows.length > 8 && (
        <li className="p-2 text-xs">
          {t("more", { n: rows.length - 8 })}{" "}
          <Link className="underline" href={`/projects/${projectId}/progress`}>
            {t("seeInProgress")}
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
  const t = useTranslations("workspace.dashboard");
  const tw = useTranslations("workspace");
  const tm = useTranslations("myTasks");
  const L = useLabeller();
  const tag = useLocale();
  const reasons = ragReasonsIn(m, L);
  return (
    <div className="space-y-6">
      {m.fixedDate && m.eventAtRiskDays > 0 && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-900 dark:bg-red-950 dark:text-red-100"
          data-testid="event-at-risk"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <strong>{eventAtRiskText(m.eventAtRiskDays, L)}</strong>
        </div>
      )}
      {m.fixedDate && m.contingencyShort && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100"
          data-testid="contingency-warning"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <strong>{contingencyShortText(m.contingencyShort, L)}</strong>
        </div>
      )}
      {m.fixedDate && m.preparation && (
        <p className="text-muted-foreground text-sm" data-testid="preparation-count">
          <strong className="text-foreground">{preparationCountText(m.preparation, L)}</strong>{" "}
          {preparationExplained(L)} {t("countedFromToday", { date: fmtDay(view.today, tag) })}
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
            {t.rich("forecastAfterRequested", {
              forecast: fmtDay(m.forecastFinish, tag),
              requested: fmtDay(m.requestedFinish, tag),
              b: strong,
            })}
          </span>
        </div>
      )}
      {view.replan && view.replan.changes.length > 0 && (
        <div className="rounded-md border border-amber-300 p-3 text-sm" data-testid="replan-banner">
          {t.rich("moved", { n: view.replan.changes.length, b: strong })}{" "}
          <Link className="underline" href={`/projects/${view.projectId}/progress`}>
            {t("reviewAccept")}
          </Link>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label={t("health")} testId="stat-rag">
          <RagBadge rag={m.rag} />
        </Stat>
        <Stat label={t("complete")} testId="stat-complete">
          {m.overallPercent}%
        </Stat>
        <Stat label={t("spi")} testId="stat-spi">
          {m.spi === null ? tw("na") : m.spi.toFixed(2)}
        </Stat>
        <Stat label={t("forecastFinish")} testId="stat-forecast">
          <span className="text-base">{fmtDay(m.forecastFinish, tag)}</span>
        </Stat>
      </div>
      {reasons.length > 0 && (
        <ul className="list-disc ps-5 text-sm" aria-label={t("whyNotGreen")}>
          {reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      )}
      <dl className="grid gap-x-8 gap-y-1 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-muted-foreground inline">{t("baselineFinish")} </dt>
          <dd className="inline" data-testid="baseline-finish">
            {fmtDay(m.baselineFinish, tag)}
            {view.baseline ? " " + t("version", { n: view.baseline.version }) : ""}
          </dd>
        </div>
        {!m.fixedDate && (
          <div>
            <dt className="text-muted-foreground inline">{t("requestedFinish")} </dt>
            <dd className="inline">{fmtDay(m.requestedFinish, tag)}</dd>
          </div>
        )}
        <div>
          <dt className="text-muted-foreground inline">{t("againstBaseline")} </dt>
          <dd className="inline" data-testid="finish-variance">
            {slip === null
              ? tw("na")
              : slip === 0
                ? L("on the baseline finish")
                : L(slip > 0 ? "{count} later" : "{count} earlier", {
                    count: countOf(L, Math.abs(slip), "working day"),
                  })}
          </dd>
        </div>
        {/* What the baseline set aside and what is left of it: the sentence every export carries. */}
        <div className="sm:col-span-3">
          <dt className="text-muted-foreground inline">{t("contingency")} </dt>
          <dd className="inline" data-testid="contingency-line">
            {bufferText(m.buffer, L)}
          </dd>
        </div>
      </dl>

      <section aria-labelledby="streams-h" className="space-y-2">
        <h2 id="streams-h" className="text-lg font-semibold">
          {t("streams")}
        </h2>
        <ul className="space-y-2" data-testid="stream-progress">
          {view.workstreams.map((w) => (
            <li key={w.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span>{w.name}</span>
              <PercentBar value={w.percentComplete} label={t("streamComplete", { name: w.name })} />
            </li>
          ))}
        </ul>
      </section>

      <div className="grid gap-6 md:grid-cols-2">
        <section aria-labelledby="up-h" className="space-y-2">
          <h2 id="up-h" className="text-lg font-semibold">
            {t("upcoming")}
          </h2>
          <RowList
            rows={view.upcomingMilestones}
            empty={t("noUpcoming")}
            testId="upcoming"
            projectId={view.projectId}
          />
        </section>
        <section aria-labelledby="over-h" className="space-y-2">
          <h2 id="over-h" className="text-lg font-semibold">
            {t("overdue", { n: view.overdue.length })}
          </h2>
          <RowList
            rows={view.overdue}
            empty={t("nothingOverdue")}
            testId="overdue"
            projectId={view.projectId}
          />
        </section>
        <section aria-labelledby="week-h" className="space-y-2">
          <h2 id="week-h" className="text-lg font-semibold">
            {t("dueHeading", {
              window: tm("dueWindow", { days: DUE_WINDOW_DAYS }),
              n: view.dueThisWeek.length,
            })}
          </h2>
          <RowList
            rows={view.dueThisWeek}
            empty={t("dueEmpty", { days: DUE_WINDOW_DAYS })}
            testId="due-week"
            projectId={view.projectId}
          />
        </section>
        <section aria-labelledby="risk-h" className="space-y-2">
          <h2 id="risk-h" className="text-lg font-semibold">
            {t("topRisks")}
          </h2>
          {view.topRisks.length === 0 ? (
            <p className="text-muted-foreground text-sm" data-testid="no-risks">
              {view.riskCount === 0
                ? t("riskRegisterEmpty")
                : t("noOpenRisks", { n: view.riskCount })}
            </p>
          ) : (
            <ul className="divide-y rounded-md border text-sm" data-testid="top-risks">
              {view.topRisks.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3 p-2">
                  <span>{r.title}</span>
                  <span className="whitespace-nowrap">
                    {t("score", { score: r.score, likelihood: r.likelihood, impact: r.impact })}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {view.replan && view.replan.changes.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm underline">{t("whatWouldChange")}</summary>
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
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<{ saved?: string; error?: string }>;
}) {
  const [{ projectId }, sp, actor] = await Promise.all([params, searchParams, requireActor()]);
  const view = await loadTracking(actor, projectId).catch((e) => {
    if (e instanceof ForbiddenError) notFound();
    throw e;
  });
  // What "Save as template" (in the header of every project page) answered with: it comes back to this page.
  const notice = (
    <>
      {sp.saved && (
        <p
          role="status"
          className="rounded border border-green-600 p-2 text-sm"
          data-testid="saved-notice"
        >
          {await forReader(sp.saved)}{" "}
          <Link href="/templates" className="underline">
            {(await getTranslations("workspace"))("openTemplates")}
          </Link>
        </p>
      )}
      {sp.error && (
        <p
          role="alert"
          className="border-destructive text-destructive rounded border p-2 text-sm"
          data-testid="error-notice"
        >
          {await forReader(sp.error)}
        </p>
      )}
    </>
  );
  if (view.projectStatus === "DRAFT" || view.projectStatus === "PLANNING") {
    const t = await getTranslations("workspace.dashboard");
    return (
      <div className="space-y-4">
        {notice}
        <div className="space-y-2" data-testid="not-baselined">
          <p>{t.rich("notBaselined", { b: strong })}</p>
          <Link href={`/projects/${projectId}/wizard/7`} className="underline">
            {t("goLastStep")}
          </Link>
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      {notice}
      <Dashboard view={view} />
    </div>
  );
}
