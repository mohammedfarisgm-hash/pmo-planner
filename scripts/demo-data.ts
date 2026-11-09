/**
 * Housekeeping for the demo organization. Run with npm:
 *
 *   npm run demo:data -- status                 what the demo organization holds (users, projects; leftovers marked)
 *   npm run demo:data -- clean-tests            list the projects browser tests left behind (names starting "E2E ")
 *   npm run demo:data -- clean-tests --yes      ... and delete them (nothing else)
 *   npm run demo:data -- reset                  show what a reset would wipe
 *   npm run demo:data -- reset --yes            wipe the demo organization and re-seed it (same as `npm run db:seed`)
 *
 * It never changes anything without --yes, never runs when NODE_ENV is production, and refuses a database that is not on this
 * machine unless --allow-remote is given. `reset` deletes EVERYTHING in the demo organization, including any project you made
 * by hand there: read the list it prints first. (Your own organization is never touched: only the one named "Demo Organization".)
 */
import "dotenv/config";
import { spawnSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";
import { cleanTestLeftovers, demoStatus, targetProblem } from "../src/lib/demo/data";

const [command, ...flags] = process.argv.slice(2);
const yes = flags.includes("--yes");

async function main() {
  const problem = targetProblem({
    databaseUrl: process.env.DATABASE_URL,
    nodeEnv: process.env.NODE_ENV,
    allowRemote: flags.includes("--allow-remote"),
  });
  if (problem) {
    console.error(`Refused: ${problem}`);
    process.exit(2);
  }
  const prisma = new PrismaClient();
  try {
    const s = await demoStatus(prisma);
    if (!s.organizationFound)
      console.log('There is no organization named "Demo Organization" yet.');
    else {
      console.log(`Demo Organization: ${s.users.length} users, ${s.projects.length} projects`);
      for (const p of s.projects)
        console.log(
          `  ${p.testLeftover ? "[test leftover] " : "                "}${p.name} (${p.status})`
        );
    }
    if (command === "status") return;

    if (command === "clean-tests") {
      const r = await cleanTestLeftovers(prisma, { apply: yes });
      if (r.found.length === 0) console.log("No test leftovers.");
      else if (!yes)
        console.log(
          `\n${r.found.length} test leftover(s) would be deleted. Run again with --yes to delete them.`
        );
      else console.log(`\nDeleted ${r.deleted} test leftover project(s).`);
      return;
    }

    if (command === "reset") {
      if (!yes) {
        console.log(
          "\nA reset deletes ALL of the above and re-seeds the demo organization. Run again with --yes to do it."
        );
        return;
      }
      await prisma.$disconnect();
      const r = spawnSync("npx", ["tsx", "prisma/seed.ts"], { stdio: "inherit", shell: true });
      process.exit(r.status ?? 1);
    }

    console.error(
      "Usage: npm run demo:data -- <status | clean-tests | reset> [--yes] [--allow-remote]"
    );
    process.exit(1);
  } finally {
    await prisma.$disconnect().catch(() => {});
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
