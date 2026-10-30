import { describe, expect, it } from "vitest";
import { buildStatusDeck } from "@/lib/exports/pptx/status-deck";
import { applyDecisionPhrasing, statusFacts, templateStatusText } from "@/lib/exports/status-facts";
import type { ExportModel } from "@/lib/exports/model";
import { sampleModel } from "../../helpers/export-model";
import { parsePptx } from "../../helpers/pptx-text";

async function deck(m: ExportModel) {
  const facts = statusFacts(m);
  return parsePptx(
    await buildStatusDeck({
      model: m,
      text: templateStatusText(facts),
      decisions: applyDecisionPhrasing(facts, []),
      source: "template",
    })
  );
}
const slideWith = (slides: string[], title: string) => slides.find((s) => s.includes(title))!;

describe("the status deck when the risk register is empty", () => {
  const m = sampleModel();
  m.risks = [];

  it("says the register is empty, not that there are no risks (or '0 top risks')", async () => {
    const d = await deck(m);
    const s = slideWith(d.slides, "Top risks");
    expect(s).toContain("Risk register is empty");
    expect(s).not.toMatch(/0 top risks|no open risks/i);
  });

  it("a register whose risks are all closed says that instead", async () => {
    const closed = sampleModel();
    closed.risks = closed.risks.map((r) => ({ ...r, status: "Closed" }));
    const s = slideWith((await deck(closed)).slides, "Top risks");
    expect(s).toMatch(/There are no open risks: all \d+ risks in the register are closed/);
    expect(s).not.toContain("Risk register is empty");
  });

  it("the facts the summary is written from say the register is empty", () => {
    const f = statusFacts(m);
    expect(f.riskRegister).toEqual({ total: 0, open: 0 });
    expect(templateStatusText(f).highlights.join(" ")).toContain("The risk register is empty.");
    const full = statusFacts(sampleModel());
    expect(full.riskRegister.total).toBeGreaterThan(0);
    expect(templateStatusText(full).highlights.join(" ")).not.toContain("risk register is empty");
  });

  it("a register with open risks lists them, as before", async () => {
    const s = slideWith((await deck(sampleModel())).slides, "Top risks");
    expect(s).not.toContain("Risk register is empty");
    expect(s).toContain("Score");
  });
});

describe("the 'Progress by workstream' slide when every workstream is at 0%", () => {
  const m = sampleModel();
  m.workstreams = m.workstreams.map((w) => ({ ...w, percentComplete: 0 }));

  it("still has its content: the chart with every workstream, and a line that says nothing has started", async () => {
    const d = await deck(m);
    const slide = slideWith(d.slides, "Progress by workstream");
    expect(slide).toContain(`all ${m.workstreams.length} workstreams are at 0%`);
    expect(slide).toContain("No work has started yet");
    // The chart part names every workstream and carries a value for each: zero.
    const chart = d.charts.join("\n");
    for (const w of m.workstreams) expect(chart, w.name).toContain(w.name.replace(/&/g, "&amp;"));
    const values = [...chart.matchAll(/<c:v>(\d+(?:\.\d+)?)<\/c:v>/g)].map((x) => Number(x[1]));
    expect(values.length).toBeGreaterThanOrEqual(m.workstreams.length);
    expect(values.every((v) => v === 0)).toBe(true);
  });

  it("with progress it shows the chart and no 'not started' line", async () => {
    const some = sampleModel();
    some.workstreams = some.workstreams.map((w, i) => ({
      ...w,
      percentComplete: i === 0 ? 40 : 0,
    }));
    const slide = slideWith((await deck(some)).slides, "Progress by workstream");
    expect(slide).not.toContain("No work has started yet");
  });

  it("the other slides are unaffected: all eight are there", async () => {
    const d = await deck(m);
    expect(d.slides).toHaveLength(8);
  });

  it("a plan with no workstreams says so", async () => {
    const none = sampleModel();
    none.workstreams = [];
    expect(slideWith((await deck(none)).slides, "Progress by workstream")).toContain(
      "The plan has no workstreams yet."
    );
  });
});
