import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import en from "../../messages/en.json";
import ar from "../../messages/ar.json";
import { intlTag, type Locale } from "@/i18n/config";

const MESSAGES = { en, ar } as const;

/**
 * Renders a component to HTML the way a page of that language would: the same messages and the same formatter tag as the
 * application gives next-intl. For unit tests of components that take their words from the message files.
 */
export function renderIn(locale: Locale, element: ReactElement): string {
  return renderToStaticMarkup(
    <NextIntlClientProvider
      locale={intlTag(locale)}
      messages={MESSAGES[locale] as never}
      timeZone="UTC"
      onError={(error) => {
        throw error;
      }}
    >
      {element}
    </NextIntlClientProvider>
  );
}

/** The text of rendered HTML: tags removed, entities for quotes and ampersands turned back. */
export function textOf(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}
