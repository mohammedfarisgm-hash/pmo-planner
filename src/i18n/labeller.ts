import { useLocale } from "next-intl";
import { labeller, type L } from "@/lib/exports/lang";
import { localeOfTag } from "./config";

/**
 * The labeller of the person's language, for the sentences that `src/lib` builds from figures (the preparation count, the
 * contingency, the RAG reasons...): the same function, and the same Arabic (`src/lib/exports/labels-ar.ts`), as the
 * exports use, so a screen and a file never word one fact in two ways. Works in server and client components.
 */
export function useLabeller(): L {
  return labeller(localeOfTag(useLocale()));
}
