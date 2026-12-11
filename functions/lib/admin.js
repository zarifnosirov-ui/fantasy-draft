// Действия комиссара (ФТ-29, 30): правка статистики, пересчёт, перевод игроков и т.п.
// Каждое действие пишется в журнал (leagues/main/audit).
import { db, sub, fail, feed, audit, getTeams, requireLeague, FieldValue } from './db.js';
import { loadPool } from './pool.js';
import { getGameweek, getGameweeks, publishGameweek, recomputeGameweek, repairFutureLineups, shiftGameweeks } from './season.js';
import { EMPTY_STAT } from '../domain/scoring.js';

const STAT_KEYS = Object.keys(EMPTY_STAT);

/** Правка статистики игрока в матче. Хранится отдельно и не затирается загрузкой из API. */
export async function editStat(uid, { fixtureId, playerId, patch, reason }) {
  if (!reason || String(reason).trim().length < 3) fail('Укажите причину правки');
  const fx = await db.collection('fixtures').doc(fixtureId).get();
  if (!fx.exists) fail('Матч не найден');
  const clean = {};
  for (const [k, v] of Object.entries(patch || {})) {
    if (!STAT_KEYS.includes(k)) continue;
    if (v === null || v === '') clean[k] = null; // поле очищено
    else if (Number.isFinite(Number(v))) clean[k] = Number(v);
  }
  // пустое поле = убрать правку и вернуть значение из API
  const ref = db.collection('stats').doc(fixtureId);
  const snap = await ref.get();
  const cur = { ...(snap.exists ? snap.data().override?.[playerId] || {} : {}) };
  for (const [k, v] of Object.entries(clean)) { if (v === null) delete cur[k]; else cur[k] = v; }
  if (!snap.exists) await ref.set({ players: {} });
  await ref.update({ [`override.${playerId}`]: Object.keys(cur).length ? cur : FieldValue.delete() });
  await audit(uid, 'stat.edit', { fixtureId, playerId, patch: clean, reason });
  const kickoff = fx.data().kickoff;
  const gw = (await getGameweeks()).find(g => kickoff >= g.deadlineMs && kickoff < g.endMs);
  if (gw && gw.status !== 'open') await recomputeGameweek(await requireLeague(), gw, gw.status === 'scoring' || gw.status === 'closed');
  const pool = await loadPool();
  await feed('admin', `Комиссар исправил статистику: ${pool.get(playerId)?.name || playerId} (${reason})`);
}

export async function recalc(uid, n) {
  const gw = await getGameweek(n);
  if (!gw) fail('Тур не найден');
  await recomputeGameweek(await requireLeague(), gw, gw.status === 'scoring' || gw.status === 'closed');
  await audit(uid, 'gameweek.recalc', { gw: n });
}

export async function publishNow(uid, n) {
  const gw = await getGameweek(n);
  if (!gw) fail('Тур не найден');
  if (gw.status !== 'live') fail('Опубликовать можно тур, который идёт (после дедлайна)');
  await publishGameweek(await requireLeague(), gw);
  await audit(uid, 'gameweek.publish', { gw: n });
}

export async function shift(uid, fromN, days) {
  if (!Number.isInteger(days) || Math.abs(days) > 28) fail('Сдвиг — целое число дней, не больше 28');
  await shiftGameweeks(fromN, days);
  await audit(uid, 'gameweek.shift', { from: fromN, days });
  await feed('admin', `Туры с ${fromN}-го сдвинуты на ${days} дн.`);
}

/** Перевод игрока: из команды в команду или в свободные агенты (toTeamId = null). */
export async function transferPlayer(uid, { playerId, toTeamId, reason }) {
  const league = await requireLeague();
  const pool = await loadPool();
  if (!pool.has(playerId)) fail('Игрок не найден');
  let from = null;
  await db.runTransaction(async tx => {
    const snap = await tx.get(sub('teams'));
    const teams = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    const owner = teams.find(t => (t.roster || []).includes(playerId));
    if (owner?.id === toTeamId) fail('Игрок уже в этой команде');
    if (!owner && !toTeamId) fail('Игрок и так свободен');
    if (owner) tx.update(sub('teams').doc(owner.id), { roster: owner.roster.filter(id => id !== playerId) });
    if (toTeamId) {
      const to = teams.find(t => t.id === toTeamId);
      if (!to) fail('Команда не найдена');
      tx.update(sub('teams').doc(toTeamId), { roster: [...(to.roster || []), playerId] });
    }
    from = owner?.id || null;
  });
  for (const t of (await getTeams()).filter(x => x.id === from || x.id === toTeamId)) await repairFutureLineups(league, t, pool);
  const teams = await getTeams();
  const nm = id => (id ? teams.find(t => t.id === id)?.name : 'свободные агенты');
  await feed('admin', `Комиссар перевёл ${pool.get(playerId).name}: ${nm(from)} → ${nm(toTeamId)}${reason ? ` (${reason})` : ''}`);
  await audit(uid, 'player.transfer', { playerId, from, to: toTeamId, reason });
}
