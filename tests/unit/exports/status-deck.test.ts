import { describe, expect, it } from "vitest";
import { buildStatusDeck } from "@/lib/exports/pptx/status-deck";
import {
  applyDecisionPhrasing,
  statusFacts,
  templateStatusText,
  unsupportedNumbers,
} from "@/lib/exports/status-facts";
import { decisionFacts, type ExportModel } from "@/lib/exports/model";
import { finalizeStatusSummary } from "@/lib/ai/capabilities/status-summary";
import { statusSummarySchema } from "@/lib/ai/schema/status-summary";
import { sampleModel } from "../../helpers/export-model";
import { parsePptx } from "../../helpers/pptx-text";

const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

/** A model with one decision of each of the four kinds. */
function modelWithAllDecisions(): ExportModel {
  const m = sampleModel();
  const gate = m.activities.find((a) => a.kind === "gate" && a.status !== "DONE")!;
  gate.forecastFinish = "2027-04-01";
  gate.plannedFinish = "2027-04-01";
  m.decisions = decisionFacts({
    today: m.meta.exportDate,
    changes: m.changes,
    readiness: {
      blockers: [
        {
          kind: "PENDING_REPLAN",
          message: "3 activities have moved since the plan was last accepted.",
          fixIn: "replan",
          activityIds: [],
        },
      ],
    },
    risks: m.risks.map((r) => ({ ...r, status: r.status.toUpperCase() })),
    activities: m.activities,
  });
  return m;
}

const model = modelWithAllDecisions();
const facts = statusFacts(model);
const text = templateStatusText(facts);

const build = (m = model, decisions = applyDecisionPhrasing(facts, []), t = text) =>
  buildStatusDeck({ model: m, text: t, decisions, source: "template" });

describe("decisions are facts", () => {
  it("come from pending change requests, open baseline blockers, critical risks without an owner and overdue gates", () => {
    expect(new Set(model.decisions.map((d) => d.kind))).toEqual(
      new Set(["CHANGE_REQUEST", "REPLAN_CONFIRM", "RED_RISK_NO_OWNER", "OVERDUE_GATE"])
    );
    const byKind = (k: string) => model.decisions.filter((d) => d.kind === k);
    expect(byKind("CHANGE_REQUEST")).toHaveLength(1); // only the pending one
    expect(byKind("CHANGE_REQUEST")[0].text).toContain('#4 "Add a sponsor briefing"');
    expect(byKind("RED_RISK_NO_OWNER").map((d) => d.ref)).toEqual(["Venue double-booked"]); // the owned and the lower-score risks are not here
    // Drift is a re-plan waiting for confirmation, not a "baseline blocker".
    expect(byKind("REPLAN_CONFIRM")[0].text).toMatch(
      /^Re-plan needs confirming: 3 activities have moved/
    );
    expect(model.decisions.some((d) => d.text.startsWith("Baseline blocker"))).toBe(false);
    expect(byKind("OVERDUE_GATE").length).toBeGreaterThan(0);
    expect(byKind("OVERDUE_GATE")[0].text).toMatch(/was due on 2027-04-01 and is not approved/);
  });

  it("a closed risk, a done gate and a request that was decided are not decisions", () => {
    const m = sampleModel();
    m.risks[0].status = "Closed";
    const gate = m.activities.find((a) => a.kind === "gate")!;
    gate.status = "DONE";
    const d = decisionFacts({
      today: m.meta.exportDate,
      changes: m.changes.filter((c) => c.status !== "PENDING"),
      readiness: { blockers: [] },
      risks: m.risks.map((r) => ({ ...r, status: r.status.toUpperCase() })),
      activities: m.activities,
    });
    expect(d.some((x) => x.kind === "RED_RISK_NO_OWNER")).toBe(false);
    expect(d.some((x) => x.kind === "CHANGE_REQUEST")).toBe(false);
    expect(d.some((x) => x.kind === "OVERDUE_GATE" && x.ref === gate.code)).toBe(false);
  });
});

