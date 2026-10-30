import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { buildWorkbook } from "@/lib/exports/excel/excel";
import { buildTable } from "@/lib/exports/tables";
import { bufferText } from "@/lib/progress/buffer";
import { sampleModel } from "../../helpers/export-model";

async function workbook(model = sampleModel()) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load((await buildWorkbook(model)) as unknown as ExcelJS.Buffer);
  return wb;
}

describe("WBS codes stay text in Excel", () => {
  it("1.10 and 2.10 are strings with a text format on the WBS and RACI sheets, never 1.1 and 2.1", async () => {
    const model = sampleModel();
    model.activities[0].code = "1.10";
    model.activities[1].code = "2.10";
    model.raci.activities[0].code = "1.10";
    model.raci.activities[1].code = "2.10";
    const wb = await workbook(model);
    for (const sheet of ["WBS & Schedule", "RACI"]) {
      const ws = wb.getWorksheet(sheet)!;
      const cells = [2, 3].map((r) => ws.getRow(r).getCell(1));
      expect(cells.map((c) => c.value)).toEqual(["1.10", "2.10"]);
      for (const c of cells) {
        expect(c.type).toBe(ExcelJS.ValueType.String);
        expect(c.numFmt).toBe("@");
      }
    }
  });
});

describe("a fixed-date event has no requested finish on the Timeline sheet", () => {
  it("drops the row (it would be empty: the finish is only calculated)", async () => {
    const model = sampleModel();
    model.meta.requestedFinish = null;
    const names = buildTable(model, "timeline").rows.map((r) => r.item);
    expect(names).not.toContain("Requested finish");
    expect(names).toContain("Forecast finish");
    const ws = (await workbook(model)).getWorksheet("Timeline")!;
    const col: string[] = [];
    ws.eachRow((r) => col.push(String(r.getCell(1).value)));
    expect(col).not.toContain("Requested finish");
  });

  it("keeps it for a project with a finish date", () => {
    const model = sampleModel();
    model.meta.dateMode = "fixed";
    expect(buildTable(model, "timeline").rows.map((r) => r.item)).toContain("Requested finish");
  });
});

describe("contingency wording for a fixed-date event", () => {
  it("says it is a share of the preparation path, everywhere the buffer is described", () => {
    const b = sampleModel().meta.buffer!;
    expect(b.of).toBe("preparation path");
    expect(bufferText(b)).toContain("10% of the preparation path");
    expect(bufferText({ ...b, of: "critical path" })).toContain("10% of the critical path");
  });
});

describe("exports never carry Mock provider text", () => {
  it("detects the Mock fixture's wording, so statusSummary falls back to the deterministic text", async () => {
    const { hasMockText } = await import("@/lib/ai/capabilities/status-summary");
    const mock = {
      headline: "Mock status summary for this project",
      summary:
        "This is a mock executive summary shown when the mock provider is used in development.",
      highlights: ["Mock highlight one."],
      nextSteps: ["Mock next step one."],
    };
    expect(hasMockText(mock)).toBe(true);
    expect(
      hasMockText({
        headline: "On track",
        summary: "Fine.",
        highlights: ["Gate A is done."],
        nextSteps: ["Reach Go-Live."],
      })
    ).toBe(false);
  });
});

describe("real names", () => {
  it("the model carries the owner's name as the project manager", () => {
    expect(sampleModel().meta.projectManager).toBe("Priya Manager");
  });
  it("a model answer that just says 'Role' is replaced by the stakeholder's name", async () => {
    const { realRoleTitle } = await import("@/lib/stakeholders/suggest");
    expect(realRoleTitle("Role", "Steering Committee")).toBe("Steering Committee");
    expect(realRoleTitle(" role ", "Project Sponsor")).toBe("Project Sponsor");
    expect(realRoleTitle("", "Project Sponsor")).toBe("Project Sponsor");
    expect(realRoleTitle("Approves the budget", "Project Sponsor")).toBe("Approves the budget");
  });
});

describe("PDF RACI layout", () => {
  it("never cuts a stakeholder name off: a long name gets a unique code, a short one stays as it is", async () => {
    const { raciHeaders } = await import("@/lib/exports/raci-layout");
    const names = [
      "Project Sponsor",
      "Steering Committee",
      "Project Sales",
      "Marketing Team",
      "Venue",
      "Project Manager",
    ];
    const h = raciHeaders(names);
    expect(h[4]).toEqual({ label: "Venue", full: null });
    for (let i = 0; i < names.length; i++)
      expect(h[i].full === null ? h[i].label : h[i].full).toBe(names[i]); // the name is always recoverable
    const labels = h.map((x) => x.label);
    expect(new Set(labels).size).toBe(labels.length); // codes are unique ("PS", "PS2", ...)
    expect(h[0].label).not.toBe(h[2].label); // two names with the same initials
    for (const x of h) expect(x.label.length).toBeLessThanOrEqual(12);
  });

  it("balances the pages so the last one is not a single orphan row", async () => {
    const { balancedPages } = await import("@/lib/exports/raci-layout");
    const rows = (n: number) => Array.from({ length: n }, (_, i) => i);
    expect(balancedPages(rows(31), 30).map((p) => p.length)).toEqual([16, 15]);
    expect(balancedPages(rows(61), 30).map((p) => p.length)).toEqual([21, 21, 19]);
    expect(balancedPages(rows(30), 30).map((p) => p.length)).toEqual([30]);
    expect(balancedPages(rows(1), 30).map((p) => p.length)).toEqual([1]);
    expect(balancedPages(rows(0), 30)).toEqual([[]]);
    for (let n = 2; n <= 200; n++)
      expect(balancedPages(rows(n), 30).at(-1)!.length, `n=${n}`).toBeGreaterThan(1);
  });

  it("the rendered PDF shows the legend and has no truncated header", async () => {
    const { buildPlanPdf } = await import("@/lib/exports/pdf/plan-document");
    const { parsePdf } = await import("../../helpers/pdf-text");
    const model = sampleModel();
    model.raci.stakeholders[0].name = "Director of Strategic Partnerships";
    const pdf = await parsePdf(await buildPlanPdf(model));
    const text = pdf.pages.join("\n").replace(/\s+/g, " ");
    expect(text).toContain("DOSP = Director of Strategic Partnerships");
    expect(text).not.toContain("Director of St ");
  }, 60_000);
});
