import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { LanguageSwitch } from "@/components/language-switch";
import { AuthForm } from "../auth-form";
import { signupAction } from "../actions";

export default async function SignupPage() {
  const t = await getTranslations("auth");
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 p-6">
      <div className="flex gap-2 self-end">
        <LanguageSwitch />
      </div>
      <h1 className="text-2xl font-semibold">{t("signUpTitle")}</h1>
      <AuthForm
        action={signupAction}
        submitLabel={t("createAccount")}
        fields={[
          { name: "organizationName", label: t("organizationName") },
          { name: "name", label: t("yourName"), autoComplete: "name" },
          { name: "email", label: t("workEmail"), type: "email", autoComplete: "email" },
          {
            name: "password",
            label: t("passwordMin"),
            type: "password",
            autoComplete: "new-password",
          },
        ]}
      />
      <p className="text-muted-foreground text-sm">
        {t("haveAccount")}{" "}
        <Link href="/login" className="underline">
          {t("signIn")}
        </Link>
      </p>
    </main>
  );
}
