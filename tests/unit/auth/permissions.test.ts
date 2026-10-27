import { describe, expect, it } from "vitest";
import {
  assertOrgPermission,
  effectiveProjectRole,
  ForbiddenError,
  hasOrgPermission,
  hasProjectPermission,
} from "@/lib/auth/permissions";

describe("org-level permissions", () => {
  it("only ORG_ADMIN manages users, AI, library, calendars", () => {
    for (const p of [
      "org:manage_users",
      "org:manage_ai",
      "org:manage_library",
      "org:manage_calendars",
    ] as const) {
      expect(hasOrgPermission("ORG_ADMIN", p)).toBe(true);
      expect(hasOrgPermission("PROJECT_MANAGER", p)).toBe(false);
      expect(hasOrgPermission("TEAM_MEMBER", p)).toBe(false);
      expect(hasOrgPermission("VIEWER", p)).toBe(false);
    }
  });
  it("PROJECT_MANAGER can create projects; TEAM_MEMBER and VIEWER cannot", () => {
    expect(hasOrgPermission("PROJECT_MANAGER", "project:create")).toBe(true);
    expect(hasOrgPermission("TEAM_MEMBER", "project:create")).toBe(false);
    expect(hasOrgPermission("VIEWER", "project:create")).toBe(false);
  });
  it("assertOrgPermission throws ForbiddenError", () => {
    expect(() => assertOrgPermission("VIEWER", "org:manage_users")).toThrow(ForbiddenError);
  });
});

describe("project-level permissions", () => {
  it("ORG_ADMIN has full access to any project", () => {
    expect(hasProjectPermission({ orgRole: "ORG_ADMIN" }, "project:delete")).toBe(true);
    expect(
      hasProjectPermission({ orgRole: "ORG_ADMIN", projectRole: "VIEWER" }, "project:edit")
    ).toBe(true);
  });
  it("owner PM has full edit rights", () => {
    const ctx = { orgRole: "PROJECT_MANAGER" as const, isOwner: true };
    expect(hasProjectPermission(ctx, "project:edit")).toBe(true);
    expect(hasProjectPermission(ctx, "project:baseline")).toBe(true);
  });
  it("a PM with no relation to a project has no access", () => {
    expect(hasProjectPermission({ orgRole: "PROJECT_MANAGER" }, "project:view")).toBe(false);
  });
  it("a TEAM_MEMBER without membership has no access", () => {
    expect(hasProjectPermission({ orgRole: "TEAM_MEMBER" }, "project:view")).toBe(false);
  });
  it("project role can elevate a TEAM_MEMBER to editor", () => {
    const ctx = { orgRole: "TEAM_MEMBER" as const, projectRole: "EDITOR" as const };
    expect(hasProjectPermission(ctx, "project:edit")).toBe(true);
    expect(hasProjectPermission(ctx, "project:delete")).toBe(false);
  });
  it("project role can restrict a PM to read-only on someone else's project", () => {
    const ctx = { orgRole: "PROJECT_MANAGER" as const, projectRole: "VIEWER" as const };
    expect(hasProjectPermission(ctx, "project:view")).toBe(true);
    expect(hasProjectPermission(ctx, "project:edit")).toBe(false);
  });
  it("CONTRIBUTOR can update progress and comment but not edit structure", () => {
    const ctx = { orgRole: "TEAM_MEMBER" as const, projectRole: "CONTRIBUTOR" as const };
    expect(hasProjectPermission(ctx, "project:update_progress")).toBe(true);
    expect(hasProjectPermission(ctx, "project:comment")).toBe(true);
    expect(hasProjectPermission(ctx, "project:edit")).toBe(false);
  });
  it("org VIEWER can never be elevated above read-only", () => {
    const ctx = { orgRole: "VIEWER" as const, projectRole: "OWNER" as const };
    expect(effectiveProjectRole(ctx)).toBe("VIEWER");
    expect(hasProjectPermission(ctx, "project:edit")).toBe(false);
    expect(hasProjectPermission(ctx, "project:export")).toBe(true);
  });
  it("the project owner keeps OWNER even with a lower explicit role", () => {
    const ctx = {
      orgRole: "PROJECT_MANAGER" as const,
      isOwner: true,
      projectRole: "VIEWER" as const,
    };
    expect(effectiveProjectRole(ctx)).toBe("OWNER");
  });
});
