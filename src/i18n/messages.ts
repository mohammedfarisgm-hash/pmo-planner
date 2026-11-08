import type { Locale } from "./config";

/** The message catalogue of a language. Arabic is drafted and marked in its file: "needs native review". */
export async function loadMessages(locale: Locale): Promise<Record<string, unknown>> {
  return (await import(`../../messages/${locale}.json`)).default;
}
