#!/usr/bin/env bash
# Сквозной тест сезона на эмуляторах Firebase с демо-данными.
# Нужно: Node 22, Java 17+, firebase-tools (npm i -g firebase-tools).
set -euo pipefail
cd "$(dirname "$0")/.."
(cd functions && npm install --silent && npm run copy-domain --silent)
(cd tests && npm install --silent)
# демо-провайдер вместо API-Football; ключ в эмуляторе не нужен
printf 'STATS_PROVIDER=mock\n' > functions/.env.local
printf 'API_FOOTBALL_KEY=demo\n' > functions/.secret.local
firebase emulators:exec --project demo-fd --only auth,firestore,functions \
  "cd tests && node --test --test-force-exit --test-concurrency=1 season.test.mjs"
