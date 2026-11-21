import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * Pages, layouts, route handlers, server actions and components never read the database themselves: they call a service in
 * src/server (which takes the Actor and decides access and scoping), CLAUDE.md sections 6 and 13. A page that imported the
 * Prisma client could read any organization's rows with nothing in between.
 *
 * Read with the TypeScript parser, so a multi-line import, a re-export or an import() counts too, and an `import type` from
 * Prisma (enum and model types) does not.
 */
const ROOT = process.cwd();
const DIRS = ["src/app", "src/components"];

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(e)) out.push(p);
  }
  return out;
}

type Use = { spec: string; typeOnly: boolean };

function moduleUses(file: string): Use[] {
  const sf = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const uses: Use[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier)) {
      const c = n.importClause;
      const typeOnly =
        !!c &&
        (c.isTypeOnly ||
          (!c.name &&
            !!c.namedBindings &&
            ts.isNamedImports(c.namedBindings) &&
            c.namedBindings.elements.length > 0 &&
            c.namedBindings.elements.every((el) => el.isTypeOnly)));
      uses.push({ spec: n.moduleSpecifier.text, typeOnly });
    } else if (
      ts.isExportDeclaration(n) &&
      n.moduleSpecifier &&
      ts.isStringLiteral(n.moduleSpecifier)
    ) {
      uses.push({ spec: n.moduleSpecifier.text, typeOnly: n.isTypeOnly });
    } else if (
      ts.isCallExpression(n) &&
      n.expression.kind === ts.SyntaxKind.ImportKeyword &&
      n.arguments[0] &&
      ts.isStringLiteralLike(n.arguments[0])
    ) {
      uses.push({ spec: n.arguments[0].text, typeOnly: false });
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return uses;
}

/** What a page or component may not use: the database layer at all, Prisma for anything but types. */
function databaseUses(file: string): string[] {
  return moduleUses(file)
    .filter(
      (u) =>
        u.spec.startsWith("@/lib/db/") ||
        /(^|\/)lib\/db\//.test(u.spec) ||
        (!u.typeOnly && (u.spec === "@prisma/client" || u.spec.startsWith("@prisma/client/")))
    )
    .map((u) => u.spec);
}

describe("pages and components go through a service for data", () => {
  const files = DIRS.flatMap((d) => walk(join(ROOT, d)));

  it("reads every page, route, action and component", () => {
    expect(files.length).toBeGreaterThan(100);
    expect(
      files.some((f) => f.replace(/\\/g, "/").endsWith("src/app/(app)/admin/ai/page.tsx"))
    ).toBe(true);
  });

  it("none of them imports the database layer or the Prisma client", () => {
    const offenders = files
      .map((f) => ({
        file: f.replace(ROOT, "").replace(/\\/g, "/").replace(/^\//, ""),
        uses: databaseUses(f),
      }))
      .filter((x) => x.uses.length > 0)
      .map((x) => `${x.file} -> ${x.uses.join(", ")}`);
    expect(offenders).toEqual([]);
  });
});

describe("the check itself", () => {
  const sample = (text: string) => {
    const dir = mkdtempSync(join(tmpdir(), "page-data-access-"));
    const f = join(dir, "sample.tsx");
    writeFileSync(f, text);
    try {
      return databaseUses(f);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  it("sees a multi-line import, a re-export and an import() of the database layer", () => {
    expect(sample('import {\n  prisma,\n} from "@/lib/db/prisma";')).toEqual(["@/lib/db/prisma"]);
    expect(sample('export { forOrg } from "@/lib/db/tenant";')).toEqual(["@/lib/db/tenant"]);
    expect(sample('const m = await import("@/lib/db/prisma");')).toEqual(["@/lib/db/prisma"]);
    expect(sample('import { PrismaClient } from "@prisma/client";')).toEqual(["@prisma/client"]);
  });

  it("lets a type from Prisma through", () => {
    expect(sample('import type { ProjectStatus } from "@prisma/client";')).toEqual([]);
    expect(sample('import { type ProjectStatus } from "@prisma/client";')).toEqual([]);
  });
});
