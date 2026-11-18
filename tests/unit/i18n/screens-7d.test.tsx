import { describe, expect, it } from "vitest";
import en from "../../../messages/en.json";
import ar from "../../../messages/ar.json";
import { createTranslator } from "use-intl/core";
import { intlTag } from "@/i18n/config";
import { labeller } from "@/lib/exports/lang";
import { TABLE_IDS } from "@/lib/exports/tables";
import { CAPABILITIES } from "@/lib/ai/types";
import { checkBaselineReadiness, type ReadinessInput } from "@/lib/baseline/readiness";
import { blockerText, warningText } from "@/lib/baseline/readiness-text";
import { targetText } from "@/lib/progress/feasibility-text";
import {
  DUE_WINDOW_DAYS,
  DUE_WINDOW_EMPTY,
  noRisksText,
  ragReasonsIn,
  ragStatus,
  type RagInput,
} from "@/lib/progress/metrics";
import { SAVE_TEMPLATE_WARNING } from "@/lib/templates/view";
import { BlockerList, WarningList } from "@/components/tracking/blocker-list";
import { ChangeList } from "@/components/tracking/change-list";
import { renderIn, textOf } from "../../helpers/intl";

/**
 * Slice 7d: the workspace, change-control, template and admin screens. English must say exactly what it said (where a
 * sentence also exists as a constant or is written by a rule, the two are compared here), and the Arabic of the sentences
 * that carry figures must carry the same figures.
 */
const t = createTranslator({ locale: intlTag("en"), messages: en as never }) as unknown as (
  key: string,
  values?: Record<string, string | number>
) => string;
const AR = labeller("ar");
const EN = labeller("en");
const ARABIC = /[؀-ۿ]/;
const LATIN_WORD = /[A-Za-z]{3,}/;

describe("English messages equal the constants they mirror", () => {
  it("the save-as-template warning, the empty due window and the two risk sentences", () => {
    expect(t("templates.saveWarning")).toBe(SAVE_TEMPLATE_WARNING);
    expect(t("workspace.dashboard.dueEmpty", { days: DUE_WINDOW_DAYS })).toBe(DUE_WINDOW_EMPTY);
    expect(t("workspace.dashboard.riskRegisterEmpty")).toBe(noRisksText(0));
    for (const n of [1, 2, 4, 17])
      expect(t("workspace.dashboard.noOpenRisks", { n })).toBe(noRisksText(n));
  });

  it("every export table and every AI capability has a name in both languages", () => {
    for (const messages of [en, ar]) {
      expect(Object.keys(messages.exportsPage.tables).sort()).toEqual([...TABLE_IDS].sort());
      expect(Object.keys(messages.admin.ai.capabilities).sort()).toEqual([...CAPABILITIES].sort());
    }
  });
});

describe("what the baseline readiness check says, in Arabic", () => {
  const base: ReadinessInput = {
    planIssues: [],
    raciViolations: [],
    gates: [],
    schedule: {
      ready: true,
      notReadyReason: null,
      conflicts: [],
      fits: true,
      shortfallDays: 0,
      projectedFinish: "2027-06-01",
      requestedFinish: "2027-06-30",
    },
  };

  it("each warning has its own Arabic sentence; English is the check's own sentence", () => {
    const { warnings } = checkBaselineReadiness({
      ...base,
      content: { risks: 0, communicationItems: 0, budget: null, deliverables: "  " },
      schedule: {
        ...base.schedule,
        fits: false,
        fixedDate: {
          bareFits: true,
          preparationLateDays: 0,
          contingencyDays: 7,
          contingencyShortDays: 3,
          spareDays: 4,
        },
      },
    });
    expect(warnings.map((w) => w.kind).sort()).toEqual([
      "CONTINGENCY_SHORT",
      "NO_BUDGET",
      "NO_COMMS",
      "NO_DELIVERABLES",
      "NO_RISKS",
    ]);
    for (const w of warnings) {
      expect(warningText(w, EN), w.kind).toBe(w.message);
      const arabic = warningText(w, AR);
      expect(arabic, w.kind).toMatch(ARABIC);
      expect(arabic, w.kind).not.toMatch(LATIN_WORD);
    }
    // The contingency warning keeps its three figures.
    const short = warningText(
      warnings.find((w) => w.kind === "CONTINGENCY_SHORT")!,
      AR
    );
    for (const figure of ["4", "7", "3"]) expect(short).toContain(figure);
  });

  it("a blocker keeps its figure, and the lists on the screen show the Arabic", () => {
    const { blockers, warnings } = checkBaselineReadiness({
      ...base,
      pendingReplanChanges: 5,
      gates: [{ id: "g", code: "2.5", name: "Plan Approval", approverStakeholderId: null }],
      content: { risks: 0, communicationItems: 3, budget: 10, deliverables: "A plan" },
    });
    expect(blockers.map((b) => b.kind).sort()).toEqual(["GATE_APPROVER", "PENDING_REPLAN"]);
    expect(
      blockerText(
        blockers.find((b) => b.kind === "PENDING_REPLAN")!,
        AR
      )
    ).toContain("5");
    expect(
      blockerText(
        blockers.find((b) => b.kind === "GATE_APPROVER")!,
        AR
      )
    ).toContain("2.5 Plan Approval");

    const english = textOf(
      renderIn("en", <BlockerList projectId="p" blockers={blockers} wizard />)
    );
    for (const b of blockers) expect(english).toContain(b.message);
    expect(english).toContain("Review the re-plan");

    const arabic = textOf(
      renderIn(
        "ar",
        <>
          <BlockerList projectId="p" blockers={blockers} wizard />
          <WarningList projectId="p" warnings={warnings} wizard />
        </>
      )
    );
    expect(arabic).toContain("راجع إعادة الجدولة");
    expect(arabic).toContain("افتح سجل المخاطر");
    expect(arabic.replace("2.5 Plan Approval", "")).not.toMatch(LATIN_WORD);
  });
});

