import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Live provider smoke tests: `npm run test:live`. Keys/models come from .env.
const serverOnlyStub = fileURLToPath(
  new URL("./tests/helpers/server-only-stub.ts", import.meta.url)
);

export default defineConfig({
  resolve: { tsconfigPaths: true, alias: { "server-only": serverOnlyStub } },
  test: {
    environment: "node",
    include: ["tests/live/**/*.test.ts"],
    // dotenv first, so the unit-test default (AI_DEFAULT_PROVIDER=MOCK) can't mask the real setting.
    setupFiles: ["dotenv/config"],
    testTimeout: 60_000,
    fileParallelism: false,
  },
});
