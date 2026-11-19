import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { uniqueTag } from "../helpers/unique-tag";

/**
 * The names of what a browser test creates must be unique to the worker process. A tag made from the time alone was the
 * same in two workers that loaded a spec file in the same millisecond; one worker's clean-up by name then removed the
 * other's fixtures, and that worker's next test failed with "waiting for React to hydrate the page" (see
 * tests/helpers/unique-tag.ts). This reads the spec files so that the old tag cannot come back.
 */
describe("browser tests name what they create with a tag of their own worker", () => {
  const specs = fs
    .readdirSync("tests/e2e")
    .filter((f) => f.endsWith(".spec.ts"))
    .map((f) => ({ file: f, text: fs.readFileSync(`tests/e2e/${f}`, "utf8") }));

  it("every spec that has a tag makes it with uniqueTag()", () => {
    const tagged = specs.filter((s) => /\bconst tag\b/.test(s.text));
    expect(tagged.length).toBeGreaterThanOrEqual(15);
    for (const s of tagged) {
      expect(s.text, s.file).toContain("const tag = uniqueTag();");
      expect(s.text, s.file).toContain('import { uniqueTag } from "../helpers/unique-tag";');
    }
  });

  it("no spec shares fixtures between workers under a name made from the time alone", () => {
    // `beforeAll` runs once in EVERY worker that takes tests of the file: what it creates is named with the tag.
    for (const s of specs.filter((x) => /\bbeforeAll\(/.test(x.text)))
      expect(s.text, s.file).toContain("const tag = uniqueTag();");
    for (const s of specs) expect(s.text, s.file).not.toMatch(/const tag = Date\.now\(\)/);
  });

  it("a wrong password is never tried for a fixed address (five in 15 minutes lock it for the next run)", () => {
    // What is typed into the e-mail field of the sign-in form, where the same test then types a wrong password.
    const wrong = specs.filter((s) => s.text.includes('fill("not-the-password")'));
    expect(wrong.length).toBeGreaterThanOrEqual(2);
    for (const s of wrong) {
      expect(s.text, s.file).not.toContain('fill("nobody');
      expect(s.text, s.file).toMatch(/fill\(`nobody-[a-z0-9]+-\$\{tag\}@demo\.test`\)/);
    }
  });

  it("the tag holds the process id and the time, in digits only", () => {
    const tag = uniqueTag();
    expect(tag).toMatch(/^\d+$/);
    expect(tag.endsWith(String(process.pid))).toBe(true);
    expect(Number(tag.slice(0, -String(process.pid).length))).toBeGreaterThan(1_700_000_000_000);
  });
});
