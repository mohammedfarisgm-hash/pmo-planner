#!/usr/bin/env bash
# Verifies the Docker image and docker-compose.yml on a machine that has Docker. THIS HAS NEVER BEEN RUN: the machine this
# project was built on has no Docker. Read docs/DOCKER-VERIFY.md first.
#
#   bash scripts/verify-docker.sh            # build, start, check, tear down (the volumes of THIS check only)
#   KEEP=1 bash scripts/verify-docker.sh     # leave it running afterwards (http://localhost:3000)
#
# It uses its own compose project name (pmo-verify) and throw-away secrets generated here, so it never touches the data of a
# normal `docker compose up`. It needs ports 3000 and 5432 free (stop `npm run dev` and `npm run db:local` first).
set -u

PROJECT="pmo-verify"
URL="http://localhost:3000"
FAILS=0
pass() { echo "  PASS  $1"; }
fail() { echo "  FAIL  $1"; FAILS=$((FAILS + 1)); }
dc() { docker compose -p "$PROJECT" "$@"; }

echo "== Docker verification =="
if ! command -v docker >/dev/null 2>&1; then
  echo "Docker is not installed or not on the PATH. Nothing was verified."
  exit 2
fi
if ! docker compose version >/dev/null 2>&1; then
  echo "'docker compose' (v2) is not available. Nothing was verified."
  exit 2
fi
for port in 3000 5432; do
  if (command -v lsof >/dev/null 2>&1 && lsof -i ":$port" >/dev/null 2>&1) ||
    (command -v ss >/dev/null 2>&1 && ss -ltn 2>/dev/null | grep -q ":$port "); then
    echo "Port $port is in use: stop whatever is using it (npm run dev, npm run db:local, another compose project) and run again."
    exit 2
  fi
done

# Throw-away secrets for this run only. No AI provider is configured on purpose: the wizard must still work from templates.
rand() { node -e "process.stdout.write(require('crypto').randomBytes(32).toString('$1'))" 2>/dev/null || openssl rand -"$1" 32; }
export AUTH_SECRET="$(rand base64)"
export ENCRYPTION_KEY="$(rand hex)"
export AI_DEFAULT_PROVIDER=""

cleanup() {
  if [ "${KEEP:-0}" = "1" ]; then
    echo "KEEP=1: left running as compose project $PROJECT. Remove with: docker compose -p $PROJECT down -v"
  else
    dc down -v >/dev/null 2>&1
  fi
}
trap cleanup EXIT

echo "-- 1. build the image"
if dc build app; then pass "image builds"; else fail "image build"; echo "Build failed: nothing else can be checked."; exit 1; fi

echo "-- 2. start postgres and the app on a fresh volume"
if dc up -d; then pass "containers started"; else fail "compose up"; exit 1; fi

echo "-- 3. wait for the sign-in page (up to 3 minutes)"
ok=0
for _ in $(seq 1 90); do
  code="$(curl -s -o /dev/null -w '%{http_code}' "$URL/login" || true)"
  if [ "$code" = "200" ]; then ok=1; break; fi
  sleep 2
done
if [ "$ok" = "1" ]; then pass "GET /login answers 200"; else
  fail "GET /login did not answer 200 (last code: ${code:-none})"
  echo "---- app log (last 40 lines) ----"
  dc logs --tail 40 app
fi

echo "-- 4. every migration was applied on the fresh volume (the entrypoint runs prisma migrate deploy)"
expected="$(find prisma/migrations -mindepth 1 -maxdepth 1 -type d | wc -l | tr -d ' ')"
applied="$(dc exec -T postgres psql -U pmo -d pmo_planner -tA -c 'select count(*) from "_prisma_migrations" where finished_at is not null' 2>/dev/null | tr -d ' \r')"
if [ -n "$applied" ] && [ "$applied" = "$expected" ]; then pass "$applied of $expected migrations applied"; else fail "migrations applied: '${applied:-none}', expected $expected"; fi

echo "-- 5. the page says what it should, and the session endpoint answers"
if curl -s "$URL/login" | grep -q "Sign in to PMO Planner"; then pass "sign-in page text"; else fail "sign-in page text"; fi
if curl -s "$URL/api/auth/session" | grep -qE '^(null|\{\})'; then pass "/api/auth/session answers (signed out)"; else fail "/api/auth/session"; fi

echo "-- 6. files the app reads at run time are in the image"
if dc exec -T app test -f assets/fonts/noto-sans-arabic/arabic-400.woff; then pass "Arabic PDF font is in the image"; else fail "Arabic PDF font missing from the image (assets/fonts is traced by next.config.ts outputFileTracingIncludes)"; fi
if dc exec -T app sh -c 'ls messages/*.json >/dev/null 2>&1 || ls .next/server -R 2>/dev/null | grep -q "ar.json"'; then pass "message files present"; else echo "  NOTE  could not see messages/*.json in the image (they may be bundled); the Arabic sign-in check below decides"; fi

echo "-- 7. Arabic sign-in page (cookie pmo_locale=ar)"
if curl -s -H 'Cookie: pmo_locale=ar' "$URL/login" | grep -q 'dir="rtl"'; then pass "Arabic page is right to left"; else fail "Arabic page is not right to left"; fi

echo "-- 8. the app does not run test-only switches"
if curl -s "$URL/login" | grep -q "test-clock-warning\|test-ai-warning"; then fail "a test-only switch is active in the container"; else pass "no test-only switch banner"; fi

echo
if [ "$FAILS" -eq 0 ]; then
  echo "RESULT: PASS (all checks)"
  exit 0
fi
echo "RESULT: FAIL ($FAILS check(s) failed)"
exit 1