describe("status facts and the no-AI wording", () => {
  it("the facts carry the decisions in order, with their position as id", () => {
    expect(facts.decisions.map((d) => d.id)).toEqual(model.decisions.map((_, i) => i));
    expect(facts.changeRequests).toEqual({ approved: 1, pending: 1, rejected: 1, withdrawn: 1 });
    expect(facts.topRisks[0].title).toBe("Venue double-booked");
  });

  it("the template restates only facts: no number or date outside them", () => {
    const all = [text.headline, text.summary, ...text.highlights, ...text.nextSteps].join(" ");
    expect(unsupportedNumbers(all, facts)).toEqual([]);
    expect(text.summary).toContain("12% complete");
    expect(text.summary).toContain(model.meta.forecastFinish!);
    expect(text.headline).toBe("Annual Conference 2027 is at risk");
    expect(text.highlights.length).toBeGreaterThanOrEqual(2);
    expect(text.nextSteps.length).toBeGreaterThanOrEqual(2);
  });

  it("detects a number or date that is not in the facts", () => {
    expect(unsupportedNumbers("Progress is 12% and the SPI is 0.9.", facts)).toEqual([]);
    expect(unsupportedNumbers("Progress is 87% and finish is 2031-01-05.", facts).sort()).toEqual([
      "2031-01-05",
      "87",
    ]);
    expect(unsupportedNumbers("No figures at all here.", facts)).toEqual([]);
  });
});

describe("a model's answer is checked, and may only rephrase the decisions", () => {
  const good = {
    headline: "The conference is at risk",
    executiveSummary:
      "The project is 12% complete and the forecast finish is later than the baseline.",
    highlights: ["The first workstream is moving", "One request is waiting"],
    nextSteps: ["Decide on the waiting request", "Clear the overdue gate"],
    decisionPhrasings: [],
  };

  it("accepts an answer that uses only the facts", () => {
    const out = finalizeStatusSummary(facts, statusSummarySchema.parse(good));
    expect(out.text.headline).toBe("The conference is at risk");
  });

  it("rejects an answer that states a figure that is not in the facts (so the model is asked again)", () => {
    for (const bad of [
      { ...good, executiveSummary: "The project is 87% complete and will finish on 2031-01-05." },
      { ...good, highlights: ["Costs are 40 percent over", "Fine here"] },
      { ...good, nextSteps: ["Hire 37 more people", "Fine here"] },
      { ...good, decisionPhrasings: [{ id: 0, text: "Please decide on request #99 now" }] },
    ])
      expect(() => finalizeStatusSummary(facts, statusSummarySchema.parse(bad))).toThrow(
        /not in the facts/
      );
  });

  it("compares whole figures: a number that only appears inside a date does not count as a fact", () => {
    expect(JSON.stringify(facts)).toContain("27"); // inside 2027-...
    expect(unsupportedNumbers("Delivery is 27 days late.", facts)).toEqual(["27"]);
    expect(() =>
      finalizeStatusSummary(
        facts,
        statusSummarySchema.parse({
          ...good,
          highlights: ["Delivery is 27 days late", "Fine here"],
        })
      )
    ).toThrow(/not in the facts/);
  });

  it("a phrasing must keep a decision's reference even when the reference has no digits (a risk's title)", () => {
    const risk = facts.decisions.find((d) => d.kind === "RED_RISK_NO_OWNER")!;
    expect(risk.text).toMatch(/score 20/);
    const dropsRef = "Someone must name an owner for the critical risk, which scores 20.";
    const keeps = `Someone must name an owner for "${risk.ref}", a critical risk that scores 20.`;
    const get = (p: string) =>
      applyDecisionPhrasing(facts, [{ id: risk.id, text: p }]).find((d) => d.ref === risk.ref)!;
    expect(get(dropsRef)).toMatchObject({ phrased: false, text: risk.text });
    expect(get(keeps)).toMatchObject({ phrased: true, text: keeps });
  });

  it("the schema bounds the answer", () => {
    expect(statusSummarySchema.safeParse({ ...good, highlights: ["only one"] }).success).toBe(
      false
    );
    expect(statusSummarySchema.safeParse({ ...good, headline: "x" }).success).toBe(false);
    expect(
      statusSummarySchema.safeParse({
        ...good,
        decisionPhrasings: [{ id: -1, text: "valid text" }],
      }).success
    ).toBe(false);
  });

  it("a phrasing replaces a fact's sentence only when it keeps the reference and every number", () => {
    const cr = facts.decisions.find((d) => d.kind === "CHANGE_REQUEST")!;
    const keeps = `Please decide on change request ${cr.ref} ("Add a sponsor briefing"): it moves the finish 2 working days earlier.`;
    const dropsRef =
      "Please decide on the waiting request, it moves the finish 2 working days earlier.";
    const dropsNumber = `Please decide on change request ${cr.ref}: it moves the finish a few days.`;
    const out = (p: string) =>
      applyDecisionPhrasing(facts, [{ id: cr.id, text: p }]).find((d) => d.ref === cr.ref)!;
    expect(cr.text).toMatch(/2 working days earlier/);
    expect(out(keeps)).toMatchObject({ phrased: true, text: keeps, fact: cr.text });
    expect(out(dropsRef)).toMatchObject({ phrased: false, text: cr.text });
    expect(out(dropsNumber)).toMatchObject({ phrased: false, text: cr.text });
  });

  it("cannot add, drop or reorder decisions: unknown ids are ignored and the list is always the facts", () => {
    const result = applyDecisionPhrasing(facts, [
      { id: 99, text: "Approve a new budget of 1,000,000 immediately" },
      { id: -1, text: "Something else entirely" },
    ]);
    expect(result.map((d) => d.ref)).toEqual(facts.decisions.map((d) => d.ref));
    expect(result.map((d) => d.text)).toEqual(facts.decisions.map((d) => d.text));
    expect(result.every((d) => !d.phrased)).toBe(true);
  });
});

