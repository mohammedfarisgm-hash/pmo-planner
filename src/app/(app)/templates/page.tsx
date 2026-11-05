import Link from "next/link";
import { notFound } from "next/navigation";
import { requireActor } from "@/lib/auth/session";
import { hasOrgPermission } from "@/lib/auth/permissions";
import { PROJECT_TYPES, PROJECT_TYPE_LABELS, isProjectType } from "@/lib/plan/project-types";
import { listTemplates } from "@/server/templates";
import type { TemplateSummary } from "@/lib/templates/view";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { TemplateActions } from "@/components/templates/template-actions";
import { CountsLine } from "@/components/templates/counts-line";
import { importTemplateAction } from "./actions";

const KIND_LABEL = { BUILT_IN: "Built-in", PRIVATE: "Private", ORG_SHARED: "Shared" } as const;

function Row({ t, back }: { t: TemplateSummary; back: string }) {
  return (
    <li
      className="space-y-1 p-4"
      data-testid="template-row"
      data-ref={t.ref}
      data-kind={t.kind}
      data-archived={t.archived ? "true" : "false"}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={`/templates/${encodeURIComponent(t.ref)}`}
            className="font-medium underline"
            data-testid="template-name"
          >
            {t.name}
          </Link>
          <Badge variant="secondary">{KIND_LABEL[t.kind]}</Badge>
          {t.archived && <Badge variant="outline">Archived</Badge>}
          {t.invalid && (
            <Badge
              variant="outline"
              className="border-red-700 text-red-800 dark:border-red-400 dark:text-red-300"
            >
              Cannot be read
            </Badge>
          )}
          <span className="text-muted-foreground text-xs">
            {PROJECT_TYPE_LABELS[isProjectType(t.projectType) ? t.projectType : "CUSTOM"]}
          </span>
        </div>
        <span className="text-muted-foreground text-xs" data-testid="template-usage">
          Used {t.usageCount} {t.usageCount === 1 ? "time" : "times"}
        </span>
      </div>
      {t.description && <p className="text-muted-foreground text-sm">{t.description}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <CountsLine t={t} />
        {t.ownerName && !t.isMine && (
          <span className="text-muted-foreground text-xs">by {t.ownerName}</span>
        )}
        {t.sourceBuiltIn && (
          <span className="text-muted-foreground text-xs">
            copy of the built-in{" "}
            {PROJECT_TYPE_LABELS[isProjectType(t.sourceBuiltIn) ? t.sourceBuiltIn : "CUSTOM"]}{" "}
            template
          </span>
        )}
      </div>
      <TemplateActions t={t} back={back} />
    </li>
  );
}

function Group({
  title,
  list,
  empty,
  back,
  testId,
}: {
  title: string;
  list: TemplateSummary[];
  empty: string;
  back: string;
  testId: string;
}) {
  return (
    <section aria-labelledby={`${testId}-h`} className="space-y-2" data-testid={testId}>
      <h2 id={`${testId}-h`} className="text-lg font-semibold">
        {title} ({list.length})
      </h2>
      {list.length === 0 ? (
        <p className="text-muted-foreground text-sm">{empty}</p>
      ) : (
        <ul className="divide-y rounded-md border">
          {list.map((t) => (
            <Row key={t.ref} t={t} back={back} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** The template library: built-in templates, the organization's shared ones, and the signed-in person's own. */
export default async function TemplatesPage({
  searchParams,
}: {
  searchParams: Promise<{ type?: string; archived?: string; saved?: string; error?: string }>;
}) {
  const actor = await requireActor();
  if (!hasOrgPermission(actor.role, "template:use")) notFound();
  const sp = await searchParams;
  const type = sp.type && isProjectType(sp.type) ? sp.type : "";
  const showArchived = sp.archived === "1";
  const all = await listTemplates(actor, {
    projectType: type || undefined,
    includeArchived: showArchived,
  });
  const builtIn = all.filter((t) => t.kind === "BUILT_IN");
  const shared = all.filter((t) => t.kind === "ORG_SHARED");
  const mine = all.filter((t) => t.kind === "PRIVATE" && t.isMine);
  const others = all.filter((t) => t.kind === "PRIVATE" && !t.isMine);
  const back = `/templates${type || showArchived ? `?${new URLSearchParams({ ...(type ? { type } : {}), ...(showArchived ? { archived: "1" } : {}) })}` : ""}`;
  const isAdmin = hasOrgPermission(actor.role, "org:manage_templates");

  return (
    <section className="space-y-6">
      <h1 className="text-2xl font-semibold">Template library</h1>
      <p className="text-muted-foreground max-w-prose text-sm">
        A template keeps the structure of a plan: the work, durations, links, standard PMBOK items
        and gates, roles, the RACI, risks and the communication plan. It never keeps dates, names,
        e-mail addresses, progress or baselines. Your own templates are private until an
        administrator shares them with the organization. Built-in templates cannot be changed, but
        you can copy them.
      </p>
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

      <form method="get" className="flex flex-wrap items-end gap-3 rounded-md border p-3 text-sm">
        <label className="grid gap-1">
          Project type
          <select
            name="type"
            defaultValue={type}
            className="border-input bg-background h-8 rounded-md border px-2"
          >
            <option value="">All types</option>
            {PROJECT_TYPES.map((t) => (
              <option key={t} value={t}>
                {PROJECT_TYPE_LABELS[t]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 pb-1">
          <input type="checkbox" name="archived" value="1" defaultChecked={showArchived} /> Show
          archived
        </label>
        <Button type="submit" size="sm" variant="outline">
          Filter
        </Button>
      </form>

      <Group
        title="My templates"
        list={mine}
        empty="You have not saved a template yet. Open a project and choose Save as template, or import a file below."
        back={back}
        testId="templates-mine"
      />
      <Group
        title="Shared with the organization"
        list={shared}
        empty="Nothing has been shared yet. An administrator can share a template."
        back={back}
        testId="templates-shared"
      />
      {isAdmin && (
        <Group
          title="Other members' private templates"
          list={others}
          empty="None."
          back={back}
          testId="templates-others"
        />
      )}
      <Group
        title="Built-in templates"
        list={builtIn}
        empty="No built-in template for this type."
        back={back}
        testId="templates-builtin"
      />

      <form
        action={importTemplateAction}
        className="grid gap-2 rounded-md border p-4 text-sm md:max-w-xl"
        data-testid="template-import"
      >
        <input type="hidden" name="back" value={back} />
        <h2 className="text-lg font-semibold">Import a template file</h2>
        <p className="text-muted-foreground">
          A JSON file exported from this app (at most 1 MB). It becomes a private template of yours.
        </p>
        <input
          type="file"
          name="file"
          accept=".json,application/json"
          required
          aria-label="Template file (JSON)"
        />
        <div>
          <Button type="submit" size="sm">
            Import
          </Button>
        </div>
      </form>
    </section>
  );
}
