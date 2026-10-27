/**
 * Seed script placeholder (Phase 0).
 *
 * Phase 1 will populate this with a demo organization, org admin / PM /
 * team member / viewer users, a sample calendar with holidays, and a
 * starter project — per "DevOps: ... seed script with demo org, users, and
 * projects" in the spec and CLAUDE.md §12.
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  console.log("Seed: no-op placeholder (Phase 0). Real seed data lands in Phase 1.");
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
