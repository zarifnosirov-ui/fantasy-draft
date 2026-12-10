#!/usr/bin/env bash
# Сквозной тест сервисов на локальном Postgres + PostgREST (без Supabase).
# Требуется: postgres (локальный), бинарник postgrest в PATH или в $POSTGREST.
set -euo pipefail
cd "$(dirname "$0")/../.."
ADMIN_URL="${TEST_DATABASE_URL:-postgresql:///postgres}"
DB=draft_league_it
SECRET="integration-test-secret-integration-test-secret"
POSTGREST="${POSTGREST:-postgrest}"
psql "$ADMIN_URL" -qc "drop database if exists $DB" -c "create database $DB"
URL="${ADMIN_URL%/*}/$DB"
psql "$URL" -q -v ON_ERROR_STOP=1 -f supabase/tests/auth_shim.sql
for f in supabase/migrations/*.sql; do psql "$URL" -q -v ON_ERROR_STOP=1 -f "$f"; done
psql "$URL" -q -c "grant all on all tables in schema public to service_role; grant usage, select on all sequences in schema public to service_role; grant execute on all functions in schema public to service_role; grant all on schema auth to service_role; grant all on all tables in schema auth to service_role;"

PGRST_DB_URI="postgres://authenticator:authenticator@127.0.0.1:5432/$DB" PGRST_DB_SCHEMAS=public PGRST_DB_ANON_ROLE=anon \
  PGRST_JWT_SECRET="$SECRET" PGRST_SERVER_PORT=3001 PGRST_DB_MAX_ROWS=1000 "$POSTGREST" >/tmp/postgrest.log 2>&1 &
PG_PID=$!
node tests/integration/rest-proxy.mjs >/tmp/rest-proxy.log 2>&1 &
PX_PID=$!
trap 'kill $PG_PID $PX_PID 2>/dev/null || true' EXIT
for i in $(seq 1 30); do curl -sf http://127.0.0.1:3002/rest/v1/ >/dev/null && break; sleep 0.5; done

export NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:3002
export NEXT_PUBLIC_SUPABASE_ANON_KEY=$(node tests/integration/jwt.mjs "$SECRET" anon)
export SUPABASE_SERVICE_ROLE_KEY=$(node tests/integration/jwt.mjs "$SECRET" service_role)
export STATS_PROVIDER=mock
export INTEGRATION_DB_URL="$URL"
npx vitest run --config tests/integration/vitest.config.ts "$@"
