import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// `server-only` throws outside React Server environments; tests run in plain Node.
const serverOnlyStub = fileURLToPath(
  new URL("./tests/helpers/server-only-stub.ts", import.meta.url)
);

export default defineConfig({
  plugins: [react()],
  resolve: {
    tsconfigPaths: true,
    alias: { "server-only": serverOnlyStub },
  },
  test: {
    environment: "node",
    // Some scheduler property tests loop over hundreds of schedules and take several seconds when the suite runs in parallel.
    testTimeout: 30_000,
    include: ["tests/unit/**/*.test.ts", "tests/unit/**/*.test.tsx"],
    coverage: {
      provider: "v8",
      reporter: ["text", "html", "lcov"],
      include: [
        "src/lib/scheduler/**",
        "src/lib/ai/**",
        "src/lib/crypto/**",
        "src/lib/plan/**",
        "src/lib/stakeholders/**",
      ],
    },
    setupFiles: ["./tests/unit/setup.ts", "./tests/helpers/clear-provider-env.ts"],
  },
});
