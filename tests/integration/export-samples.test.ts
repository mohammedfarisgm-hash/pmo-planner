import { afterAll, beforeAll, describe, it } from "vitest";
import { mkdirSync, writeFileSync } from "node:fs";
import { prisma } from "@/lib/db/prisma";
import { createExport } from "@/server/exports";
import { fixToday, resetClock } from "@/lib/clock";
import { REAL_SAMPLE, buildRealSample, type RealSampleProject } from "../helpers/real-sample";

/**
 * Writes the sample export files of the review into exports/samples/ (gitignored): ONE real project, built only through the
 * application's own services (tests/helpers/real-sample.ts), exported in every format through `createExport`, in English and
 * in Arabic. Nothing is written unless WRITE_EXPORT_SAMPLES=1 (`npm run samples:exports` sets it).
 * The checklist of what to look at is docs/EXPORT-CHECKLIST.md.
 */
const write = process.env.WRITE_EXPORT_SAMPLES === "1";
let sample: RealSampleProject;

describe.skipIf(!write)("sample export files from a real project", () => {
  beforeAll(async () => {
    sample = await buildRealSample(`sm${Date.now()}`);
    fixToday(REAL_SAMPLE.exportDate);
  }, 300_000);
  afterAll(async () => {
    resetClock();
    await sample?.cleanup();
    await prisma.$disconnect();
  });

  it("writes every export, English and Arabic", async () => {
    const dir = "exports/samples";
    mkdirSync(dir, { recursive: true });
    const put = (name: string, body: Buffer) => writeFileSync(`${dir}/${name}`, body);
    for (const lang of ["en", "ar"] as const) {
      const sfx = `-${lang}`;
      put(
        `plan-workbook${sfx}.xlsx`,
        (await createExport(sample.pm, sample.projectId, "excel", { lang })).body
      );
      put(
        `project-plan${sfx}.pdf`,
        (await createExport(sample.pm, sample.projectId, "pdf", { lang })).body
      );
      put(
        `status-deck${sfx}.pptx`,
        (await createExport(sample.pm, sample.projectId, "pptx", { lang })).body
      );
      put(
        `schedule${sfx}.csv`,
        (await createExport(sample.pm, sample.projectId, "csv", { lang })).body
      );
    }
    put("ms-project.xml", (await createExport(sample.pm, sample.projectId, "msproject")).body);
  }, 300_000);
});
