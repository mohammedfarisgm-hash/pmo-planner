import { describe, expect, it } from "vitest";
import { PROJECT_TYPES } from "@/lib/plan/project-types";
import { ensureStandardItems } from "@/lib/plan/standard";
import { templatePlan } from "@/lib/plan/templates";
import { isGenericProfile, profileForOwnerRole } from "@/lib/stakeholders/roles";
import { DEFAULT_ROLES } from "@/lib/stakeholders/suggest";

/**
 * A role the plan names and the register lacks is added with words of its own. The fallback sentence made from the name
 * ("Owns the steering committee work in the plan and reports progress to the Project Manager") is for roles nobody has
 * described; no owner role of a built-in plan may get it.
 */
describe("the profile of an owner role added to the register", () => {
  const roles = new Set<string>();
  for (const type of PROJECT_TYPES)
    for (const a of ensureStandardItems(templatePlan(type)).activities)
      if (a.ownerRole.trim()) roles.add(a.ownerRole.trim());

  it("every owner role of every built-in plan has words of its own", () => {
    expect(roles.size).toBeGreaterThan(30);
    const generic = [...roles].filter((r) => isGenericProfile(profileForOwnerRole(r)));
    expect(generic).toEqual([]);
    for (const r of roles) {
      const p = profileForOwnerRole(r);
      expect(p.roleTitle.length, r).toBeGreaterThan(10);
      expect(p.concerns.length, r).toBeGreaterThan(10);
      expect(p.engagementStrategy.length, r).toBeGreaterThan(10);
      expect(p.roleTitle, r).not.toMatch(/reports progress to the Project Manager/);
    }
  });

  it("the Steering Committee oversees and approves: power 5, interest 4", () => {
    const p = profileForOwnerRole("Steering Committee");
    expect(p.roleTitle).toBe("Oversees the project and approves key decisions");
    expect(p.power).toBe(5);
    expect(p.interest).toBe(4);
    // the suggested default stakeholder says the same
    const suggested = DEFAULT_ROLES.find((r) => r.name === "Steering Committee")!;
    expect(suggested.role).toBe(p.roleTitle);
    expect([suggested.power, suggested.interest]).toEqual([5, 4]);
  });

  it("the Sponsor and the Project Manager sit where they belong; a working role keeps the usual 3 / 4", () => {
    expect(profileForOwnerRole("Project Sponsor")).toMatchObject({ power: 5, interest: 5 });
    expect(profileForOwnerRole("Project Manager")).toMatchObject({ power: 4, interest: 5 });
    const working = profileForOwnerRole("Programme Lead");
    expect(working.power).toBeUndefined();
    expect(working.interest).toBeUndefined();
  });

  it("a role nobody has described still gets a sentence made from its name, and is known as the fallback", () => {
    const p = profileForOwnerRole("Drone Pilot");
    expect(p.roleTitle).toBe(
      "Owns the drone pilot work in the plan and reports progress to the Project Manager"
    );
    expect(isGenericProfile(p)).toBe(true);
  });
});
