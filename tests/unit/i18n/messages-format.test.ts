import { describe, expect, it } from "vitest";
import { createTranslator } from "use-intl/core";
import en from "../../../messages/en.json";
import ar from "../../../messages/ar.json";
import { intlTag, type Locale } from "@/i18n/config";

/**
 * A message with a mistake in its format (an unclosed brace, a plural with no "other", a tag that is not closed) is only
 * found when a screen draws it, and then the screen shows the key instead of words. This formats EVERY message of both
 * languages, with every plural shape, so such a mistake fails here.
 */
function flatten(o: unknown, prefix = ""): Record<string, string> {
  if (typeof o === "string") return { [prefix]: o };
  return Object.entries(o as Record<string, unknown>).reduce(
    (acc, [k, v]) => ({ ...acc, ...flatten(v, prefix ? `${prefix}.${k}` : k) }),
    {} as Record<string, string>
  );
}

const CATALOGUES: Record<Locale, Record<string, unknown>> = { en, ar };
// One of each plural shape of Arabic (zero, one, two, few, many, other) and of English.
const COUNTS = [0, 1, 2, 3, 11, 100];

/** The values a message asks for: a number for a plural, a word for anything else, a wrapper for each tag. */
function valuesFor(message: string, n: number) {
  const values: Record<string, string | number | ((chunks: string) => string)> = {};
  for (const m of message.matchAll(/\{\s*(\w+)\s*(,\s*(plural|number|selectordinal))?/g))
    values[m[1]] = m[3] ? n : `[${m[1]}]`;
  for (const m of message.matchAll(/<(\w+)>/g)) values[m[1]] = (chunks: string) => `(${chunks})`;
  return values;
}

describe("every message can be formatted", () => {
  for (const locale of ["en", "ar"] as const) {
    const { _review, ...body } = CATALOGUES[locale];
    void _review;
    const messages = flatten(body);
    const t = createTranslator({
      locale: intlTag(locale),
      messages: body as never,
      onError(error) {
        throw error;
      },
    });

    it(`${locale}: all ${Object.keys(messages).length} messages, with every plural shape`, () => {
      const broken: string[] = [];
      for (const [key, message] of Object.entries(messages)) {
        for (const n of /,\s*plural/.test(message) ? COUNTS : [3]) {
          let out = "";
          try {
            out = (t.markup as unknown as (k: string, v: Record<string, unknown>) => string)(
              key,
              valuesFor(message, n)
            );
          } catch (e) {
            broken.push(`${key} (n=${n}): ${String(e).slice(0, 120)}`);
            continue;
          }
          // Nothing of the format itself is left in what a person reads.
          if (/[{}]|\bplural\b|<\/?\w+>/.test(out)) broken.push(`${key} (n=${n}): left "${out}"`);
          if (out.trim() === "") broken.push(`${key} (n=${n}): empty`);
        }
      }
      expect(broken).toEqual([]);
    });
  }

  it("a count in an Arabic plural is written with 0-9", () => {
    const t = createTranslator({ locale: intlTag("ar"), messages: ar as never });
    const text = t("wizard.schedule.confirmDelete" as never, { n: 12 } as never);
    expect(text).toContain("12");
    expect(text).not.toMatch(/[٠-٩]/);
  });
});
