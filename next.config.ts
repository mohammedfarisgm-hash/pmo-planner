import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // PMO Planner is a multi-tenant, DB-driven app where nearly every route
  // renders per-organization data. We intentionally keep standard dynamic
  // rendering (no Cache Components / PPR) to avoid the complexity of manual
  // cache boundaries around tenant-scoped data; see CLAUDE.md.
  output: "standalone",
  // Dev only: opening the app as http://127.0.0.1:3000 (instead of localhost) made the dev server block its own
  // HMR socket and the Next.js dev overlay showed "1 Issue". Has no effect on production builds.
  allowedDevOrigins: ["127.0.0.1"],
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
