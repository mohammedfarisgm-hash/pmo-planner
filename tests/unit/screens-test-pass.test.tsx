import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { ARABIC_MARK, LOCALE_NAMES } from "@/i18n/config";
import { changeImpactSchema } from "@/lib/change/impact";
import { labeller } from "@/lib/exports/lang";
import { isKnownScreenText, screenText } from "@/lib/screen-text";
import { BUILT_IN_DESCRIPTION } from "@/lib/templates/view";
import { ChangeRequestCard } from "@/components/change/change-request-card";
import { ImpactView } from "@/components/change/impact-view";
import { TemplateDescription } from "@/components/templates/template-description";
import { ReplanPanel } from "@/components/tracking/replan-panel";
import { renderIn, textOf } from "../helpers/intl";

/**
 * What a walk through the running application found (Phase 10, slice B: every role, both languages, both themes). Each
 * test is one thing a person saw that was wrong; the fixes are in the files named here.
 */
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/app/(app)/projects/tracking-actions", () => ({ confirmReplanAction: async () => ({}) }));
vi.mock("@/app/(app)/projects/change-actions", () => ({
  approveChangeAction: async () => ({}),
  refreshChangeAction: async () => ({}),
  rejectChangeAction: async () => ({}),
  withdrawChangeAction: async () => ({}),
}));

const AR = labeller("ar");
const EN = labeller("en");
const ARABIC = /[؀-ۿ]/;
const read = (file: string) => fs.readFileSync(file, "utf8");

describe("a change request's card after the decision", () => {
  const impact = changeImpactSchema.parse({
    summary: ['Add activity "Second technical rehearsal" (3.7), 2 working days, 1 link'],
    droppedLinks: [],
    repairs: [
      "3.7 Second technical rehearsal: Responsible Project Manager, Accountable Steering Committee (filled in from the default RACI).",
    ],
    finish: {
      before: "2027-05-03",
      after: "2027-05-03",
      shiftWorkingDays: 0,
      baseline: "2027-05-03",
      requested: "2027-05-03",
      fitsBefore: true,
      fitsAfter: true,
      shortfallDaysAfter: 0,
    },
    criticalPath: { before: 9, after: 9, joined: [], left: [] },
    activities: { before: 41, after: 42, added: 1, removed: 0 },
    changes: [],
    conflicts: [],
    blockers: [],
    missedFinish: null,
  });
  type Decision = "PENDING" | "APPROVED" | "REJECTED" | "WITHDRAWN";
  const html = (locale: "en" | "ar", decision?: Decision) =>
    renderIn(locale, <ImpactView impact={impact} decision={decision} />);
  /** The heading of the "what approval fills in" block: what stands before its list. */
  const title = (locale: "en" | "ar", decision?: Decision) => {
    const block = html(locale, decision).split('data-testid="impact-repairs"')[1] ?? "";
    return textOf(block.slice(block.indexOf(">") + 1, block.indexOf("<ul")));
  };

  it("a preview and a waiting request say what approval WILL fill in", () => {
    expect(title("en")).toBe("Approval will fill in");
    expect(title("en", "PENDING")).toBe("Approval will fill in");
  });

  it("an approved request says what approval filled in, not what it will", () => {
    // Seen on the card of an approved request: "Approval will fill in", under "Approved by ... creating baseline version 2".
    expect(title("en", "APPROVED")).toBe("Approval filled in");
    // the list itself is unchanged
    expect(textOf(html("en", "APPROVED"))).toContain("3.7 Second technical rehearsal");
  });

  it("a rejected or withdrawn request says what approval would have filled in", () => {
    for (const d of ["REJECTED", "WITHDRAWN"] as const)
      expect(title("en", d)).toBe("Approval would have filled in");
  });

  it("the three are three different sentences in Arabic too", () => {
    expect(title("ar", "PENDING")).toBe("سيكمله الاعتماد");
    expect(title("ar", "APPROVED")).toBe("أكمله الاعتماد");
    expect(title("ar", "REJECTED")).toBe("كان الاعتماد سيكمله");
    expect(title("ar", "WITHDRAWN")).toBe("كان الاعتماد سيكمله");
  });

  it("the card of a request gives its impact the request's own decision", () => {
    const card = (status: Decision) =>
      textOf(
        renderIn(
          "en",
          <ChangeRequestCard
            projectId="p"
            nextVersion={3}
            request={{
              id: "r1",
              number: 1,
              title: "Add a second rehearsal",
              reason: "The client asked for one more technical rehearsal before the event.",
              status,
              needsRefresh: false,
              baseVersion: 1,
              raisedByName: "Priya Manager",
              createdAt: "2026-11-19T19:31:00.000Z",
              refreshedAt: null,
              decidedByName: status === "PENDING" ? null : "Alex Admin",
              decidedAt: status === "PENDING" ? null : "2026-11-19T19:38:00.000Z",
              decisionComment: null,
              selfApproved: false,
              selfApprovalReason: null,
              acknowledgementReason: null,
              resultingVersion: status === "APPROVED" ? 2 : null,
              operations: [],
              impact,
              impactHash: "h",
              can: { approve: false, reject: false, withdraw: false, refresh: false },
              approveBlockedReason: null,
              needsSelfApprovalReason: false,
            }}
          />
        )
      );
    expect(card("PENDING")).toContain("Approval will fill in");
    expect(card("APPROVED")).toContain("Approval filled in");
    expect(card("APPROVED")).not.toContain("will fill in");
    expect(card("REJECTED")).toContain("Approval would have filled in");
    expect(card("WITHDRAWN")).toContain("Approval would have filled in");
  });
});

