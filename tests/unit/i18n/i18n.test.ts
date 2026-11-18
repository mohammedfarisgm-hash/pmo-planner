import { describe, expect, it } from "vitest";
import en from "../../../messages/en.json";
import ar from "../../../messages/ar.json";
import {
  DEFAULT_LOCALE,
  LOCALES,
  chooseLocale,
  dirOf,
  intlTag,
  isLocale,
  localeOfTag,
} from "@/i18n/config";
import { enumLabel } from "@/i18n/enum-label";
import * as labels from "@/lib/labels";
import { PM_POSITIONS, PROJECT_SCALE_LABELS, PROJECT_TYPE_LABELS } from "@/lib/plan/project-types";
import { PROCESS_GROUP_LABELS } from "@/lib/plan/types";
import { PROGRESS_STATUS_LABEL } from "@/lib/progress/rules";
import { DUE_WINDOW_DAYS, DUE_WINDOW_LABEL } from "@/lib/progress/metrics";
import { startPassedText } from "@/lib/progress/feasibility-text";
import { ATTITUDE_LABELS, QUADRANT_HINTS, QUADRANT_LABELS } from "@/lib/stakeholders/model";
import { RACI_LABEL, validateRaci, type RaciCell } from "@/lib/raci/model";
import { labeller } from "@/lib/exports/lang";
import { toGanttTasks } from "@/components/gantt/gantt-chart";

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
    quadrant: QUADRANT_LABELS,
    attitude: ATTITUDE_LABELS,
    raciRole: RACI_LABEL,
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

describe("the formatter tag", () => {
  const day = new Date(Date.UTC(2027, 2, 5));
  const options = {
    weekday: "short",
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  } as const;

  it("English dates read day before month, exactly as they did before the screens were translated", () => {
    expect(day.toLocaleDateString(intlTag("en"), options)).toBe(
      day.toLocaleDateString("en-GB", options)
    );
    expect(day.toLocaleDateString(intlTag("en"), options)).toBe("Fri, 05 Mar 2027");
  });

  it("the language is read back from a tag, and an unknown tag is English", () => {
    for (const locale of LOCALES) expect(localeOfTag(intlTag(locale))).toBe(locale);
    expect(localeOfTag("fr-FR")).toBe(DEFAULT_LOCALE);
    expect(localeOfTag("")).toBe(DEFAULT_LOCALE);
  });
});

describe("words that exist twice (a constant for exports, a message for screens) say the same in English", () => {
  const group = (path: string) =>
    Object.fromEntries(
      Object.entries(enFlat)
        .filter(([k]) => k.startsWith(`${path}.`))
        .map(([k, v]) => [k.slice(path.length + 1), v])
    );

  it("process groups, project scales, positions and the quadrant hints", () => {
    expect(group("wizard.wbs.processGroups")).toEqual(PROCESS_GROUP_LABELS);
    expect(group("wizard.intake.scales")).toEqual(PROJECT_SCALE_LABELS);
    expect(Object.values(group("wizard.intake.positions")).sort()).toEqual(
      [...PM_POSITIONS].sort()
    );
    expect(group("stakeholderGrid.hints")).toEqual(QUADRANT_HINTS);
  });

  it("what is wrong with a RACI row: the screen's words are the rule's own words", () => {
    const items = [
      { id: "none", wbsCode: "1.1", name: "Nobody" },
      { id: "two", wbsCode: "1.2", name: "Two heads" },
      { id: "gate", wbsCode: "1.3", name: "Gate", isGate: true, approverStakeholderId: "s3" },
    ];
    const cells: RaciCell[] = [
      { activityId: "two", stakeholderId: "s1", role: "ACCOUNTABLE" },
      { activityId: "two", stakeholderId: "s2", role: "ACCOUNTABLE" },
      { activityId: "two", stakeholderId: "s3", role: "RESPONSIBLE" },
      { activityId: "gate", stakeholderId: "s1", role: "ACCOUNTABLE" },
      { activityId: "gate", stakeholderId: "s2", role: "RESPONSIBLE" },
    ];
    const found = validateRaci(items, cells);
    expect(found.map((v) => v.kind).sort()).toEqual([
      "APPROVER_NOT_ACCOUNTABLE",
      "MULTIPLE_ACCOUNTABLE",
      "NO_ACCOUNTABLE",
      "NO_RESPONSIBLE",
    ]);
    for (const v of found) {
      const item = items.find((i) => i.id === v.activityId)!;
      const reason = enFlat[`raci.violations.${v.kind}`].replace("{n}", "2");
      const whole = enFlat["raci.violation"]
        .replace("{activity}", `${item.wbsCode} ${item.name}`)
        .replace("{reason}", reason);
      expect(whole, v.kind).toBe(v.message);
    }
  });

  it("the marker rows of the Gantt chart", () => {
    const rows = [
      {
        id: "a",
        parentId: null,
        code: "1.1",
        name: "Work",
        kind: "task" as const,
        start: "2027-04-12",
        end: "2027-04-14",
        dependsOn: [],
        isCritical: false,
        baselineStart: "2027-04-12",
        baselineEnd: "2027-04-13",
        actualStart: "2027-04-12",
        actualEnd: null,
      },
    ];
    const fill = (key: string, values: Record<string, string | number>) =>
      Object.entries(values).reduce(
        (text, [k, v]) =>
          text
            .replace(
              `{${k}, plural, one {# day} other {# days}}`,
              `${v} ${v === 1 ? "day" : "days"}`
            )
            .replace(`{${k}}`, String(v)),
        enFlat[`gantt.${key}`]
      );
    const names = (eventDays: string[]) =>
      toGanttTasks(rows, new Set(), {
        today: "2027-04-13",
        showBaseline: true,
        showActual: true,
        baselineLabel: "v2",
        eventDays,
      }).map((t) => t.name.trim());
    expect(names(["2027-06-03", "2027-06-04", "2027-06-05"])).toEqual([
      fill("today", { day: "2027-04-13" }),
      fill("eventRange", { n: 3, first: "2027-06-03", last: "2027-06-05" }),
      "1.1 Work",
      fill("baselineOf", { label: "v2" }),
      fill("actual", {}),
    ]);
    expect(names(["2027-06-03"])[1]).toBe(fill("eventOneDay", { n: 1, first: "2027-06-03" }));
  });

  it("the note about an earliest start that has passed keeps its English, and its dates in Arabic", () => {
    expect(startPassedText("2027-03-01", "2027-04-12")).toBe(
      "The earliest start (2027-03-01) has passed, so work is counted from today (2027-04-12)."
    );
    const arabic = startPassedText("2027-03-01", "2027-04-12", (d) => d, labeller("ar"));
    expect(arabic).toMatch(/[؀-ۿ]/);
    expect(arabic).toContain("2027-03-01");
    expect(arabic).toContain("2027-04-12");
    expect(arabic).not.toMatch(/[A-Za-z]{2,}/);
  });

  it("the due window", () => {
    const msg = enFlat["myTasks.dueWindow"].replace(
      "{days, plural, one {# day} other {# days}}",
      `${DUE_WINDOW_DAYS} ${Number(DUE_WINDOW_DAYS) === 1 ? "day" : "days"}`
    );
    expect(msg).toBe(DUE_WINDOW_LABEL);
  });
});
