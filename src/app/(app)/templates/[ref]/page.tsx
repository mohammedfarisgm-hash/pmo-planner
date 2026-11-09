import Link from "next/link";
import { notFound } from "next/navigation";
import { requireActor } from "@/lib/auth/session";
import { ForbiddenError, hasOrgPermission } from "@/lib/auth/permissions";
import { PROJECT_TYPE_LABELS, isProjectType } from "@/lib/plan/project-types";
import { TemplateFormatError } from "@/lib/templates/schema";
import { getTemplate, listTemplateVersions } from "@/server/templates";
import { listProjects } from "@/server/projects";
import { isBuiltInRef } from "@/lib/templates/view";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { restoreTemplateVersionAction, updateTemplateFromProjectAction } from "../actions";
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
  const versions = isBuiltInRef(t.ref) ? [] : await listTemplateVersions(actor, t.ref);
  const canUpdate = t.canManage && !t.archived && !isBuiltInRef(t.ref) && !t.invalid;
  const projects = canUpdate ? await listProjects(actor) : [];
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

      {!isBuiltInRef(t.ref) && (
        <section className="space-y-3" aria-labelledby="versions-h" data-testid="template-versions">
          <h2 id="versions-h" className="text-lg font-semibold">
            Version history
          </h2>
          <p className="text-muted-foreground max-w-prose text-sm">
            The content a template had before it was replaced is kept here. Restoring an older
            version makes it the current content again (as a new version); nothing is ever deleted.
          </p>
          <ul className="divide-y rounded-md border text-sm">
            {versions.map((v) => (
              <li
                key={v.version}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                data-testid="version-row"
                data-version={v.version}
              >
                <span>
                  <strong>Version {v.version}</strong>
                  {v.current ? " (current)" : ""}
                  <span className="text-muted-foreground">
                    {" "}
                    · {new Date(v.at).toISOString().slice(0, 10)}
                    {v.changedByName ? ` · replaced by ${v.changedByName}` : ""}
                    {v.note ? ` · ${v.note}` : ""}
                  </span>
                </span>
                <span className="flex items-center gap-3">
                  <span className="text-muted-foreground text-xs">
                    {v.counts.activities} activities, {v.counts.stakeholders} roles,{" "}
                    {v.counts.risks} risks
                  </span>
                  {v.canRestore && (
                    <form action={restoreTemplateVersionAction}>
                      <input type="hidden" name="ref" value={t.ref} />
                      <input type="hidden" name="back" value={back} />
                      <input type="hidden" name="version" value={v.version} />
                      <Button type="submit" size="sm" variant="outline">
                        Restore version {v.version}
                      </Button>
                    </form>
                  )}
                </span>
              </li>
            ))}
          </ul>
          {canUpdate && projects.length > 0 && (
            <form
              action={updateTemplateFromProjectAction}
              className="grid max-w-xl gap-2 rounded-md border p-3"
              data-testid="update-from-project"
            >
              <input type="hidden" name="ref" value={t.ref} />
              <input type="hidden" name="back" value={back} />
              <p role="note" className="text-muted-foreground text-xs">
                Replaces the content of this template with the structure of a project (never dates,
                names or progress). The current content is kept as version {versions[0]?.version}.
              </p>
              <label className="grid gap-1 text-sm">
                Project
                <select name="projectId" className="rounded border px-2 py-2" required>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid gap-1 text-sm">
                Note (optional)
                <Input name="note" maxLength={300} placeholder="Why it changed" />
              </label>
              <Button type="submit" size="sm" variant="outline" className="justify-self-start">
                Update from this project
              </Button>
            </form>
          )}
        </section>
      )}
    </section>
  );
}
