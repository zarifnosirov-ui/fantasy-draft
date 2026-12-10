#!/usr/bin/env bash
# Проверка интерфейса на данных из run.sh: поднимает PostgREST, прокси с заглушкой Auth и next dev,
# затем открывает экраны в Chromium, сохраняет скриншоты и ошибки консоли.
# Пример: ./tests/integration/run.sh -t "загружает|проводит|сохраняет|принимает|исполняет" && ./tests/integration/ui.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
ADMIN_URL="${TEST_DATABASE_URL:-postgresql:///postgres}"
DB=draft_league_it
SECRET="integration-test-secret-integration-test-secret"
POSTGREST="${POSTGREST:-postgrest}"
PGRST_DB_URI="postgres://authenticator:authenticator@127.0.0.1:5432/$DB" PGRST_DB_SCHEMAS=public PGRST_DB_ANON_ROLE=anon \
  PGRST_JWT_SECRET="$SECRET" PGRST_SERVER_PORT=3001 PGRST_DB_MAX_ROWS=1000 "$POSTGREST" >/tmp/postgrest.log 2>&1 &
PG_PID=$!
node tests/integration/rest-proxy.mjs >/tmp/rest-proxy.log 2>&1 &
PX_PID=$!
export NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:3002
export NEXT_PUBLIC_SUPABASE_ANON_KEY=$(node tests/integration/jwt.mjs "$SECRET" anon)
export SUPABASE_SERVICE_ROLE_KEY=$(node tests/integration/jwt.mjs "$SECRET" service_role)
export STATS_PROVIDER=mock
setsid npx next dev -p 3100 >/tmp/next-dev.log 2>&1 &
NX_PID=$!
trap 'kill $PG_PID $PX_PID 2>/dev/null; kill -- -$NX_PID 2>/dev/null || true' EXIT
for i in $(seq 1 60); do curl -s -o /dev/null http://localhost:3100/login && break; sleep 1; done
USER_ID="${UI_USER:-00000000-0000-0000-0000-0000000000aa}"
export UI_TOKEN=$(node tests/integration/jwt.mjs "$SECRET" authenticated "$USER_ID")
export UI_OUT="${UI_OUT:-/tmp/ui-shots}"
node "${UI_SCRIPT:-tests/integration/ui-smoke.mjs}"