describe("sentences shared with the exports", () => {
  it("what a plan is measured against: English unchanged, Arabic with the same dates", () => {
    const same = (d: string) => d;
    const event = { event: { start: "2027-02-04", finish: "2027-02-05" }, requestedFinish: null };
    const oneDay = { event: { start: "2027-02-04", finish: "2027-02-04" }, requestedFinish: null };
    const target = { event: null, requestedFinish: "2027-02-18" };
    expect(targetText(event, same)).toBe("event 2027-02-04 to 2027-02-05");
    expect(targetText(oneDay, same)).toBe("event 2027-02-04");
    expect(targetText(target, same)).toBe("requested 2027-02-18");
    expect(targetText({ event: null, requestedFinish: null }, same)).toBe("requested -");
    for (const x of [event, oneDay, target]) {
      const arabic = targetText(x, same, AR);
      expect(arabic).toMatch(ARABIC);
      expect(arabic).not.toMatch(LATIN_WORD);
      for (const d of [x.event?.start, x.event?.finish, x.requestedFinish])
        if (d) expect(arabic).toContain(d);
    }
  });

  it("the reasons of a status are the stored ones in English and are built again in Arabic", () => {
    const input: RagInput = {
      spi: 0.62,
      pv: 20,
      forecastFinish: "2027-07-10",
      baselineFinish: "2027-06-20",
      requestedFinish: "2027-06-30",
      fixedEvent: false,
      amberPct: 95,
      redPct: 85,
    } as RagInput;
    const stored = ragStatus(input);
    expect(stored.reasons.length).toBeGreaterThan(0);
    const metrics = { rag: stored.rag, ragReasons: stored.reasons, ragInput: input };
    expect(ragReasonsIn(metrics, EN)).toBe(stored.reasons);
    const arabic = ragReasonsIn(metrics, AR);
    expect(arabic).toHaveLength(stored.reasons.length);
    for (const reason of arabic) {
      expect(reason).toMatch(ARABIC);
      expect(reason).not.toMatch(LATIN_WORD);
    }
    // A view saved before the input was kept still shows its English reasons rather than nothing.
    expect(ragReasonsIn({ ...metrics, ragInput: null }, AR)).toBe(stored.reasons);
  });
});

describe("the change list", () => {
  const changes = [
    {
      id: "a",
      wbsCode: "4.2",
      name: "Book the venue",
      kinds: ["moved", "became_critical"],
      before: { start: "2027-04-12", finish: "2027-04-14" },
      after: { start: "2027-04-13", finish: "2027-04-15" },
      startShiftDays: 1,
      finishShiftDays: 1,
    },
    {
      id: "b",
      wbsCode: "4.3",
      name: "Sign the contract",
      kinds: ["resized"],
      before: { start: "2027-04-15", finish: "2027-04-20" },
      after: { start: "2027-04-15", finish: "2027-04-18" },
      startShiftDays: 0,
      finishShiftDays: -2,
    },
  ] as never;

  it("English reads as it did: kinds, a range and a signed shift", () => {
    const out = textOf(renderIn("en", <ChangeList changes={changes} />));
    expect(out).toContain("Moved, Now critical (+1 working day)");
    expect(out).toContain("Length changed (-2 working days)");
    expect(out).toContain("Mon, 12 Apr 2027 to Wed, 14 Apr 2027");
  });

  it("Arabic has the same shifts and dates, in Arabic words with 0-9", () => {
    const out = textOf(renderIn("ar", <ChangeList changes={changes} />));
    expect(out).toContain("تحرّك، أصبح حرجاً (+يوم عمل واحد)");
    expect(out).toContain("تغيّرت المدة (-يوما عمل)");
    expect(out).toContain("12 أبريل 2027");
    expect(out).not.toMatch(/[٠-٩]/);
    expect(out.replace("Book the venue", "").replace("Sign the contract", "")).not.toMatch(
      LATIN_WORD
    );
  });
});
