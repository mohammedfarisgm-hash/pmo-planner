import Link from "next/link";
import { notFound } from "next/navigation";
import { requireActor } from "@/lib/auth/session";
import { ForbiddenError, hasOrgPermission } from "@/lib/auth/permissions";
import { PROJECT_TYPE_LABELS, isProjectType } from "@/lib/plan/project-types";
import { TemplateFormatError } from "@/lib/templates/schema";
import { getTemplate } from "@/server/templates";
import { Badge } from "@/components/ui/badge";
import { TemplateActions } from "@/components/templates/template-actions";
import { CountsLine } from "@/components/templates/counts-line";

/** A template in full: its workstreams with durations and links, its roles and its risks. Read-only. */
export default async function TemplatePreviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ ref: string }>;
  searchParams: Promise<{ saved?: string; error?: string }>;
}) {
  const actor = await requireActor();
  if (!hasOrgPermission(actor.role, "template:use")) notFound();
  const [{ ref: raw }, sp] = await Promise.all([params, searchParams]);
  const ref = decodeURIComponent(raw);
  let detail;
  try {
    detail = await getTemplate(actor, ref);
  } catch (e) {
    if (e instanceof ForbiddenError) notFound(); // foreign, missing and invisible templates look the same
    if (e instanceof TemplateFormatError)
      return (
        <section className="space-y-3">
          <Link href="/templates" className="text-muted-foreground text-sm underline">
            All templates
          </Link>
          <p
            role="alert"
            className="border-destructive text-destructive rounded border p-3 text-sm"
          >
            This template cannot be read: {e.message}
          </p>
        </section>
      );
    throw e;
  }
  const { summary: t, preview } = detail;
  const back = `/templates/${encodeURIComponent(t.ref)}`;
  return (
    <section className="space-y-6" data-testid="template-preview">
      <div className="space-y-2">
        <Link href="/templates" className="text-muted-foreground text-sm underline">
          All templates
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-semibold" data-testid="template-title">
            {t.name}
          </h1>
          <Badge variant="secondary">
            {t.kind === "BUILT_IN" ? "Built-in" : t.kind === "ORG_SHARED" ? "Shared" : "Private"}
          </Badge>
          {t.archived && <Badge variant="outline">Archived</Badge>}
        </div>
        <p className="text-muted-foreground text-sm">
          {PROJECT_TYPE_LABELS[isProjectType(t.projectType) ? t.projectType : "CUSTOM"]} · used{" "}
          {t.usageCount} {t.usageCount === 1 ? "time" : "times"}
          {t.ownerName ? ` · by ${t.ownerName}` : ""}
        </p>
        {t.description && <p className="max-w-prose text-sm">{t.description}</p>}
        <CountsLine t={t} />
        <TemplateActions t={t} back={back} />
      </div>
      {sp.saved && (
        <p role="status" className="rounded border border-green-600 p-2 text-sm">
          {sp.saved}
        </p>
      )}
      {sp.error && (
        <p role="alert" className="border-destructive text-destructive rounded border p-2 text-sm">
          {sp.error}
        </p>
      )}

      <section className="space-y-3" aria-labelledby="wbs-h">
        <h2 id="wbs-h" className="text-lg font-semibold">
          Work breakdown
        </h2>
        {preview.workstreams.map((w) => (
          <div key={w.name} className="rounded-md border" data-testid="preview-workstream">
            <h3 className="bg-muted/50 border-b px-3 py-2 text-sm font-medium">{w.name}</h3>
            <ul className="divide-y text-sm">
              {w.activities.map((a, i) => (
                <li
                  key={`${a.name}-${i}`}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5"
                  style={{ paddingLeft: `${0.75 + a.depth * 1.25}rem` }}
                  data-testid="preview-activity"
                >
                  <span>
                    {a.isGate ? "◆ " : a.isMilestone ? "◇ " : ""}
                    {a.name}
                    {a.eventDay ? ` (event day ${a.eventDay})` : ""}
                    {a.placement && <span className="text-muted-foreground"> · {a.placement}</span>}
                  </span>
                  <span className="text-muted-foreground text-xs whitespace-nowrap">
                    {a.ownerRole && `${a.ownerRole} · `}
                    {a.durationM} {a.durationM === 1 ? "day" : "days"}
                    {a.after > 0 && ` · after ${a.after}`}
                    {a.standard && " · PMBOK"}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>

      {preview.stakeholders.length > 0 && (
        <section className="space-y-2" aria-labelledby="roles-h">
          <h2 id="roles-h" className="text-lg font-semibold">
            Stakeholder roles ({preview.stakeholders.length})
          </h2>
          <ul className="divide-y rounded-md border text-sm" data-testid="preview-roles">
            {preview.stakeholders.map((s) => (
              <li key={s.role} className="flex justify-between gap-2 px-3 py-1.5">
                <span>
                  {s.role}
                  {s.isExternal && <span className="text-muted-foreground"> · external</span>}
                </span>
                <span className="text-muted-foreground text-xs">
                  power {s.power}, interest {s.interest}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {preview.risks.length > 0 && (
        <section className="space-y-2" aria-labelledby="risks-h">
          <h2 id="risks-h" className="text-lg font-semibold">
            Risks ({preview.risks.length})
          </h2>
          <ul className="divide-y rounded-md border text-sm" data-testid="preview-risks">
            {preview.risks.map((r) => (
              <li key={r.title} className="flex justify-between gap-2 px-3 py-1.5">
                <span>{r.title}</span>
                <span className="text-muted-foreground text-xs">
                  score {r.score}
                  {r.ownerRole && ` · ${r.ownerRole}`}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}
