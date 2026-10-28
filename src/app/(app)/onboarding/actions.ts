"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireActor } from "@/lib/auth/session";
import { ForbiddenError } from "@/lib/auth/permissions";
import { completeOnboarding } from "@/server/org-settings";

/** Both "Finish setup" and "Skip for now" end onboarding; nothing is required. */
export async function finishOnboardingAction(): Promise<void> {
  const actor = await requireActor();
  try {
    await completeOnboarding(actor);
  } catch (e) {
    if (!(e instanceof ForbiddenError)) throw e;
  }
  revalidatePath("/", "layout");
  redirect("/dashboard");
}
