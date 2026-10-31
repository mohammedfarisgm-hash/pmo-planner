import Link from "next/link";
import { requireActor } from "@/lib/auth/session";
import { listProjects } from "@/server/projects";
import { getOrgSettings } from "@/server/org-settings";
import { loadProjectHealth } from "@/server/project-health";
import { RagBadge } from "@/components/tracking/format";
import { hasOrgPermission } from "@/lib/auth/permissions";
import { PROJECT_STATUS_LABELS, labelOf } from "@/lib/labels";
import { PROJECT_TYPE_LABELS, PROJECT_TYPES } from "@/lib/plan/project-types";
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
  const filter = parseProjectFilter(await searchParams);
  const [all, org] = await Promise.all([listProjects(actor), getOrgSettings(actor)]);
  const projects = filterProjects(all, filter);
  const health = await loadProjectHealth(actor, projects);
  const filtered = Boolean(filter.q || filter.status || filter.type);
  return (
    <section className="space-y-4">
      {!org.onboardingCompletedAt && hasOrgPermission(actor.role, "org:manage_settings") && (
        <p className="bg-muted rounded-md border p-3 text-sm">
          Finish setting up your workspace.{" "}
          <Link href="/onboarding" className="underline">
            Continue setup
          </Link>
        </p>
      )}
      <h1 className="text-2xl font-semibold">Projects</h1>
      <form method="get" className="flex flex-wrap items-center gap-2" role="search">
        <Input
          name="q"
          defaultValue={filter.q}
          placeholder="Search by name"
          className="max-w-56"
          aria-label="Search projects"
        />
        <select
          name="status"
          defaultValue={filter.status}
          className="rounded border px-2 py-1.5 text-sm"
          aria-label="Status"
        >
          <option value="">All statuses</option>
          {PROJECT_STATUSES.map((s) => (
            <option key={s} value={s}>
              {labelOf(PROJECT_STATUS_LABELS, s)}
            </option>
          ))}
        </select>
        <select
          name="type"
          defaultValue={filter.type}
          className="rounded border px-2 py-1.5 text-sm"
          aria-label="Project type"
        >
          <option value="">All types</option>
          {PROJECT_TYPES.map((t) => (
            <option key={t} value={t}>
              {PROJECT_TYPE_LABELS[t]}
            </option>
          ))}
        </select>
        <Button type="submit" variant="outline" size="sm">
          Filter
        </Button>
        {filtered && (
          <Link href="/dashboard" className="text-sm underline">
            Clear
          </Link>
        )}
      </form>
      {projects.length === 0 ? (
        <p className="text-muted-foreground">
          {filtered
            ? "No projects match these filters."
            : 'No projects yet. Use "New project" to start the planning wizard.'}
        </p>
      ) : (
        <ul className="divide-y rounded-md border">
          {projects.map((p) => (
            <li key={p.id} className="flex items-center justify-between p-4">
              <div>
                <div className="font-medium">{p.name}</div>
                <div className="text-muted-foreground text-sm">
                  {PROJECT_TYPE_LABELS[p.type as keyof typeof PROJECT_TYPE_LABELS] ?? p.type}
                </div>
                {(p.status === "DRAFT" || p.status === "PLANNING") && (
                  <Link
                    href={`/projects/${p.id}/wizard/${p.wizardStep}`}
                    className="text-sm underline"
                  >
                    Continue planning (step {p.wizardStep})
                  </Link>
                )}
                {p.status !== "DRAFT" && p.status !== "PLANNING" && (
                  <Link href={`/projects/${p.id}`} className="text-sm underline">
                    Open project
                  </Link>
                )}
                <Link
                  href={`/projects/${p.id}/team`}
                  className="text-muted-foreground ml-3 text-sm underline"
                >
                  Team
                </Link>
              </div>
              <div className="flex items-center gap-2">
                <RagBadge rag={health.get(p.id)?.rag ?? null} reasons={health.get(p.id)?.reasons} />
                <Badge variant="secondary">{labelOf(PROJECT_STATUS_LABELS, p.status)}</Badge>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
