import { describe, expect, it } from "vitest";
import { templatePlan } from "@/lib/plan/templates";
import { builtInContent } from "@/lib/templates/copy";
import {
  countsOf,
  previewOf,
  safeBackPath,
  builtInRef,
  isBuiltInRef,
  builtInTypeOf,
} from "@/lib/templates/view";

describe("safeBackPath: a form field is user input", () => {
  it("keeps a path inside the app, with its query", () => {
    expect(safeBackPath("/templates")).toBe("/templates");
    expect(safeBackPath("/templates?type=CUSTOM&archived=1")).toBe(
      "/templates?type=CUSTOM&archived=1"
    );
    expect(safeBackPath("/projects/abc")).toBe("/projects/abc");
  });
  it("replaces anything that could leave the app", () => {
    for (const bad of [
      "https://evil.example/x",
      "//evil.example",
      "/\\evil.example",
      "\\\\evil.example",
      "javascript:alert(1)",
      "evil.example",
      "",
      "/ok\nLocation: https://evil.example",
      null,
      undefined,
      42,
    ])
      expect(safeBackPath(bad), String(bad)).toBe("/templates");
    expect(safeBackPath("//x", "/dashboard")).toBe("/dashboard");
  });
});

describe("template summaries", () => {
  const content = builtInContent(templatePlan("EVENT_CONFERENCE"));
  it("counts what a template has, with its event days", () => {
    const c = countsOf(content);
    expect(c.eventDays).toBe(2);
    expect(c.gates).toBeGreaterThanOrEqual(4);
    expect(c.activities).toBe(content.activities.length);
  });
  it("previews the placement of event-relative work and indents children", () => {
    const p = previewOf(content);
    const all = p.workstreams.flatMap((w) => w.activities);
    expect(all.find((a) => a.name.startsWith("Venue tear-down"))?.placement).toBe(
      "On the last event day"
    );
    expect(all.find((a) => a.name.startsWith("Venue set-up"))?.placement).toBe(
      "As late as possible before the event"
    );
    expect(all.filter((a) => a.eventDay).map((a) => a.eventDay)).toEqual([1, 2]);
    expect(all.length).toBe(content.activities.length);
  });
  it("refs: a built-in template is addressed by its project type", () => {
    expect(builtInRef("CUSTOM")).toBe("builtin:CUSTOM");
    expect(isBuiltInRef("builtin:CUSTOM")).toBe(true);
    expect(isBuiltInRef("ckabc123")).toBe(false);
    expect(builtInTypeOf("builtin:CUSTOM")).toBe("CUSTOM");
  });
});
