import "server-only";
import { requestLocale } from "@/i18n/request";
import { labeller, type L } from "@/lib/exports/lang";
import { screenLine, screenText } from "@/lib/screen-text";

/**
 * The words of the person this request answers. Services and rules write their sentences in English and do not know who
 * is reading; the edge of the server (a server action, a page that shows a "saved" or "error" text from the address, the
 * generation route) says them again in that person's language. English, and a sentence `screenText` does not know, come
 * back exactly as they were.
 */
export async function readerLabeller(): Promise<L> {
  return labeller(await requestLocale());
}

/** One sentence in the reader's language. */
export async function forReader(text: string): Promise<string> {
  return screenText(text, await readerLabeller());
}

/** What a server action answers with (`{ ok, error | message, ... }`), its sentences in the reader's language. */
export async function answerForReader<T extends object>(answer: T): Promise<T> {
  return screenLine(answer, await readerLabeller());
}
