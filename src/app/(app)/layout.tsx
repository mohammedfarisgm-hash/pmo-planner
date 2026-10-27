import Link from "next/link";
import { Button } from "@/components/ui/button";
import { logoutAction } from "@/app/(auth)/actions";
import { requireActor } from "@/lib/auth/session";
import { hasOrgPermission } from "@/lib/auth/permissions";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const actor = await requireActor();
  return (
    <div className="min-h-screen">
      <header className="flex items-center justify-between border-b px-6 py-3">
        <nav className="flex items-center gap-4 text-sm">
          <Link href="/dashboard" className="font-semibold">
            PMO Planner
          </Link>
          {hasOrgPermission(actor.role, "project:create") && (
            <Link href="/projects/new">New project</Link>
          )}
          {hasOrgPermission(actor.role, "org:manage_users") && (
            <Link href="/admin/users">Users</Link>
          )}
          {hasOrgPermission(actor.role, "org:manage_ai") && (
            <Link href="/admin/ai">AI providers</Link>
          )}
        </nav>
        <form action={logoutAction} className="flex items-center gap-3 text-sm">
          <span className="text-muted-foreground">
            {actor.name} ({actor.role})
          </span>
          <Button type="submit" variant="outline" size="sm">
            Sign out
          </Button>
        </form>
      </header>
      <main className="mx-auto max-w-5xl p-6">{children}</main>
    </div>
  );
}
