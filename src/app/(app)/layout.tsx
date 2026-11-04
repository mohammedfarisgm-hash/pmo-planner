import Link from "next/link";
import Image from "next/image";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/theme-toggle";
import { logoutAction } from "@/app/(auth)/actions";
import { requireActor } from "@/lib/auth/session";
import { hasOrgPermission } from "@/lib/auth/permissions";
import { getOrgSettings } from "@/server/org-settings";
import { strayFixedClock } from "@/lib/clock";
import { strayAiSwitch } from "@/lib/ai/config";
import { ORG_ROLE_LABELS, labelOf } from "@/lib/labels";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const actor = await requireActor();
  const org = await getOrgSettings(actor);
  const stray = strayFixedClock();
  const strayAi = strayAiSwitch();
  return (
    <div className="min-h-screen">
      {stray && (
        <div
          role="status"
          data-testid="test-clock-warning"
          className="bg-red-700 px-6 py-2 text-sm font-semibold text-white"
        >
          Warning: APP_FIXED_TODAY={stray} is set but is ignored (it only works in test mode). This
          server uses the real date. Remove it from the environment.
        </div>
      )}
      {strayAi && (
        <div
          role="alert"
          data-testid="test-ai-warning"
          className="bg-red-700 px-6 py-2 text-sm font-semibold text-white"
        >
          Error: AI_DEFAULT_PROVIDER={strayAi} is a test-only switch and is refused here: every AI
          feature will fail until it is removed from the environment or replaced by a real provider.
        </div>
      )}
      <header className="flex items-center justify-between border-b px-6 py-3">
        <nav className="flex flex-wrap items-center gap-4 text-sm" aria-label="Main">
          <Link href="/dashboard" className="flex items-center gap-2 font-semibold">
            {org.logoUrl && (
              <Image
                src={org.logoUrl}
                alt=""
                width={96}
                height={28}
                unoptimized
                className="h-7 w-auto object-contain"
              />
            )}
            PMO Planner
          </Link>
          <Link href="/my-tasks">My tasks</Link>
          {hasOrgPermission(actor.role, "template:use") && <Link href="/templates">Templates</Link>}
          {hasOrgPermission(actor.role, "project:create") && (
            <Link href="/projects/new">New project</Link>
          )}
          {hasOrgPermission(actor.role, "org:manage_users") && (
            <Link href="/admin/users">Users</Link>
          )}
          {hasOrgPermission(actor.role, "org:manage_calendars") && (
            <Link href="/admin/calendars">Calendars</Link>
          )}
          {hasOrgPermission(actor.role, "org:manage_library") && (
            <Link href="/admin/library">Stakeholder library</Link>
          )}
          {hasOrgPermission(actor.role, "org:manage_ai") && (
            <Link href="/admin/ai">AI providers</Link>
          )}
          {hasOrgPermission(actor.role, "org:manage_settings") && (
            <Link href="/admin/settings">Settings</Link>
          )}
        </nav>
        <form action={logoutAction} className="flex items-center gap-3 text-sm">
          <ThemeToggle />
          <span className="text-muted-foreground">
            {actor.name} ({labelOf(ORG_ROLE_LABELS, actor.role)})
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
