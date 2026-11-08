import { describe, it } from "vitest";
import { mkdirSync, writeFileSync } from "node:fs";
import { buildWorkbook } from "@/lib/exports/excel/excel";
import { buildPlanPdf } from "@/lib/exports/pdf/plan-document";
import { buildStatusDeck } from "@/lib/exports/pptx/status-deck";
import { buildMsProjectXml } from "@/lib/exports/msproject-xml/msproject";
import { buildTable } from "@/lib/exports/tables";
import { tableToCsv } from "@/lib/exports/csv/csv";
import { applyDecisionPhrasing, statusFacts, templateStatusText } from "@/lib/exports/status-facts";
import { sampleModel } from "../../helpers/export-model";

/**
 * Writes one file of every export, in English and in Arabic, from the sample model, into exports/samples/ (gitignored), so
 * a person can open them in Excel, PowerPoint, a PDF reader and MS Project. It writes nothing unless WRITE_EXPORT_SAMPLES=1:
 *
 *   WRITE_EXPORT_SAMPLES=1 npx vitest run tests/unit/exports/samples.test.ts
 *
 * (`npm run samples:exports` does exactly that.) The checklist of what to look for is docs/EXPORT-CHECKLIST.md.
 */
const write = process.env.WRITE_EXPORT_SAMPLES === "1";

describe.skipIf(!write)("sample export files", () => {
  it("writes English and Arabic samples of every export", async () => {
    const dir = "exports/samples";
    mkdirSync(dir, { recursive: true });
    const model = sampleModel();
    const facts = statusFacts(model);
    for (const lang of ["en", "ar"] as const) {
      const sfx = `-${lang}`;
      writeFileSync(`${dir}/plan-workbook${sfx}.xlsx`, await buildWorkbook(model, lang));
      writeFileSync(`${dir}/project-plan${sfx}.pdf`, await buildPlanPdf(model, lang));
      writeFileSync(
        `${dir}/status-deck${sfx}.pptx`,
        await buildStatusDeck({
          model,
          text: templateStatusText(facts),
          decisions: applyDecisionPhrasing(facts, []),
          source: "template",
          lang,
        })
      );
      writeFileSync(
        `${dir}/schedule${sfx}.csv`,
        tableToCsv(buildTable(model, "schedule", lang), lang)
      );
    }
    writeFileSync(`${dir}/ms-project.xml`, buildMsProjectXml(model), "utf8");
  }, 120_000);
});
