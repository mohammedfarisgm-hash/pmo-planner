import Link from "next/link";
import { notFound } from "next/navigation";
import { useTranslations } from "next-intl";
import { getTranslations } from "next-intl/server";
import { enumLabel } from "@/i18n/enum-label";
import { requireActor } from "@/lib/auth/session";
import { forReader } from "@/server/reader-language";
import { hasOrgPermission } from "@/lib/auth/permissions";
import { PROJECT_TYPES, isProjectType } from "@/lib/plan/project-types";
import { listTemplates } from "@/server/templates";
import type { TemplateSummary } from "@/lib/templates/view";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { TemplateActions } from "@/components/templates/template-actions";
import { CountsLine } from "@/components/templates/counts-line";
import { TemplateDescription } from "@/components/templates/template-description";
import { importTemplateAction } from "./actions";

function Row({ t, back }: { t: TemplateSummary; back: string }) {
  const words = useTranslations("templates");
  const te = useTranslations("enums");
  const typeOf = (type: string | null | undefined) =>
    enumLabel(te, "projectType", type && isProjectType(type) ? type : "CUSTOM");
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
            {/* A built-in template is named after its project type: say it in the person's language. */}
            {t.kind === "BUILT_IN" && isProjectType(t.projectType) ? typeOf(t.projectType) : t.name}
          </Link>
          <Badge variant="secondary">{words(`kinds.${t.kind}`)}</Badge>
          {t.archived && <Badge variant="outline">{words("archived")}</Badge>}
          {t.invalid && (
            <Badge
              variant="outline"
              className="border-red-700 text-red-800 dark:border-red-400 dark:text-red-300"
            >
              {words("unreadable")}
            </Badge>
          )}
          <span className="text-muted-foreground text-xs">{typeOf(t.projectType)}</span>
        </div>
        <span className="text-muted-foreground text-xs" data-testid="template-usage">
          {words("used", { n: t.usageCount })}
        </span>
      </div>
      <TemplateDescription description={t.description} className="text-muted-foreground text-sm" />
      <div className="flex flex-wrap items-center gap-3">
        <CountsLine t={t} />
        {t.ownerName && !t.isMine && (
          <span className="text-muted-foreground text-xs">
            {words("by", { name: t.ownerName })}
          </span>
        )}
        {t.sourceBuiltIn && (
          <span className="text-muted-foreground text-xs">
            {words("copyOf", { type: typeOf(t.sourceBuiltIn) })}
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
  const words = await getTranslations("templates");
  const te = await getTranslations("enums");

  return (
    <section className="space-y-6">
      <h1 className="text-2xl font-semibold">{words("title")}</h1>
      <p className="text-muted-foreground max-w-prose text-sm">{words("intro")}</p>
      {sp.saved && (
        <p role="status" className="rounded border border-green-600 p-2 text-sm">
          {await forReader(sp.saved)}
        </p>
      )}
      {sp.error && (
        <p role="alert" className="border-destructive text-destructive rounded border p-2 text-sm">
          {await forReader(sp.error)}
        </p>
      )}

      <form method="get" className="flex flex-wrap items-end gap-3 rounded-md border p-3 text-sm">
        <label className="grid gap-1">
          {words("projectType")}
          <select
            name="type"
            defaultValue={type}
            className="border-input bg-background h-8 rounded-md border px-2"
          >
            <option value="">{words("allTypes")}</option>
            {PROJECT_TYPES.map((projectType) => (
              <option key={projectType} value={projectType}>
                {enumLabel(te, "projectType", projectType)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 pb-1">
          <input type="checkbox" name="archived" value="1" defaultChecked={showArchived} />{" "}
          {words("showArchived")}
        </label>
        <Button type="submit" size="sm" variant="outline">
          {words("filter")}
        </Button>
      </form>

      <Group
        title={words("mine")}
        list={mine}
        empty={words("emptyMine")}
        back={back}
        testId="templates-mine"
      />
      <Group
        title={words("shared")}
        list={shared}
        empty={words("emptyShared")}
        back={back}
        testId="templates-shared"
      />
      {isAdmin && (
        <Group
          title={words("others")}
          list={others}
          empty={words("emptyOthers")}
          back={back}
          testId="templates-others"
        />
      )}
      <Group
        title={words("builtIn")}
        list={builtIn}
        empty={words("emptyBuiltIn")}
        back={back}
        testId="templates-builtin"
      />

      <form
        action={importTemplateAction}
        className="grid gap-2 rounded-md border p-4 text-sm md:max-w-xl"
        data-testid="template-import"
      >
        <input type="hidden" name="back" value={back} />
        <h2 className="text-lg font-semibold">{words("importTitle")}</h2>
        <p className="text-muted-foreground">{words("importIntro")}</p>
        <input
          type="file"
          name="file"
          accept=".json,application/json"
          required
          aria-label={words("fileLabel")}
        />
        <div>
          <Button type="submit" size="sm">
            {words("import")}
          </Button>
        </div>
      </form>
    </section>
  );
}
