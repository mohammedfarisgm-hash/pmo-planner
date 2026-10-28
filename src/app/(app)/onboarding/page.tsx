import { redirect } from "next/navigation";
import Link from "next/link";
import { requireActor } from "@/lib/auth/session";
import { hasOrgPermission } from "@/lib/auth/permissions";
import { getOrgSettings } from "@/server/org-settings";
import { Button } from "@/components/ui/button";
import { finishOnboardingAction } from "./actions";

/** First-run setup for a new organization. Every step is optional and can be done later. */
export default async function OnboardingPage() {
  const actor = await requireActor();
  const org = await getOrgSettings(actor);
  if (org.onboardingCompletedAt || !hasOrgPermission(actor.role, "org:manage_settings"))
    redirect("/dashboard");
  return (
    <section className="max-w-xl space-y-6">
      <h1 className="text-2xl font-semibold">Welcome to {org.name}</h1>
      <p className="text-muted-foreground text-sm">
        Two optional steps get your workspace ready. You can do both later from the Admin menu.
      </p>
      <ol className="space-y-4">
        <li className="rounded-md border p-4">
          <h2 className="font-medium">1. Connect an AI provider</h2>
          <p className="text-muted-foreground mt-1 text-sm">
            Lets the planner draft questions and work breakdowns with your own model. Skip this and
            the wizard still works using built-in templates.
          </p>
          <Link href="/admin/ai" className="mt-2 inline-block text-sm underline">
            Open AI provider settings
          </Link>
        </li>
        <li className="rounded-md border p-4">
          <h2 className="font-medium">2. Review organization settings</h2>
          <p className="text-muted-foreground mt-1 text-sm">
            Name, default currency, logo and the stakeholder threshold, plus your working calendar
            and holidays.
          </p>
          <div className="mt-2 flex gap-4 text-sm">
            <Link href="/admin/settings" className="underline">
              Settings
            </Link>
            <Link href="/admin/calendars" className="underline">
              Calendars
            </Link>
          </div>
        </li>
      </ol>
      <form action={finishOnboardingAction} className="flex gap-2">
        <Button type="submit">Finish setup</Button>
        <Button type="submit" variant="outline">
          Skip for now
        </Button>
      </form>
    </section>
  );
}