describe("the re-plan panel", () => {
  const replan = {
    changes: [
      {
        id: "a",
        wbsCode: "1.1",
        name: "Project Charter",
        kinds: ["moved", "resized"],
        before: { start: "2026-11-22", finish: "2026-11-24" },
        after: { start: "2026-11-22", finish: "2026-11-23" },
        startShiftDays: 0,
        finishShiftDays: -1,
      },
    ],
    conflicts: [],
    hash: "h",
    feasibility: null,
  } as never;
  const panel = (locale: "en" | "ar", canEdit: boolean) =>
    renderIn(locale, <ReplanPanel projectId="p" replan={replan} canEdit={canEdit} />);

  it("someone who can edit is told to review and accept, and has the button", () => {
    const html = panel("en", true);
    expect(textOf(html)).toContain("Review the new dates, then accept them.");
    expect(html).toContain("<button");
  });

  it("someone who cannot edit is not told to accept: there is no button for them to do it with", () => {
    // Seen as a team member and as a viewer: "Review the new dates, then accept them." with nothing to press.
    const html = panel("en", false);
    const text = textOf(html);
    expect(html).not.toContain("<button");
    expect(text).not.toContain("then accept them");
    expect(text).toContain(
      "Someone who can edit the project reviews the new dates and accepts them."
    );
    expect(text).toContain("The baseline stays exactly as it was.");
    const ar = textOf(panel("ar", false));
    expect(ar).toContain("يراجع التواريخ الجديدة ويقبلها من يملك صلاحية تعديل المشروع.");
    expect(ar).not.toContain("راجع التواريخ الجديدة ثم اقبلها");
  });
});

describe("a built-in template's description", () => {
  const shown = (locale: "en" | "ar", description: string) =>
    textOf(renderIn(locale, <TemplateDescription description={description} />));

  it("is a sentence the screens know, with Arabic that leaves only the standard's name in Latin letters", () => {
    expect(isKnownScreenText(BUILT_IN_DESCRIPTION)).toBe(true);
    expect(screenText(BUILT_IN_DESCRIPTION, EN)).toBe(BUILT_IN_DESCRIPTION);
    const ar = screenText(BUILT_IN_DESCRIPTION, AR);
    expect(ar).toMatch(ARABIC);
    expect(ar.replace("PMBOK", "")).not.toMatch(/[A-Za-z]{2,}/);
  });

  it("is said in the reader's language on the library pages (13 cards of an Arabic library were English)", () => {
    expect(shown("en", BUILT_IN_DESCRIPTION)).toBe(BUILT_IN_DESCRIPTION);
    expect(shown("ar", BUILT_IN_DESCRIPTION)).toBe(screenText(BUILT_IN_DESCRIPTION, AR));
    expect(shown("ar", BUILT_IN_DESCRIPTION)).not.toContain("built-in plan");
  });

  it("what a person typed is shown as typed, and an empty description shows nothing", () => {
    const typed = "Our yearly partner conference, two days, with a gala dinner.";
    expect(shown("ar", typed)).toBe(typed);
    expect(shown("en", typed)).toBe(typed);
    expect(renderIn("ar", <TemplateDescription description="" />)).toBe("");
  });

  it("the library service and both pages use that sentence and that component", () => {
    expect(read("src/server/templates.ts")).toContain("description: BUILT_IN_DESCRIPTION,");
    for (const page of [
      "src/app/(app)/templates/page.tsx",
      "src/app/(app)/templates/[ref]/page.tsx",
    ]) {
      expect(read(page), page).toContain("<TemplateDescription description={t.description}");
      expect(read(page), page).not.toMatch(/\{t\.description\}<\/p>/);
    }
  });
});

