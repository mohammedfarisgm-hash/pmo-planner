import { defineConfig } from "vitest/config";

// Integration tests hit a real PostgreSQL (DATABASE_URL). Run with
// `npm run test:integration` after `npm run db:local` (or docker compose).
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    environment: "node",
    include: ["tests/integration/**/*.test.ts"],
    setupFiles: ["./tests/unit/setup.ts", "dotenv/config"],
    testTimeout: 30_000,
    fileParallelism: false,
  },
});
