import { describe, expect, it } from "vitest";
import { parse } from "csv-parse/sync";
import { buildTable } from "@/lib/exports/tables";
import { tableToCsv } from "@/lib/exports/csv/csv";
import { sampleModel } from "../../helpers/export-model";

// Change Control and Status Reporting are level-of-effort work: every export says so, instead of calling them tasks.
describe("exports: level of effort", () => {
  const model = sampleModel();
  const rows = parse(tableToCsv(buildTable(model, "schedule")), {
    bom: true,
    columns: true,
  }) as Record<string, string>[];

  it("Change Control and Status Reporting are typed 'Level of effort'", () => {
    for (const name of ["Change Control", "Status Reporting"]) {
      const row = rows.find((r) => r.Activity === name);
      expect(row, name).toBeTruthy();
      expect(row!.Type).toBe("Level of effort");
      expect(row!.Critical).toBe("No");
    }
  });

  it("ordinary tasks keep their type", () => {
    const task = rows.find((r) => r.Activity === "Project Charter")!;
    expect(task.Type).toBe("Task");
  });
});
