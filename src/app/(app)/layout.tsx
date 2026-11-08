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
import { getTranslations } from "next-intl/server";
import { LanguageSwitch } from "@/components/language-switch";
import { enumLabel } from "@/i18n/enum-label";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const actor = await requireActor();
  const org = await getOrgSettings(actor);
  const t = await getTranslations("nav");
  const tc = await getTranslations("common");
  const te = await getTranslations("enums");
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
          {t("strayClock", { value: stray })}
        </div>
      )}
      {strayAi && (
        <div
          role="alert"
          data-testid="test-ai-warning"
          className="bg-red-700 px-6 py-2 text-sm font-semibold text-white"
        >
          {t("strayAi", { value: strayAi })}
        </div>
      )}
      <header className="flex flex-wrap items-center justify-between gap-2 border-b px-6 py-3">
        <nav className="flex flex-wrap items-center gap-4 text-sm" aria-label={t("main")}>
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
            {tc("appName")}
          </Link>
          <Link href="/my-tasks">{t("myTasks")}</Link>
          {hasOrgPermission(actor.role, "template:use") && (
            <Link href="/templates">{t("templates")}</Link>
          )}
          {hasOrgPermission(actor.role, "project:create") && (
            <Link href="/projects/new">{t("newProject")}</Link>
          )}
          {hasOrgPermission(actor.role, "org:manage_users") && (
            <Link href="/admin/users">{t("users")}</Link>
          )}
          {hasOrgPermission(actor.role, "org:manage_calendars") && (
            <Link href="/admin/calendars">{t("calendars")}</Link>
          )}
          {hasOrgPermission(actor.role, "org:manage_library") && (
            <Link href="/admin/library">{t("library")}</Link>
          )}
          {hasOrgPermission(actor.role, "org:manage_ai") && <Link href="/admin/ai">{t("ai")}</Link>}
          {hasOrgPermission(actor.role, "org:manage_settings") && (
            <Link href="/admin/settings">{t("settings")}</Link>
          )}
        </nav>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          {/* A form of its own: forms cannot be nested. */}
          <LanguageSwitch />
          <form action={logoutAction} className="flex items-center gap-3">
            <ThemeToggle />
            <span className="text-muted-foreground">
              {t("personRole", { name: actor.name, role: enumLabel(te, "orgRole", actor.role) })}
            </span>
            <Button type="submit" variant="outline" size="sm">
              {t("signOut")}
            </Button>
          </form>
        </div>
      </header>
      <main className="mx-auto max-w-5xl p-6">{children}</main>
    </div>
  );
}