describe("the Arabic copy of a CSV on the Exports page", () => {
  it("is marked with the letter Arabic is abbreviated to, not with a letter of the article", () => {
    // The eight links read "ل".
    expect(ARABIC_MARK).toBe("ع");
    expect(LOCALE_NAMES.ar.startsWith("ال")).toBe(true);
    expect(ARABIC_MARK).toBe(LOCALE_NAMES.ar[2]);
    const page = read("src/app/(app)/projects/[projectId]/(workspace)/exports/page.tsx");
    expect(page).toContain("{ARABIC_MARK}");
    expect(page).not.toContain("LOCALE_NAMES.ar.slice(");
  });
});

describe("a tab of the project workspace", () => {
  const dir = "src/app/(app)/projects/[projectId]/(workspace)";
  const pages = (d: string): string[] =>
    fs
      .readdirSync(d, { withFileTypes: true })
      .flatMap((e) =>
        e.isDirectory()
          ? pages(path.join(d, e.name))
          : e.name === "page.tsx"
            ? [path.join(d, e.name)]
            : []
      );

  it("has no main heading and no way back of its own: the layout above it has both", () => {
    // The Team tab repeated the "All projects" link and had a second <h1>.
    const layout = read(`${dir}/layout.tsx`);
    expect(layout).toContain("<h1");
    expect(layout).toContain('t("allProjects")');
    const tabs = pages(dir);
    expect(tabs.length).toBeGreaterThanOrEqual(7);
    for (const p of tabs) {
      expect(read(p), p).not.toContain("<h1");
      expect(read(p), p).not.toContain("allProjects");
    }
  });
});

describe("what the Users page answers with", () => {
  it("every sentence is one the screens know, in both languages", async () => {
    const { USER_FORM_PROBLEMS } =
      await vi.importActual<typeof import("@/server/accounts")>("@/server/accounts");
    const sentences = [
      ...Object.values(USER_FORM_PROBLEMS),
      "User added.",
      "Role changed.",
      "An account with this email already exists",
      "An organization needs at least one Org Admin",
    ];
    for (const s of sentences) {
      expect(isKnownScreenText(s), s).toBe(true);
      expect(screenText(s, EN), s).toBe(s);
      expect(screenText(s, AR), s).toMatch(ARABIC);
      expect(screenText(s, AR), s).not.toMatch(/[A-Za-z]{2,}/);
    }
  });

  it("the actions answer every refusal and every success; none is swallowed", () => {
    const actions = read("src/app/(app)/admin/users/actions.ts");
    // What it was: `if (e instanceof EmailTakenError || e instanceof ForbiddenError) return;` (the form just emptied),
    // and a refused field was thrown on as a server error.
    const create = actions.slice(actions.indexOf("export async function createUserAction"));
    expect(create).not.toMatch(/instanceof \w+\) return;/);
    expect(actions).toContain("if (e instanceof ZodError) return e.issues[0]?.message");
    expect(actions).toContain('back("saved", "User added.")');
    expect(actions).toContain('back("saved", "Role changed.")');
    const page = read("src/app/(app)/admin/users/page.tsx");
    expect(page).toContain("{await forReader(sp.error)}");
    expect(page).toContain("{await forReader(sp.saved)}");
    expect(page).toContain("minLength={8}");
  });
});
