import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { snapshotDifferences, takeDemoSnapshot } from "./demo-snapshot";

/**
 * The browser tests leave the shared demo organization as they found it (Phase 10, slice B2).
 *
 * Playwright's global setup: before the first test it takes a snapshot of the demo organization (`takeDemoSnapshot`), and
 * the function it returns runs after the last test, takes the snapshot again and FAILS the run when anything differs,
 * naming each difference. A test that makes something in the demo organization (a project, a template, a use of a
 * template, a holiday, a user, a setting) must remove or restore it; better, it works in an organization of its own.
 */
export default async function demoGuard() {
  const prisma = new PrismaClient();
  const before = await takeDemoSnapshot(prisma);
  await prisma.$disconnect();
  if (!before) return; // no demo seed: nothing to protect (the tests that need it say so themselves)

  return async () => {
    const db = new PrismaClient();
    try {
      const after = await takeDemoSnapshot(db);
      const changed = after
        ? snapshotDifferences(before, after)
        : ["the demo organization is gone"];
      if (changed.length)
        throw new Error(
          `The browser tests changed the shared demo organization (they must leave it as they found it):\n- ${changed.join("\n- ")}`
        );
    } finally {
      await db.$disconnect();
    }
  };
}
