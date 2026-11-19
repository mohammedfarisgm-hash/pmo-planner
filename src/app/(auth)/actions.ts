"use server";

import { AuthError } from "next-auth";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { signIn, signOut } from "@/lib/auth/auth";
import { waitFromCode } from "@/lib/auth/login-throttle";
import { EmailTakenError, signupOrganization, signupSchema } from "@/server/accounts";
import { forReader } from "@/server/reader-language";

export interface FormState {
  error?: string;
}

export async function loginAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    await signIn("credentials", {
      email: String(formData.get("email") ?? ""),
      password: String(formData.get("password") ?? ""),
      redirectTo: String(formData.get("callbackUrl") || "/dashboard"),
    });
  } catch (e) {
    if (e instanceof AuthError) {
      // A sign-in refused by the lockout says when to try again; every other failure says the same thing.
      const wait = waitFromCode((e as { code?: unknown }).code);
      const t = await getTranslations("auth");
      return {
        error:
          wait === null
            ? t("invalidCredentials")
            : t("locked", { minutes: Math.max(1, Math.ceil(wait / 60_000)) }),
      };
    }
    throw e; // redirect() throws NEXT_REDIRECT; let it through
  }
  return {};
}

export async function signupAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = signupSchema.safeParse({
    name: formData.get("name"),
    email: formData.get("email"),
    password: formData.get("password"),
    organizationName: formData.get("organizationName"),
  });
  if (!parsed.success) {
    const issue = parsed.error.issues[0]?.message;
    const error = issue ? await forReader(issue) : (await getTranslations("auth"))("invalidInput");
    return { error };
  }
  try {
    await signupOrganization(parsed.data);
  } catch (e) {
    if (e instanceof EmailTakenError) return { error: await forReader(e.message) };
    throw e;
  }
  try {
    await signIn("credentials", {
      email: parsed.data.email,
      password: parsed.data.password,
      redirectTo: "/onboarding",
    });
  } catch (e) {
    if (e instanceof AuthError) redirect("/login");
    throw e;
  }
  return {};
}

export async function logoutAction() {
  await signOut({ redirectTo: "/login" });
}
