import "dotenv/config";
import { defineConfig } from "prisma/config";

// Prisma ORM v6 config file (forward-compatible with v7's required format).
// See CLAUDE.md §5 for why we're pinned to Prisma 6.
export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
});
