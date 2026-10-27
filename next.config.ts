import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // PMO Planner is a multi-tenant, DB-driven app where nearly every route
  // renders per-organization data. We intentionally keep standard dynamic
  // rendering (no Cache Components / PPR) to avoid the complexity of manual
  // cache boundaries around tenant-scoped data; see CLAUDE.md.
  output: "standalone",
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
