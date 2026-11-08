import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { enumLabel } from "@/i18n/enum-label";
import { requireActor } from "@/lib/auth/session";
import { listProjects } from "@/server/projects";
import { getOrgSettings } from "@/server/org-settings";
import { loadProjectHealth } from "@/server/project-health";
import { RagBadge } from "@/components/tracking/format";
import { hasOrgPermission } from "@/lib/auth/permissions";
import { PROJECT_TYPES } from "@/lib/plan/project-types";
import { filterProjects, parseProjectFilter, PROJECT_STATUSES } from "@/lib/projects/filter";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const actor = await requireActor();
  const t = await getTranslations("dashboard");
  const te = await getTranslations("enums");
  const filter = parseProjectFilter(await searchParams);
  const [all, org] = await Promise.all([listProjects(actor), getOrgSettings(actor)]);
  const projects = filterProjects(all, filter);
  const health = await loadProjectHealth(actor, projects);
  const filtered = Boolean(filter.q || filter.status || filter.type);
  return (
    <section className="space-y-4">
      {!org.onboardingCompletedAt && hasOrgPermission(actor.role, "org:manage_settings") && (
        <p className="bg-muted rounded-md border p-3 text-sm">
          {t("finishSetup")}{" "}
          <Link href="/onboarding" className="underline">
            {t("continueSetup")}
          </Link>
        </p>
      )}
      <h1 className="text-2xl font-semibold">{t("title")}</h1>
      <form method="get" className="flex flex-wrap items-center gap-2" role="search">
        <Input
          name="q"
          defaultValue={filter.q}
          placeholder={t("searchPlaceholder")}
          className="max-w-56"
          aria-label={t("searchLabel")}
        />
        <select
          name="status"
          defaultValue={filter.status}
          className="rounded border px-2 py-1.5 text-sm"
          aria-label={t("statusLabel")}
        >
          <option value="">{t("allStatuses")}</option>
          {PROJECT_STATUSES.map((s) => (
            <option key={s} value={s}>
              {enumLabel(te, "projectStatus", s)}
            </option>
          ))}
        </select>
        <select
          name="type"
          defaultValue={filter.type}
          className="rounded border px-2 py-1.5 text-sm"
          aria-label={t("typeLabel")}
        >
          <option value="">{t("allTypes")}</option>
          {PROJECT_TYPES.map((ty) => (
            <option key={ty} value={ty}>
              {enumLabel(te, "projectType", ty)}
            </option>
          ))}
        </select>
        <Button type="submit" variant="outline" size="sm">
          {t("filter")}
        </Button>
        {filtered && (
          <Link href="/dashboard" className="text-sm underline">
            {t("clear")}
          </Link>
        )}
      </form>
      {projects.length === 0 ? (
        <p className="text-muted-foreground">{filtered ? t("noMatch") : t("noneYet")}</p>
      ) : (
        <ul className="divide-y rounded-md border">
          {projects.map((p) => (
            <li key={p.id} className="flex items-center justify-between p-4">
              <div>
                <div className="font-medium">{p.name}</div>
                <div className="text-muted-foreground text-sm">
                  {enumLabel(te, "projectType", p.type)}
                </div>
                {(p.status === "DRAFT" || p.status === "PLANNING") && (
                  <Link
                    href={`/projects/${p.id}/wizard/${p.wizardStep}`}
                    className="text-sm underline"
                  >
                    {t("continuePlanning", { step: p.wizardStep })}
                  </Link>
                )}
                {p.status !== "DRAFT" && p.status !== "PLANNING" && (
                  <Link href={`/projects/${p.id}`} className="text-sm underline">
                    {t("open")}
                  </Link>
                )}
                <Link
                  href={`/projects/${p.id}/team`}
                  className="text-muted-foreground ms-3 text-sm underline"
                >
                  {t("team")}
                </Link>
              </div>
              <div className="flex items-center gap-2">
                <RagBadge rag={health.get(p.id)?.rag ?? null} reasons={health.get(p.id)?.reasons} />
                <Badge variant="secondary">{enumLabel(te, "projectStatus", p.status)}</Badge>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
