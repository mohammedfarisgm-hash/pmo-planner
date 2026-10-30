import { describe, expect, it } from "vitest";
import fs from "node:fs";

describe("repository hygiene", () => {
  it("the exports/ folder (files written while reviewing a project) is ignored by git", () => {
    const lines = fs
      .readFileSync(".gitignore", "utf8")
      .split(/\r?\n/)
      .map((l) => l.trim());
    expect(lines).toContain("/exports/");
  });
});
