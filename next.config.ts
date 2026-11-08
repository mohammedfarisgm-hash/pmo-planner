import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

// No language segment in the URL: the language comes from the person (see src/i18n/request.ts).
const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const nextConfig: NextConfig = {
  // PMO Planner is a multi-tenant, DB-driven app where nearly every route
  // renders per-organization data. We intentionally keep standard dynamic
  // rendering (no Cache Components / PPR) to avoid the complexity of manual
  // cache boundaries around tenant-scoped data; see CLAUDE.md.
  output: "standalone",
  // The Arabic PDF reads its font files at run time (assets/fonts): the standalone build must carry them.
  outputFileTracingIncludes: {
    "/api/projects/[projectId]/export/[format]": ["./assets/fonts/**/*"],
  },
  // Compiled into the bundle: "1" only for the browser tests' build (`PMO_E2E_BUILD=1 next build`), "" for every other
  // build. It is one half of what lets a compiled build run the test-only switches (see src/lib/test-mode.ts).
  env: { PMO_E2E_BUILD: process.env.PMO_E2E_BUILD === "1" ? "1" : "" },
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

export default withNextIntl(nextConfig);