describe("PowerPoint status deck", () => {
  it("opens with a zip parser and has the eight slides, in order", async () => {
    const pptx = await parsePptx(await build());
    expect(pptx.slides).toHaveLength(8);
    const titles = [
      "Annual Conference 2027",
      "Executive summary",
      "RAG overview",
      "Milestone timeline",
      "Progress by workstream",
      "Top risks",
      "Decisions needed",
      "Next steps",
    ];
    titles.forEach((title, i) => expect(pptx.slides[i], title).toContain(title));
    expect(pptx.coreXml).toContain("Annual Conference 2027 - status report");
    expect(pptx.coreXml).toContain("Baseline version 2, exported 2027-04-12");
  });

  it("the first slide and every footer show the baseline version and the export date", async () => {
    const pptx = await parsePptx(await build());
    expect(pptx.slides[0]).toContain("Baseline version: v2");
    expect(pptx.slides[0]).toContain("Export date: 2027-04-12");
    pptx.slides.slice(1).forEach((s, i) => {
      expect(s, `slide ${i + 2}`).toContain("Baseline v2");
      expect(s, `slide ${i + 2}`).toContain("Exported 2027-04-12");
    });
  });

  it("the executive summary is the text given, and the RAG slide shows the numbers", async () => {
    const pptx = await parsePptx(await build());
    expect(pptx.slides[1]).toContain(text.headline);
    expect(pptx.slides[1]).toContain(text.summary);
    for (const h of text.highlights) expect(pptx.slides[1]).toContain(h);
    expect(pptx.slides[2]).toContain("Amber: at risk");
    expect(pptx.slides[2]).toContain("0.90");
    expect(pptx.slides[2]).toContain("12% complete");
    expect(pptx.slides[2]).toContain(model.meta.forecastFinish!);
  });

  it("the decisions slide lists exactly the facts, and keeps them in the speaker notes", async () => {
    const pptx = await parsePptx(await build());
    const lines = pptx.slides[6]
      .split("\n")
      .filter((l) => facts.decisions.some((d) => l.includes(d.text.slice(0, 25))));
    expect(lines).toHaveLength(Math.min(7, facts.decisions.length));
    for (const d of facts.decisions.slice(0, 7)) expect(pptx.slides[6]).toContain(d.text);
    expect(pptx.notes.join("\n")).toContain("Facts behind this slide");
    expect(pptx.notes.join("\n")).toContain("[CHANGE_REQUEST]");
  });

  it("shows a phrasing that kept the facts, and the fact otherwise", async () => {
    const cr = facts.decisions.find((d) => d.kind === "CHANGE_REQUEST")!;
    const phrased = `Please decide on change request ${cr.ref} "Add a sponsor briefing": the finish is 2 working days earlier.`;
    const decisions = applyDecisionPhrasing(facts, [
      { id: cr.id, text: phrased },
      {
        id: facts.decisions.find((d) => d.kind === "OVERDUE_GATE")!.id,
        text: "Somebody should look at a gate.",
      },
    ]);
    const pptx = await parsePptx(await build(model, decisions));
    expect(pptx.slides[6]).toContain(phrased);
    expect(pptx.slides[6]).not.toContain(cr.text);
    expect(pptx.slides[6]).not.toContain("Somebody should look at a gate");
    expect(pptx.slides[6]).toContain(facts.decisions.find((d) => d.kind === "OVERDUE_GATE")!.text);
    expect(pptx.notes.join("\n")).toContain(cr.text);
  });

  it("says so when no decision is waiting", async () => {
    const m = sampleModel();
    m.changes = m.changes.filter((c) => c.status !== "PENDING");
    m.risks = m.risks.map((r) => ({ ...r, ownerRole: "PM" }));
    m.decisions = [];
    const f = statusFacts(m);
    const pptx = await parsePptx(
      await build(m, applyDecisionPhrasing(f, []), templateStatusText(f))
    );
    expect(pptx.slides[6]).toContain("No decisions are waiting.");
  });

  it("the progress slide has a native chart with each workstream and its percentage", async () => {
    const pptx = await parsePptx(await build());
    expect(pptx.charts).toHaveLength(1);
    for (const w of model.workstreams)
      expect(pptx.charts[0]).toContain(w.name.replace(/&/g, "&amp;"));
    expect(pptx.charts[0]).toContain("<c:v>10</c:v>");
  });

  it("the milestone slide lists the upcoming gates with their dates; the risks slide the top open risks", async () => {
    const pptx = await parsePptx(await build());
    for (const x of model.upcomingMilestones.slice(0, 3)) {
      expect(pptx.slides[3]).toContain(x.code);
      expect(pptx.slides[3]).toContain(x.date!);
    }
    // The dates are the FORECAST (where the work is expected to finish), so the column says so.
    expect(pptx.slides[3]).toContain("Forecast");
    expect(pptx.slides[3]).not.toMatch(/Milestone or gates*Date/);
    expect(pptx.slides[5]).toContain("Venue double-booked");
    expect(pptx.slides[5]).toContain("No owner");
    expect(pptx.slides[5].indexOf("Venue double-booked")).toBeLessThan(
      pptx.slides[5].indexOf("Speaker cancels")
    );
  });

  it("works with no baseline, no milestones, no risks and no workstreams", async () => {
    const m = sampleModel();
    m.meta.baselineVersion = null;
    m.meta.rag = null;
    m.upcomingMilestones = [];
    m.risks = [];
    m.workstreams = [];
    m.decisions = [];
    const f = statusFacts(m);
    const pptx = await parsePptx(await build(m, [], templateStatusText(f)));
    expect(pptx.slides[0]).toContain("Baseline version: none yet");
    expect(pptx.slides[3]).toContain("no upcoming milestones");
    expect(pptx.slides[4]).toContain("no workstreams");
    expect(pptx.slides[5]).toContain("Risk register is empty");
    expect(pptx.slides.every((s, i) => i === 0 || s.includes("No baseline yet"))).toBe(true);
  });

  it("draws a PNG logo and leaves off one it cannot draw", async () => {
    const withPng = sampleModel();
    withPng.meta.logoDataUrl = PNG;
    expect((await parsePptx(await build(withPng))).media.length).toBeGreaterThan(0);
    const withWebp = sampleModel();
    withWebp.meta.logoDataUrl = "data:image/webp;base64,UklGRg==";
    expect((await parsePptx(await build(withWebp))).media).toHaveLength(0);
  });

  it("keeps markup and control characters in names harmless", async () => {
    const m = modelWithAllDecisions();
    m.meta.projectName = 'A & B <Launch> "x"\u0001';
    const pptx = await parsePptx(await build(m));
    expect(pptx.slides[0]).toContain('A & B <Launch> "x"');
  });
});

describe("other readiness blockers keep the baseline-blocker wording", () => {
  it("a RACI problem is a baseline blocker; only drift is 'Re-plan needs confirming'", () => {
    const m = sampleModel();
    const facts = decisionFacts({
      today: "2027-03-07",
      changes: [],
      risks: [],
      activities: m.activities,
      readiness: {
        blockers: [
          {
            kind: "RACI",
            message: "Activity 1.1 has no Accountable person.",
            fixIn: "raci",
            activityIds: [],
          },
          {
            kind: "PENDING_REPLAN",
            message: "2 activities have moved.",
            fixIn: "replan",
            activityIds: [],
          },
        ],
      },
    });
    expect(facts.map((d) => d.kind)).toEqual(["BASELINE_BLOCKER", "REPLAN_CONFIRM"]);
    expect(facts[0].text).toBe("Baseline blocker: Activity 1.1 has no Accountable person.");
    expect(facts[1].text).toBe("Re-plan needs confirming: 2 activities have moved.");
  });
});
