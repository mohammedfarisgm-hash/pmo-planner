import { describe, expect, it } from "vitest";
import en from "../../../messages/en.json";
import ar from "../../../messages/ar.json";
import { DEFAULT_LOCALE, LOCALES, chooseLocale, dirOf, intlTag, isLocale } from "@/i18n/config";
import { enumLabel } from "@/i18n/enum-label";
import * as labels from "@/lib/labels";
import { PROJECT_TYPE_LABELS } from "@/lib/plan/project-types";
import { PROGRESS_STATUS_LABEL } from "@/lib/progress/rules";
import { DUE_WINDOW_DAYS, DUE_WINDOW_LABEL } from "@/lib/progress/metrics";

describe("which language a request gets", () => {
  it("a signed-in person's own saved choice wins over everything", () => {
    expect(chooseLocale({ signedIn: true, userLocale: "ar", orgLocale: "en", cookie: "en" })).toBe(
      "ar"
    );
    expect(chooseLocale({ signedIn: true, userLocale: "en", orgLocale: "ar", cookie: "ar" })).toBe(
      "en"
    );
  });

  it("with no saved choice: the language picked on this browser, then the organization's default, then English", () => {
    expect(chooseLocale({ signedIn: true, userLocale: null, orgLocale: "en", cookie: "ar" })).toBe(
      "ar"
    );
    expect(chooseLocale({ signedIn: true, userLocale: null, orgLocale: "ar", cookie: null })).toBe(
      "ar"
    );
    expect(chooseLocale({ signedIn: true, userLocale: null, orgLocale: null })).toBe("en");
  });

  it("a visitor gets the cookie's language, else English; the organization default is not theirs to see", () => {
    expect(chooseLocale({ signedIn: false, cookie: "ar" })).toBe("ar");
    expect(chooseLocale({ signedIn: false, cookie: null, orgLocale: "ar" })).toBe("en");
  });

  it("an unknown value is never a language", () => {
    expect(chooseLocale({ signedIn: true, userLocale: "fr", orgLocale: "de", cookie: "xx" })).toBe(
      DEFAULT_LOCALE
    );
    expect(isLocale("ar")).toBe(true);
    expect(isLocale("fr")).toBe(false);
    expect(isLocale(undefined)).toBe(false);
  });

  it("Arabic is right to left, English left to right", () => {
    expect(dirOf("ar")).toBe("rtl");
    expect(dirOf("en")).toBe("ltr");
  });
});

describe("digits are Western and dates Gregorian, in both languages", () => {
  for (const locale of LOCALES) {
    it(`${locale}: numbers use 0-9, dates the Gregorian calendar`, () => {
      const tag = intlTag(locale);
      const n = new Intl.NumberFormat(tag).format(1234567.89);
      expect(n).toMatch(/^[0-9.,٫٬   ]+$/);
      expect(/[٠-٩۰-۹]/.test(n)).toBe(false);
      const d = new Intl.DateTimeFormat(tag, { dateStyle: "long", timeZone: "UTC" }).format(
        new Date(Date.UTC(2027, 1, 4))
      );
      expect(/[٠-٩۰-۹]/.test(d)).toBe(false);
      expect(d).toContain("2027"); // a Hijri date would say 1448
    });
  }
});

/** "a.b.c" for every leaf. */
function flatten(o: unknown, prefix = ""): Record<string, string> {
  if (typeof o === "string") return { [prefix]: o };
  return Object.entries(o as Record<string, unknown>).reduce(
    (acc, [k, v]) => ({ ...acc, ...flatten(v, prefix ? `${prefix}.${k}` : k) }),
    {} as Record<string, string>
  );
}
const { _review: enReview, ...enBody } = en as Record<string, unknown>;
const { _review: arReview, ...arBody } = ar as Record<string, unknown>;
const enFlat = flatten(enBody);
const arFlat = flatten(arBody);
const placeholders = (s: string) =>
  [...s.matchAll(/\{(\w+)/g)]
    .map((m) => m[1])
    .sort()
    .join(",");

describe("the message files", () => {
  it("Arabic has exactly the keys English has, none empty", () => {
    expect(Object.keys(arFlat).sort()).toEqual(Object.keys(enFlat).sort());
    for (const [k, v] of Object.entries(arFlat)) expect(v.trim(), k).not.toBe("");
  });

  it("every message takes the same parameters in both languages", () => {
    for (const k of Object.keys(enFlat))
      expect(placeholders(arFlat[k]), k).toBe(placeholders(enFlat[k]));
  });

  it("the drafted Arabic says it needs native review, and English carries no such marker", () => {
    expect(String(arReview)).toMatch(/needs native review/i);
    expect(enReview).toBeUndefined();
  });
});

describe("the enum words mirror src/lib/labels.ts", () => {
  const groups = {
    orgRole: labels.ORG_ROLE_LABELS,
    projectRole: labels.PROJECT_ROLE_LABELS,
    projectStatus: labels.PROJECT_STATUS_LABELS,
    changeStatus: labels.CHANGE_REQUEST_STATUS_LABELS,
    aiCapability: labels.AI_CAPABILITY_LABELS,
    aiProvider: labels.AI_PROVIDER_LABELS,
    dependencyType: labels.DEPENDENCY_TYPE_LABELS,
    scheduleBasis: labels.SCHEDULE_BASIS_LABELS,
    templateVisibility: labels.TEMPLATE_VISIBILITY_LABELS,
    auditAction: labels.AUDIT_ACTION_LABELS,
    progressStatus: PROGRESS_STATUS_LABEL,
    projectType: PROJECT_TYPE_LABELS,
  } as const;

  it("English equals the label maps, value for value, and Arabic has every value", () => {
    const enums = (enBody as { enums: Record<string, Record<string, string>> }).enums;
    const arEnums = (arBody as { enums: Record<string, Record<string, string>> }).enums;
    expect(Object.keys(enums).sort()).toEqual(Object.keys(groups).sort());
    for (const [group, map] of Object.entries(groups)) {
      expect(enums[group], group).toEqual(map);
      expect(Object.keys(arEnums[group]).sort(), group).toEqual(Object.keys(map).sort());
    }
  });

  it("enumLabel gives the word, and humanizes a value it does not know (never the raw value)", () => {
    const t = Object.assign((k: string) => enFlat[`enums.${k}`], {
      has: (k: string) => `enums.${k}` in enFlat,
    });
    expect(enumLabel(t, "orgRole", "ORG_ADMIN")).toBe("Org Admin");
    expect(enumLabel(t, "orgRole", "NEW_ROLE")).toBe("New role");
  });
});

describe("words that exist twice (a constant for exports, a message for screens) say the same in English", () => {
  it("the due window", () => {
    const msg = enFlat["myTasks.dueWindow"].replace(
      "{days, plural, one {# day} other {# days}}",
      `${DUE_WINDOW_DAYS} ${Number(DUE_WINDOW_DAYS) === 1 ? "day" : "days"}`
    );
    expect(msg).toBe(DUE_WINDOW_LABEL);
  });
});
