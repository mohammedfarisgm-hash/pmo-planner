import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { LanguageSwitch } from "@/components/language-switch";
import { AuthForm } from "../auth-form";
import { loginAction } from "../actions";

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const sp = await searchParams;
  const t = await getTranslations("auth");
  const callbackUrl = typeof sp.callbackUrl === "string" ? sp.callbackUrl : "/dashboard";
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 p-6">
      <div className="flex gap-2 self-end">
        <LanguageSwitch />
      </div>
      <h1 className="text-2xl font-semibold">{t("signInTitle")}</h1>
      <AuthForm
        action={loginAction}
        submitLabel={t("signIn")}
        hidden={{ callbackUrl }}
        fields={[
          { name: "email", label: t("email"), type: "email", autoComplete: "email" },
          {
            name: "password",
            label: t("password"),
            type: "password",
            autoComplete: "current-password",
          },
        ]}
      />
      <p className="text-muted-foreground text-sm">
        {t("newOrganization")}{" "}
        <Link href="/signup" className="underline">
          {t("createAccountLink")}
        </Link>
      </p>
    </main>
  );
}
