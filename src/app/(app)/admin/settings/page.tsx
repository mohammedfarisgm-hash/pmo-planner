import { notFound } from "next/navigation";
import Image from "next/image";
import { requireActor } from "@/lib/auth/session";
import { forReader } from "@/server/reader-language";
import { hasOrgPermission } from "@/lib/auth/permissions";
import { getOrgSettings } from "@/server/org-settings";
import { CURRENCIES } from "@/lib/plan/project-types";
import { MAX_LOGO_BYTES, MAX_QUADRANT_THRESHOLD, MIN_QUADRANT_THRESHOLD } from "@/lib/org/settings";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getTranslations } from "next-intl/server";
import { LOCALES, LOCALE_NAMES } from "@/i18n/config";
import { setOrgLanguageAction } from "@/app/locale-actions";
import { saveLogoAction, saveSettingsAction } from "./actions";

export default async function OrgSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; error?: string }>;
}) {
  const actor = await requireActor();
  if (!hasOrgPermission(actor.role, "org:manage_settings")) notFound();
  const [org, sp] = await Promise.all([getOrgSettings(actor), searchParams]);
  const tl = await getTranslations("language");
  const t = await getTranslations("admin.settings");
  const ta = await getTranslations("admin");
  return (
    <section className="max-w-xl space-y-8">
      <h1 className="text-2xl font-semibold">{t("title")}</h1>
      {sp.saved && (
        <p role="status" className="rounded border border-green-600 p-2 text-sm">
          {ta("saved")}
        </p>
      )}
      {sp.error && (
        <p role="alert" className="border-destructive text-destructive rounded border p-2 text-sm">
          {await forReader(sp.error)}
        </p>
      )}

      <form action={saveSettingsAction} className="grid gap-4">
        <label className="grid gap-1 text-sm">
          {t("orgName")}
          <Input name="name" defaultValue={org.name} required maxLength={160} />
        </label>
        <label className="grid gap-1 text-sm">
          {t("currency")}
          <select
            name="defaultCurrency"
            defaultValue={org.defaultCurrency}
            className="rounded border px-2 py-2"
          >
            {CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          {t("threshold", { min: MIN_QUADRANT_THRESHOLD, max: MAX_QUADRANT_THRESHOLD })}
          <Input
            name="quadrantThreshold"
            type="number"
            min={MIN_QUADRANT_THRESHOLD}
            max={MAX_QUADRANT_THRESHOLD}
            defaultValue={org.quadrantThreshold}
            required
          />
          <span className="text-muted-foreground">{t("thresholdHelp")}</span>
        </label>
        <fieldset className="grid gap-3 rounded-md border p-3">
          <legend className="px-1 text-sm font-medium">{t("ragLegend")}</legend>
          <label className="grid gap-1 text-sm">
            {t("amber")}
            <Input
              name="ragAmberPct"
              type="number"
              min={1}
              max={150}
              defaultValue={org.ragAmberPct}
              required
            />
          </label>
          <label className="grid gap-1 text-sm">
            {t("red")}
            <Input
              name="ragRedPct"
              type="number"
              min={1}
              max={150}
              defaultValue={org.ragRedPct}
              required
            />
          </label>
          <span className="text-muted-foreground text-sm">{t("ragHelp")}</span>
        </fieldset>
        <fieldset className="grid gap-3 rounded-lg border p-4">
          <legend className="px-1 text-sm font-medium">{t("changeControl")}</legend>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              name="allowChangeSelfApproval"
              defaultChecked={org.allowChangeSelfApproval}
              className="mt-1"
            />
            <span>
              {t("selfApproval")}
              <span className="text-muted-foreground block">{t("selfApprovalHelp")}</span>
            </span>
          </label>
        </fieldset>
        <div>
          <Button type="submit">{t("saveSettings")}</Button>
        </div>
      </form>

      <form action={setOrgLanguageAction} className="grid gap-3 border-t pt-6">
        <label className="grid gap-1 text-sm">
          {tl("default")}
          <select
            name="locale"
            defaultValue={org.defaultLocale}
            className="rounded border px-2 py-2"
          >
            {LOCALES.map((l) => (
              <option key={l} value={l} lang={l}>
                {LOCALE_NAMES[l]}
              </option>
            ))}
          </select>
        </label>
        <p className="text-muted-foreground text-xs">{tl("defaultHelp")}</p>
        <Button type="submit" variant="outline" className="justify-self-start">
          {tl("save")}
        </Button>
      </form>

      <form action={saveLogoAction} className="grid gap-3 border-t pt-6">
        <h2 className="font-medium">{t("logo")}</h2>
        {org.logoUrl ? (
          <Image
            src={org.logoUrl}
            alt={t("logoAlt", { name: org.name })}
            width={160}
            height={64}
            unoptimized
            className="h-16 w-auto object-contain"
          />
        ) : (
          <p className="text-muted-foreground text-sm">{t("noLogo")}</p>
        )}
        <input
          type="file"
          name="logo"
          accept="image/png,image/jpeg,image/webp"
          aria-label={t("logoFile")}
        />
        <p className="text-muted-foreground text-sm">
          {t("logoHelp", { kb: Math.round(MAX_LOGO_BYTES / 1000) })}
        </p>
        <div className="flex gap-2">
          <Button type="submit" variant="outline">
            {t("upload")}
          </Button>
          {org.logoUrl && (
            <Button type="submit" name="remove" value="1" variant="outline">
              {t("removeLogo")}
            </Button>
          )}
        </div>
      </form>
    </section>
  );
}
