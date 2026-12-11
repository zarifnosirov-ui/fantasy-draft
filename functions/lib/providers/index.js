// Выбор источника статистики и учёт запросов к API (дневной лимит тарифа).
import { db, FieldValue } from '../db.js';
import { ApiFootballProvider } from './api-football.js';
import { MockProvider } from './mock.js';

export const MAX_IDS_PER_REQUEST = 20;
export class ApiLimitError extends Error {}

const today = () => new Date().toISOString().slice(0, 10);

export async function requestsToday() {
  const s = await db.doc(`system/usage_${today()}`).get();
  return s.exists ? s.data().requests || 0 : 0;
}

let mock = null;

/** provider: 'mock' или 'api-football'; key — ключ API; limit — сколько запросов в день можно. */
export function getProvider({ provider, key, limit }) {
  if (provider === 'mock') return (mock ??= new MockProvider());
  if (!key) throw new Error('Не задан ключ API_FOOTBALL_KEY (или включите демо-режим STATS_PROVIDER=mock)');
  return new ApiFootballProvider(key, async () => {
    const ref = db.doc(`system/usage_${today()}`);
    const n = await db.runTransaction(async tx => {
      const s = await tx.get(ref);
      const next = (s.exists ? s.data().requests || 0 : 0) + 1;
      tx.set(ref, { requests: next, at: FieldValue.serverTimestamp() }, { merge: true });
      return next;
    });
    if (n > limit) throw new ApiLimitError(`Достигнут дневной лимит API (${limit})`);
  });
}
