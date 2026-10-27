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
#   7. Playwright E2E (skipped automatically if browsers / DB aren't
#      available in this environment — see below)
set -euo pipefail

cd "$(dirname "$0")/.."

echo "==> [1/7] Prettier format check"
npm run format:check

echo "==> [2/7] TypeScript type-check"
npm run typecheck

echo "==> [3/7] ESLint"
npm run lint

echo "==> [4/7] No hardcoded AI model names"
npm run check:no-hardcoded-models

echo "==> [5/7] Prisma schema validate + generate"
npx prisma validate
npx prisma generate

echo "==> [6/7] Unit tests (Vitest, coverage)"
npm run test:coverage

if [ "${SKIP_E2E:-}" = "1" ]; then
  echo "==> [7/7] Playwright E2E — SKIPPED (SKIP_E2E=1)"
else
  echo "==> [7/7] Playwright E2E"
  npm run test:e2e
fi

echo ""
echo "All checks passed."
