import { redirect } from "next/navigation";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { requireActor } from "@/lib/auth/session";
import { hasOrgPermission } from "@/lib/auth/permissions";
import { getOrgSettings } from "@/server/org-settings";
import { Button } from "@/components/ui/button";
import { finishOnboardingAction } from "./actions";

/** First-run setup for a new organization. Every step is optional and can be done later. */
export default async function OnboardingPage() {
  const actor = await requireActor();
  const t = await getTranslations("onboarding");
  const tn = await getTranslations("nav");
  const org = await getOrgSettings(actor);
  if (org.onboardingCompletedAt || !hasOrgPermission(actor.role, "org:manage_settings"))
    redirect("/dashboard");
  return (
    <section className="max-w-xl space-y-6">
      <h1 className="text-2xl font-semibold">{t("welcome", { name: org.name })}</h1>
      <p className="text-muted-foreground text-sm">{t("intro")}</p>
      <ol className="space-y-4">
        <li className="rounded-md border p-4">
          <h2 className="font-medium">{t("aiTitle")}</h2>
          <p className="text-muted-foreground mt-1 text-sm">{t("aiBody")}</p>
          <Link href="/admin/ai" className="mt-2 inline-block text-sm underline">
            {t("aiLink")}
          </Link>
        </li>
        <li className="rounded-md border p-4">
          <h2 className="font-medium">{t("settingsTitle")}</h2>
          <p className="text-muted-foreground mt-1 text-sm">{t("settingsBody")}</p>
          <div className="mt-2 flex gap-4 text-sm">
            <Link href="/admin/settings" className="underline">
              {tn("settings")}
            </Link>
            <Link href="/admin/calendars" className="underline">
              {tn("calendars")}
            </Link>
          </div>
        </li>
      </ol>
      <form action={finishOnboardingAction} className="flex gap-2">
        <Button type="submit">{t("finish")}</Button>
        <Button type="submit" variant="outline">
          {t("skip")}
        </Button>
      </form>
    </section>
  );
}
