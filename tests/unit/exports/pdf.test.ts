import { describe, expect, it } from "vitest";
import { buildPlanPdf, approvedChanges } from "@/lib/exports/pdf/plan-document";
import { sampleModel } from "../../helpers/export-model";
import { parsePdf } from "../../helpers/pdf-text";

// A 1x1 PNG, as an organization's logo.
const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

const model = sampleModel();
model.meta.logoDataUrl = PNG;

describe("PDF plan", () => {
  it("opens with a PDF parser, has a cover and many pages, and carries its properties", async () => {
    const pdf = await parsePdf(await buildPlanPdf(model));
    expect(pdf.pages.length).toBeGreaterThan(8);
    expect(pdf.info.Title).toBe("Annual Conference 2027 - project plan");
    expect(String(pdf.info.Subject)).toContain("Baseline version 2");
    expect(String(pdf.info.Subject)).toContain("2027-04-12");
    expect(pdf.pages[0]).toContain("Annual Conference 2027");
    expect(pdf.pages[0]).toContain("Acme Events");
    expect(pdf.pages[0]).toContain("Project plan");
  }, 60_000);

  it("the cover shows the baseline version and the export date, and so does every page footer", async () => {
    const pdf = await parsePdf(await buildPlanPdf(model));
    expect(pdf.pages[0]).toMatch(/Baseline version\s+Version 2/);
    expect(pdf.pages[0]).toMatch(/Export date\s+2027-04-12/);
    for (const [i, page] of pdf.pages.entries()) {
      expect(page, `page ${i + 1}`).toContain("Baseline v2");
      expect(page, `page ${i + 1}`).toContain("Exported 2027-04-12");
      expect(page).toMatch(new RegExp(`Page ${i + 1} of ${pdf.pages.length}`));
    }
  }, 60_000);

  it("has every section the spec asks for, in order", async () => {
    const pdf = await parsePdf(await buildPlanPdf(model));
    const order = [
      "Charter summary",
      "Scope",
      "Work breakdown structure",
      "Schedule",
      "Gantt snapshot",
      "Stakeholders",
      "RACI matrix",
      "Risk register",
      "Communication plan",
      "Change log",
    ];
    let at = -1;
    for (const heading of order) {
      const idx = pdf.pages.findIndex((p, i) => i > at && p.includes(heading));
      expect(idx, heading).toBeGreaterThan(at);
      at = idx;
    }
  }, 60_000);

  it("contains the plan: activities, dates, stakeholders, RACI letters, risks and the communication plan", async () => {
    const pdf = await parsePdf(await buildPlanPdf(model));
    const a = model.activities.find((x) => x.kind === "task")!;
    expect(pdf.text).toContain(a.name);
    expect(pdf.text).toContain(a.plannedStart);
    expect(pdf.text).toContain("Project Sponsor");
    expect(pdf.text).toContain("Venue double-booked");
    expect(pdf.text).toContain("Critical");
    expect(pdf.text).toContain("Steering Committee");
    expect(pdf.text).toContain("Venue must be available on the event dates.");
    expect(pdf.text).toContain("USD 250,000");
    expect(pdf.text).toMatch(/Predecessors/);
  }, 60_000);

  it("the change log shows APPROVED requests only", async () => {
    expect(approvedChanges(model).map((c) => c.number)).toEqual([1]);
    const pdf = await parsePdf(await buildPlanPdf(model));
    const log = pdf.pages.find(
      (p) => p.includes("Change log") && p.includes("Approved change requests")
    )!;
    expect(log).toContain("#1 Add a dress rehearsal");
    expect(log).toContain("creating baseline version 2");
    expect(log).toContain("Sam Sponsor");
    expect(pdf.text).not.toContain("Add a gala dinner"); // rejected
    expect(pdf.text).not.toContain("Add a photo booth"); // withdrawn
    expect(pdf.text).not.toContain("Add a sponsor briefing"); // pending
  }, 60_000);

  it("says so when no request has been approved", async () => {
    const m = sampleModel();
    m.changes = m.changes.filter((c) => c.status !== "APPROVED");
    const pdf = await parsePdf(await buildPlanPdf(m));
    expect(pdf.text).toContain("No change requests have been approved.");
  }, 60_000);

  it("works without a baseline and without a logo, and with a logo it cannot draw", async () => {
    const m = sampleModel();
    m.meta.baselineVersion = null;
    m.meta.logoDataUrl = "data:image/webp;base64,UklGRg==";
    const pdf = await parsePdf(await buildPlanPdf(m));
    expect(pdf.pages[0]).toContain("No baseline yet");
    expect(pdf.pages.every((p) => p.includes("No baseline yet"))).toBe(true);
  }, 60_000);

  it("paginates a long plan: the Gantt and the RACI continue over several pages", async () => {
    const pdf = await parsePdf(await buildPlanPdf(model));
    const gantt = pdf.pages.filter((p) => p.includes("Gantt snapshot"));
    expect(gantt.length).toBeGreaterThanOrEqual(2);
    expect(gantt.some((p) => p.includes("(continued)"))).toBe(true);
    // Landscape for the tables, portrait for the cover and the text sections.
    expect(pdf.pageSizes[0].width).toBeLessThan(pdf.pageSizes[0].height);
    const schedule = pdf.pages.findIndex(
      (p) => p.includes("Schedule") && p.includes("Baseline finish")
    );
    expect(pdf.pageSizes[schedule].width).toBeGreaterThan(pdf.pageSizes[schedule].height);
  }, 60_000);

  it("copes with markup characters and very long names without failing", async () => {
    const m = sampleModel();
    m.activities[0].name = `Rent <hall> & "AV" ${"x".repeat(300)}`;
    m.meta.projectName = "A & B <Launch>";
    const pdf = await parsePdf(await buildPlanPdf(m));
    expect(pdf.text).toContain("A & B <Launch>");
  }, 60_000);
});
