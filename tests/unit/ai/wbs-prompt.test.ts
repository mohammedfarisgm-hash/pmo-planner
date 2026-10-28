import { describe, expect, it } from "vitest";
import { WBS_PROMPT_VERSION, WBS_SYSTEM } from "@/lib/ai/prompts/wbs";

describe("the WBS prompt asks for the delivery itself, not just the preparation", () => {
  it("is version 3, so logged generations show which wording produced them", () => {
    expect(WBS_PROMPT_VERSION).toBe("generate-wbs@3");
  });

  it("asks for one execution activity per event day, named like the examples", () => {
    expect(WBS_SYSTEM).toContain("Execute Day 1");
    expect(WBS_SYSTEM).toContain("Execute Day 2");
    expect(WBS_SYSTEM).toMatch(/one activity per day/);
    expect(WBS_SYSTEM).toMatch(/set-up/);
    expect(WBS_SYSTEM).toMatch(/tear-down/);
  });

  it("covers other project types with their own delivery activities", () => {
    expect(WBS_SYSTEM).toMatch(/cut-over/);
    expect(WBS_SYSTEM).toMatch(/Hypercare/);
  });

  it("puts the delivery after the Go-Live Approval gate, and the closing work after the delivery", () => {
    expect(WBS_SYSTEM).toMatch(/depend on "Go-Live Approval"/);
    expect(WBS_SYSTEM).toMatch(/closing activities .* must come after the delivery activities/);
    expect(WBS_SYSTEM).toMatch(/Never end the plan at preparation/);
  });

  it("still asks for the PMBOK standard items by their exact names", () => {
    expect(WBS_SYSTEM).toMatch(/EXACTLY those names/);
    for (const g of ["Charter Sign-off", "Plan Approval", "Go-Live Approval", "Closure Sign-off"])
      expect(WBS_SYSTEM).toContain(g);
  });
});
