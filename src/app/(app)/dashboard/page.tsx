import Link from "next/link";
import { requireActor } from "@/lib/auth/session";
import { listProjects } from "@/server/projects";
import { Badge } from "@/components/ui/badge";

export default async function DashboardPage() {
  const actor = await requireActor();
  const projects = await listProjects(actor);
  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-semibold">Projects</h1>
      {projects.length === 0 ? (
        <p className="text-muted-foreground">
          No projects yet. Use &quot;New project&quot; to start the planning wizard.
        </p>
      ) : (
        <ul className="divide-y rounded-md border">
          {projects.map((p) => (
            <li key={p.id} className="flex items-center justify-between p-4">
              <div>
                <div className="font-medium">{p.name}</div>
                <div className="text-muted-foreground text-sm">{p.type}</div>
                {(p.status === "DRAFT" || p.status === "PLANNING") && (
                  <Link
                    href={`/projects/${p.id}/wizard/${p.wizardStep}`}
                    className="text-sm underline"
                  >
                    Continue planning (step {p.wizardStep})
                  </Link>
                )}
              </div>
              <Badge variant="secondary">{p.status}</Badge>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
