/**
 * Languages. No language segment in the URL: the language is a per-person choice (`User.locale`), with the organization's
 * default (`Organization.defaultLocale`) until they choose, and a cookie for people who are not signed in.
 * Digits are always Western (0-9) and dates always Gregorian, in both languages: `intlTag` carries that into every
 * `Intl` formatter.
 */
export const LOCALES = ["en", "ar"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "en";
export const LOCALE_COOKIE = "pmo_locale";

/** Each language in its own script, for the language switch. */
export const LOCALE_NAMES: Record<Locale, string> = { en: "English", ar: "العربية" };

/**
 * A one-letter mark for the Arabic copy of something, where the language's whole name does not fit (the row of CSV links on
 * the Exports page): the first letter of the name without its article, "ع", the usual short form on a language switch.
 * The link said "ل" (the article's second letter), which means nothing.
 */
export const ARABIC_MARK = LOCALE_NAMES.ar.replace(/^ال/, "").slice(0, 1);

export const isLocale = (v: unknown): v is Locale =>
  typeof v === "string" && (LOCALES as readonly string[]).includes(v);

export const dirOf = (locale: Locale): "ltr" | "rtl" => (locale === "ar" ? "rtl" : "ltr");

/**
 * The tag every formatter uses: the language, Western digits, Gregorian calendar. English is British English, so a day
 * reads "Mon, 12 Apr 2027" (day before month), as it always has on these screens and in the exports.
 */
const FORMAT_LANGUAGE: Record<Locale, string> = { en: "en-GB", ar: "ar" };
export const intlTag = (locale: Locale): string =>
  `${FORMAT_LANGUAGE[locale]}-u-nu-latn-ca-gregory`;

/** The language of a formatter tag (the tag is what `useLocale()` and `getLocale()` return). */
export function localeOfTag(tag: string): Locale {
  const language = tag.split("-")[0];
  return isLocale(language) ? language : DEFAULT_LOCALE;
}

/**
 * The language of a request: a signed-in person's own saved choice, else the language they picked on this browser (the
 * cookie: it is also what a visitor on the sign-in page has), else the organization's default (signed in), else English.
 */
export function chooseLocale(input: {
  signedIn: boolean;
  userLocale?: string | null;
  orgLocale?: string | null;
  cookie?: string | null;
}): Locale {
  if (input.signedIn && isLocale(input.userLocale)) return input.userLocale;
  if (isLocale(input.cookie)) return input.cookie;
  if (input.signedIn && isLocale(input.orgLocale)) return input.orgLocale;
  return DEFAULT_LOCALE;
}
