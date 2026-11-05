#!/usr/bin/env bash
# PMO Planner CI test script.
# Run locally with `npm run ci`, or from CI after `npm ci`.
#
# Steps mirror what should gate every PR:
#   1. Formatting check
#   2. Type-check
#   3. Lint
#   4. Hardcoded-model-name guard (acceptance criteria: no AI model name is
#      ever hardcoded anywhere in the codebase)
#   5. Prisma schema validation + client generation
#   6. Unit tests (Vitest) with coverage
#   7. Playwright E2E on a compiled build, then a production smoke test
#      (skipped with SKIP_E2E=1)
set -euo pipefail

cd "$(dirname "$0")/.."

echo "==> [1/8] Prettier format check"
npm run format:check

echo "==> [2/8] TypeScript type-check"
npm run typecheck

echo "==> [3/8] ESLint"
npm run lint

echo "==> [4/8] No hardcoded AI model names"
npm run check:no-hardcoded-models

echo "==> [5/8] Prisma schema validate + generate"
npx prisma validate
npx prisma generate

echo "==> [6/8] Unit tests (Vitest, coverage)"
npm run test:coverage

if [ "${SKIP_INTEGRATION:-}" = "1" ]; then
  echo "==> [7/8] Integration tests — SKIPPED (SKIP_INTEGRATION=1)"
else
  echo "==> [7/8] Integration tests (needs PostgreSQL at DATABASE_URL)"
  npm run test:integration
fi

if [ "${SKIP_E2E:-}" = "1" ]; then
  echo "==> [8/8] Playwright E2E — SKIPPED (SKIP_E2E=1)"
else
  # The browser tests run on a COMPILED build (no on-demand route compilation): the E2E build, the only one that may run
  # the test-only switches. Then a normal production build is smoke-tested to prove it REFUSES them.
  echo "==> [8/8] Playwright E2E (compiled build)"
  npm run test:e2e:build
  echo "==> [8/8] Production smoke test (a normal build refuses the test-only switches)"
  npm run test:prod-smoke
fi

echo ""
echo "All checks passed."
