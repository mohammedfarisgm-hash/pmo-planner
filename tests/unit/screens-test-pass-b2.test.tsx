import { describe, expect, it, vi } from "vitest";
import type { ReadinessView } from "@/lib/progress/view-types";
import { ReviewStep, type ReviewData } from "@/components/wizard/review-step";
import { WizardShell } from "@/components/wizard/wizard-shell";
import { renderIn, textOf } from "../helpers/intl";

/**
 * Slice B2: what the test pass of the running application saw but slice B did not fix. Each test is one of those things.
 */
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }) }));
vi.mock("@/app/(app)/projects/governance-actions", () => ({
  saveCommsAction: async () => ({}),
  saveRaciAction: async () => ({}),
  saveRisksAction: async () => ({}),
}));
vi.mock("@/lib/auth/session", () => ({
  requireActor: async () => ({ userId: "u1", organizationId: "o1", role: "PROJECT_MANAGER" }),
}));
vi.mock("@/server/projects", () => ({
  getProject: async (_actor: unknown, id: string) => {
    if (id !== "p1") throw new Error("not this project");
    return { id: "p1", name: "Annual Partner Conference" };
  },
}));
vi.mock("@/app/(app)/projects/tracking-actions", () => ({
  acceptSuggestedApproversAction: async () => ({}),
  approveBaselineAction: async () => ({}),
  chooseApproverAction: async () => ({}),
  refreshReadinessAction: async () => ({}),
}));

const readiness = (over: Partial<ReadinessView>): ReadinessView =>
  ({
    blockers: [],
    warnings: [],
    missedFinish: null,
    canApprove: true,
    needsAcknowledgement: false,
    baselined: false,
    nextVersion: 1,
    gates: [],
    milestones: [],
    canBaseline: true,
    ...over,
  }) as ReadinessView;

const step7 = (r: ReadinessView) => {
  const data: ReviewData = {
    keys: { raci: "r", risks: "r", comms: "c" },
    raci: { activities: [], stakeholders: [], cells: [], violationCount: 0 },
    risks: { rows: [], workstreams: [], activities: [] },
    comms: { rows: [], stakeholders: [], meetings: [], hasTimeline: true },
    readiness: r,
  };
  return renderIn("en", <ReviewStep projectId="p" reached={7} canEdit data={data} />);
};
/** The label of the "Milestones and gates" tab. */
const gatesTab = (html: string) =>
  textOf(
    "<button" +
      html
        .split("<button")
        .find((b) => b.includes("Milestones and gates"))!
        .split("</button>")[0]
  );

describe("Step 7's Milestones and gates tab counts only what it lists", () => {
  const blocker = {
    kind: "REPLAN_UNCONFIRMED",
    message:
      "The schedule has changed since the plan was last accepted: confirm the re-plan first.",
  } as const;

  it("before the baseline, the blockers it lists are the ones it counts", () => {
    const html = step7(readiness({ blockers: [blocker as never] }));
    expect(gatesTab(html)).toBe("Milestones and gates (1 to fix)");
    expect(textOf(html)).toContain("confirm the re-plan first");
  });

  it("on a baselined project it lists nothing to fix, so it counts nothing", () => {
    // Seen in slice B: a baselined project's tab said "(1 to fix)" and the tab said only "already baselined".
    const html = step7(
      readiness({ baselined: true, blockers: [blocker as never], nextVersion: 2 })
    );
    expect(gatesTab(html)).toBe("Milestones and gates");
    expect(textOf(html)).not.toContain("confirm the re-plan first");
    expect(textOf(html)).not.toMatch(/to fix/);
  });

  it("with nothing to fix it says nothing", () => {
    expect(gatesTab(step7(readiness({})))).toBe("Milestones and gates");
  });
});

describe("the wizard's heading", () => {
  const heading = (html: string) =>
    textOf(
      html
        .split("<h1")[1]
        .split("</h1>")[0]
        .replace(/^[^>]*>/, "")
    );
  const shell = (projectId: string | null) => (
    <WizardShell projectId={projectId} step={3} reached={3}>
      <p>step</p>
    </WizardShell>
  );

  it("is the project's name on every step of a project that exists", async () => {
    // Seen in slice B: it said "New project" on all seven steps of an existing project.
    const { default: WizardStepLayout } =
      await import("@/app/(app)/projects/[projectId]/wizard/[step]/layout");
    for (const step of ["1", "3", "7"]) {
      const page = await WizardStepLayout({
        children: shell("p1"),
        params: Promise.resolve({ projectId: "p1", step }),
      });
      expect(heading(renderIn("en", page))).toBe("Annual Partner Conference");
      expect(heading(renderIn("ar", page))).toBe("Annual Partner Conference");
    }
  });

  it('is "New project" on the new-project form, where there is no project yet', () => {
    expect(heading(renderIn("en", shell(null)))).toBe("New project");
    expect(heading(renderIn("ar", shell(null)))).toBe("مشروع جديد");
  });
});
