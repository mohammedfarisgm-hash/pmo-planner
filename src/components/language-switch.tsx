import { getLocale, getTranslations } from "next-intl/server";
import { Button } from "@/components/ui/button";
import { LOCALES, LOCALE_NAMES, type Locale } from "@/i18n/config";
import { setLanguageAction } from "@/app/locale-actions";

/** One button per OTHER language, labelled in that language ("العربية" / "English"). */
export async function LanguageSwitch() {
  const current = ((await getLocale()).split("-")[0] ?? "en") as Locale;
  const t = await getTranslations("language");
  return (
    <>
      {LOCALES.filter((l) => l !== current).map((l) => (
        <form key={l} action={setLanguageAction}>
          <input type="hidden" name="locale" value={l} />
          <Button
            type="submit"
            variant="outline"
            size="sm"
            lang={l}
            aria-label={t("switchTo", { name: LOCALE_NAMES[l] })}
          >
            {LOCALE_NAMES[l]}
          </Button>
        </form>
      ))}
    </>
  );
}
