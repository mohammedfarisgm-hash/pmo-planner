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
          No projects yet. The creation wizard arrives in Phase 3.
        </p>
      ) : (
        <ul className="divide-y rounded-md border">
          {projects.map((p) => (
            <li key={p.id} className="flex items-center justify-between p-4">
              <div>
                <div className="font-medium">{p.name}</div>
                <div className="text-muted-foreground text-sm">{p.type}</div>
              </div>
              <Badge variant="secondary">{p.status}</Badge>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
