"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth/auth";
import { requireActor } from "@/lib/auth/session";
import { LOCALE_COOKIE, isLocale } from "@/i18n/config";
import { setOrgDefaultLocale, setUserLocale } from "@/server/locale";

/** The language switch: a signed-in person's choice is saved on them, a visitor's goes in a cookie (and a signed-in person's cookie too, for the sign-in page after they sign out). */
export async function setLanguageAction(formData: FormData): Promise<void> {
  const value = String(formData.get("locale") ?? "");
  if (!isLocale(value)) return;
  (await cookies()).set(LOCALE_COOKIE, value, {
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
    sameSite: "lax",
  });
  const session = await auth();
  if (session?.user?.id) await setUserLocale(await requireActor(), value);
  revalidatePath("/", "layout");
}

/** The Org Admin's default language for the organization (settings page). */
export async function setOrgLanguageAction(formData: FormData): Promise<void> {
  const value = String(formData.get("locale") ?? "");
  if (!isLocale(value)) return;
  await setOrgDefaultLocale(await requireActor(), value);
  revalidatePath("/", "layout");
}
