import { describe, expect, it } from "vitest";
import {
  DEFAULT_QUADRANT_THRESHOLD,
  logoDataUrlError,
  MAX_LOGO_BYTES,
  orgSettingsSchema,
} from "@/lib/org/settings";
import { filterProjects, parseProjectFilter } from "@/lib/projects/filter";
import { hasOrgPermission } from "@/lib/auth/permissions";

const dataUrl = (mime: string, bytes: number[]) =>
  `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

describe("org settings schema", () => {
  const ok = { name: "Acme", defaultCurrency: "USD", quadrantThreshold: 4 };
  it("defaults the quadrant threshold to 4", () => {
    expect(DEFAULT_QUADRANT_THRESHOLD).toBe(4);
  });
  it("accepts 2..5 and rejects everything else", () => {
    for (const n of [2, 3, 4, 5])
      expect(orgSettingsSchema.safeParse({ ...ok, quadrantThreshold: n }).success).toBe(true);
    for (const n of [0, 1, 6, 3.5, -4, Number.NaN])
      expect(orgSettingsSchema.safeParse({ ...ok, quadrantThreshold: n }).success).toBe(false);
  });
  it("needs a name and a known currency", () => {
    expect(orgSettingsSchema.safeParse({ ...ok, name: "  " }).success).toBe(false);
    expect(orgSettingsSchema.safeParse({ ...ok, defaultCurrency: "XXX" }).success).toBe(false);
  });
});

describe("logo validation", () => {
  it("accepts a real PNG data URL", () => {
    expect(logoDataUrlError(dataUrl("image/png", PNG))).toBeNull();
  });
  it("rejects SVG (can carry script) and other types", () => {
    expect(
      logoDataUrlError(`data:image/svg+xml;base64,${Buffer.from("<svg/>").toString("base64")}`)
    ).toMatch(/PNG, JPEG or WebP/);
    expect(logoDataUrlError("data:text/html;base64,PGI+")).toMatch(/PNG, JPEG or WebP/);
    expect(logoDataUrlError("https://example.test/logo.png")).toMatch(/PNG, JPEG or WebP/);
  });
  it("rejects bytes that do not match the declared type", () => {
    expect(logoDataUrlError(dataUrl("image/png", [0x3c, 0x73, 0x76, 0x67, 0x3e]))).toMatch(
      /does not match/
    );
    expect(logoDataUrlError(dataUrl("image/jpeg", PNG))).toMatch(/does not match/);
  });
  it("rejects oversized images", () => {
    expect(
      logoDataUrlError(dataUrl("image/png", [...PNG, ...new Array(MAX_LOGO_BYTES).fill(0)]))
    ).toMatch(/KB or smaller/);
  });
});

describe("only Org Admins manage settings", () => {
  it("grants org:manage_settings to ORG_ADMIN only", () => {
    expect(hasOrgPermission("ORG_ADMIN", "org:manage_settings")).toBe(true);
    for (const r of ["PROJECT_MANAGER", "TEAM_MEMBER", "VIEWER"] as const)
      expect(hasOrgPermission(r, "org:manage_settings")).toBe(false);
  });
});

describe("project list filters", () => {
  const list = [
    { name: "Annual Conference", status: "DRAFT", type: "EVENT_CONFERENCE" },
    { name: "CRM rollout", status: "PLANNING", type: "IT_IMPLEMENTATION" },
    { name: "Office move", status: "DRAFT", type: "OFFICE_RELOCATION" },
  ];
  it("filters by name (case-insensitive), status and type together", () => {
    const f = (p: Record<string, string>) =>
      filterProjects(list, parseProjectFilter(p)).map((x) => x.name);
    expect(f({})).toHaveLength(3);
    expect(f({ q: "CONF" })).toEqual(["Annual Conference"]);
    expect(f({ status: "DRAFT" })).toEqual(["Annual Conference", "Office move"]);
    expect(f({ status: "DRAFT", type: "OFFICE_RELOCATION" })).toEqual(["Office move"]);
  });
  it("ignores unknown values instead of failing, and takes the first of repeated params", () => {
    expect(parseProjectFilter({ status: "HACKED", type: "nope" })).toEqual({
      q: "",
      status: "",
      type: "",
    });
    expect(parseProjectFilter({ q: ["a", "b"] }).q).toBe("a");
  });
});
