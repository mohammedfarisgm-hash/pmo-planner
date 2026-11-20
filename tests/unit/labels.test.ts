import fs from "node:fs";
import { describe, expect, it } from "vitest";
import {
  AICapability,
  AIProviderId,
  AuditAction,
  ChangeRequestStatus,
  DependencyType,
  OrgRole,
  ProjectRole,
  ProjectStatus,
  ScheduleBasis,
  TemplateVisibility,
} from "@prisma/client";
import {
  AI_CAPABILITY_LABELS,
  AI_PROVIDER_LABELS,
  AUDIT_ACTION_LABELS,
  CHANGE_REQUEST_STATUS_LABELS,
  DEPENDENCY_TYPE_LABELS,
  ORG_ROLE_LABELS,
  PROJECT_ROLE_LABELS,
  PROJECT_STATUS_LABELS,
  SCHEDULE_BASIS_LABELS,
  TEMPLATE_VISIBILITY_LABELS,
  humanize,
  labelOf,
  providerOptions,
} from "@/lib/labels";

// Every database enum value has a readable label. The maps are typed, so a missing one is a compile error; this
// test also catches a label that is just the raw value again.
const ENUMS = [
  ["OrgRole", OrgRole, ORG_ROLE_LABELS],
  ["ProjectRole", ProjectRole, PROJECT_ROLE_LABELS],
  ["ProjectStatus", ProjectStatus, PROJECT_STATUS_LABELS],
  ["ChangeRequestStatus", ChangeRequestStatus, CHANGE_REQUEST_STATUS_LABELS],
  ["AICapability", AICapability, AI_CAPABILITY_LABELS],
  ["AIProviderId", AIProviderId, AI_PROVIDER_LABELS],
  ["DependencyType", DependencyType, DEPENDENCY_TYPE_LABELS],
  ["ScheduleBasis", ScheduleBasis, SCHEDULE_BASIS_LABELS],
  ["TemplateVisibility", TemplateVisibility, TEMPLATE_VISIBILITY_LABELS],
  ["AuditAction", AuditAction, AUDIT_ACTION_LABELS],
] as const;

describe("the choices of a provider select", () => {
  // Found in the running application: the default / fallback selects of the AI settings page listed "OLLAMA".
  it("name every provider as the screens do, never by its database value", () => {
    const ids = Object.values(AIProviderId) as string[];
    const options = providerOptions(ids);
    expect(options.map((o) => o.id)).toEqual(ids);
    for (const o of options) {
      expect(o.label, o.id).toBe(AI_PROVIDER_LABELS[o.id as AIProviderId]);
      expect(o.label, o.id).not.toBe(o.id);
      expect(o.label, o.id).not.toBe(o.id.replace("_", " "));
    }
    expect(providerOptions(["OLLAMA", "AZURE_OPENAI"]).map((o) => o.label)).toEqual([
      "Ollama / OpenAI-compatible",
      "Azure OpenAI",
    ]);
  });

  it("no screen makes a label out of a database value by swapping its underscores", () => {
    // What the AI settings page did. A value is shown through `labelOf` (or `enumLabel` on a translated screen).
    const offenders: string[] = [];
    const SOURCE = /\.tsx?$/;
    const UNDERSCORE_TO_SPACE = /\.replace\(\s*("_"|\/_\/g?)\s*,\s*" "\s*\)/;
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = `${dir}/${e.name}`;
        if (e.isDirectory()) walk(p);
        else if (SOURCE.test(e.name) && UNDERSCORE_TO_SPACE.test(fs.readFileSync(p, "utf8")))
          offenders.push(p);
      }
    };
    // The check itself must see the thing it forbids.
    expect(UNDERSCORE_TO_SPACE.test('v.providerId.replace("_", " ")')).toBe(true);
    expect(UNDERSCORE_TO_SPACE.test('s.toLowerCase().replace(/_/g, " ")')).toBe(true);
    walk("src/app");
    walk("src/components");
    expect(offenders).toEqual([]);
  });
});

describe("enum labels", () => {
  for (const [name, values, labels] of ENUMS) {
    it(`${name}: every value has a label that is not the raw value`, () => {
      const keys = Object.values(values) as string[];
      expect(Object.keys(labels).sort()).toEqual([...keys].sort());
      for (const k of keys) {
        const l = (labels as Record<string, string>)[k];
        expect(l, k).toBeTruthy();
        expect(l, k).not.toBe(k);
        expect(l, k).not.toMatch(/_/);
      }
    });
  }

  it("the roles read as people say them", () => {
    expect(labelOf(ORG_ROLE_LABELS, "ORG_ADMIN")).toBe("Org Admin");
    expect(labelOf(ORG_ROLE_LABELS, "PROJECT_MANAGER")).toBe("Project Manager");
    expect(labelOf(PROJECT_ROLE_LABELS, "CONTRIBUTOR")).toBe("Contributor");
    expect(labelOf(PROJECT_STATUS_LABELS, "BASELINED")).toBe("Baselined");
  });

  it("a value with no label is humanized, never shown raw", () => {
    expect(labelOf(ORG_ROLE_LABELS, "FUTURE_ROLE_NAME")).toBe("Future role name");
    expect(humanize("MONITORING_CONTROLLING")).toBe("Monitoring controlling");
    expect(humanize("")).toBe("");
  });
});
