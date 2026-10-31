import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { THEME_KEY, THEME_SCRIPT, parseTheme, resolveTheme } from "@/lib/theme";

// A <script> rendered by a client component makes React 19 log "Encountered a script tag while rendering React
// component", which the Next.js dev overlay shows as "1 Issue" (it came from next-themes). The theme script lives in
// the server layout instead.
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? sources(p) : /\.tsx$/.test(n) ? [p] : [];
  });
}

describe("theme", () => {
  it("no client component renders a <script> tag", () => {
    const offenders = sources("src").filter((f) => {
      const s = readFileSync(f, "utf8");
      return /^\s*["']use client["']/.test(s) && /<script[\s>]/.test(s);
    });
    expect(offenders).toEqual([]);
  });

  it("the root layout (a server component) carries the theme script", () => {
    const layout = readFileSync("src/app/layout.tsx", "utf8");
    expect(layout).not.toMatch(/^\s*["']use client["']/);
    expect(layout).toContain("THEME_SCRIPT");
    // A raw <script> in JSX also makes React 19 log the error, even from a server component: use next/script.
    expect(layout).not.toMatch(/<script[s>]/);
    expect(layout).toContain("next/script");
  });

  it("the choice is parsed and resolved", () => {
    expect(parseTheme("dark")).toBe("dark");
    expect(parseTheme("light")).toBe("light");
    expect(parseTheme("nonsense")).toBe("system");
    expect(parseTheme(null)).toBe("system");
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
    expect(resolveTheme("light", true)).toBe("light");
  });

  it("the script reads the saved choice and toggles the dark class", () => {
    expect(THEME_SCRIPT).toContain(`localStorage.getItem("${THEME_KEY}")`);
    expect(THEME_SCRIPT).toContain("prefers-color-scheme: dark");
  });
});
