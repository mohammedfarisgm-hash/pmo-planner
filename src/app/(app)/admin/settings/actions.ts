"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireActor } from "@/lib/auth/session";
import { ForbiddenError } from "@/lib/auth/permissions";
import { setOrgLogo, SettingsValidationError, updateOrgSettings } from "@/server/org-settings";

function back(kind: "saved" | "error", msg = "1"): never {
  redirect(`/admin/settings?${kind}=${encodeURIComponent(msg)}`);
}

export async function saveSettingsAction(formData: FormData): Promise<void> {
  const actor = await requireActor();
  try {
    await updateOrgSettings(actor, {
      name: String(formData.get("name") ?? ""),
      defaultCurrency: String(formData.get("defaultCurrency") ?? "") as "USD",
      quadrantThreshold: Number(formData.get("quadrantThreshold")),
      ragAmberPct: Number(formData.get("ragAmberPct")),
      ragRedPct: Number(formData.get("ragRedPct")),
      allowChangeSelfApproval: formData.get("allowChangeSelfApproval") === "on",
    });
  } catch (e) {
    if (e instanceof SettingsValidationError) back("error", e.message);
    if (e instanceof ForbiddenError) back("error", "Not allowed");
    throw e;
  }
  revalidatePath("/", "layout");
  back("saved");
}

export async function saveLogoAction(formData: FormData): Promise<void> {
  const actor = await requireActor();
  const remove = formData.get("remove") === "1";
  const file = formData.get("logo");
  try {
    if (remove) await setOrgLogo(actor, null);
    else if (file instanceof File && file.size > 0) {
      const bytes = Buffer.from(await file.arrayBuffer());
      await setOrgLogo(actor, `data:${file.type};base64,${bytes.toString("base64")}`);
    } else back("error", "Choose an image first");
  } catch (e) {
    if (e instanceof SettingsValidationError) back("error", e.message);
    if (e instanceof ForbiddenError) back("error", "Not allowed");
    throw e;
  }
  revalidatePath("/", "layout");
  back("saved");
}
