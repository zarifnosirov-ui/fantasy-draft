#!/usr/bin/env bash
# Применяет миграции к чистой локальной базе Postgres и запускает проверки.
# Требуется Postgres 15+; строку подключения можно задать через TEST_DATABASE_URL.
set -euo pipefail
cd "$(dirname "$0")/.."
ADMIN_URL="${TEST_DATABASE_URL:-postgresql:///postgres}"
DB=draft_league_test
psql "$ADMIN_URL" -qc "drop database if exists $DB" -c "create database $DB"
URL="${ADMIN_URL%/*}/$DB"
psql "$URL" -q -v ON_ERROR_STOP=1 -f supabase/tests/auth_shim.sql
for f in supabase/migrations/*.sql; do psql "$URL" -q -v ON_ERROR_STOP=1 -f "$f"; done
psql "$URL" -q -v ON_ERROR_STOP=1 -f supabase/tests/db_test.sql
