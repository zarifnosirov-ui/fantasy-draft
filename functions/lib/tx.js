// Заявки (waivers), свободные агенты и обмены.
//   leagues/main/claims/{id}  { teamId, add, drop, priority, status: pending|won|failed|cancelled, reason, gw, createdAt }
//   leagues/main/trades/{id}  { from, to, give: [ids], get: [ids], message, status: proposed|voting|executed|rejected|cancelled|vetoed|failed,
//                               votes: { teamId: true (за) | false (против) }, voteEnds (ms), reason, createdAt }
import { db, sub, fail, feed, audit, getTeams, FieldValue } from './db.js';
import { loadPool, rp } from './pool.js';
import { pushToTeam, pushToLeague } from './notify.js';
import { nextWeekly, formatLeagueTime } from '../domain/time.js';
import { rosterViolation } from '../domain/draft.js';
import { processWaivers as runWaivers, tradeVetoed, validateTrade, transactionMode } from '../domain/transactions.js';
import { currentAndNext, getGameweeks, getSchedule, repairFutureLineups, standingsFrom } from './season.js';

/** Какие транзакции доступны сейчас. */
export async function transactionState(league, gws) {
  gws = gws || await getGameweeks();
  const { current, next } = currentAndNext(gws);
  if (!['season', 'playoffs'].includes(league.status) || !gws.length) return { mode: 'closed', current, next, waiverRunAt: null, tradesOpen: false };
  const mode = transactionMode(!!current, !!current?.waiversAt);
  const s = league.settings;
  const waiverRunAt = current && !current.waiversAt ? nextWeekly(new Date(current.deadlineMs), s.waivers.weekday, s.waivers.time, league.tz).getTime() : null;
  const tdl = gws.find(g => g.n === s.tradeDeadlineGameweek);
  const tradesOpen = league.status === 'season' && !(tdl && tdl.deadlineMs <= Date.now());
  return { mode, current, next, waiverRunAt, tradesOpen };
}

const rosterOf = (team, pool) => (team.roster || []).map(id => pool.get(id)).filter(Boolean).map(rp);
const names = (ids, pool) => ids.map(id => pool.get(id)?.name || '?').join(', ');

function checkSwap(league, team, teams, pool, addId, dropId) {
  const add = pool.get(addId);
  if (!add || add.status === 'left') fail('Игрок недоступен');
  if (teams.some(t => (t.roster || []).includes(addId))) fail('Игрок уже в команде');
  if (!(team.roster || []).includes(dropId)) fail('Отчисляемый игрок не в вашем составе');
  const v = rosterViolation([...rosterOf(team, pool).filter(p => p.id !== dropId), rp(add)], league.settings);
  if (v) fail(v);
  return add;
}

/** Атомарная замена в составе: проверка занятости игрока внутри транзакции. */
async function swapRoster(league, teamId, addId, dropId, pool) {
  await db.runTransaction(async tx => {
    const snap = await tx.get(sub('teams'));
    const teams = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    const team = teams.find(t => t.id === teamId);
    checkSwap(league, team, teams, pool, addId, dropId);
    tx.update(sub('teams').doc(teamId), { roster: [...team.roster.filter(id => id !== dropId), addId] });
  });
}

// ───────────── Заявки ─────────────

export async function addPlayer(league, team, uid, addId, dropId) {
  const state = await transactionState(league);
  if (state.mode === 'closed') fail('Сейчас транзакции закрыты');
  const pool = await loadPool();
  const teams = await getTeams();
  const add = checkSwap(league, team, teams, pool, addId, dropId);
  if (state.mode === 'claims') {
    const mine = await sub('claims').where('teamId', '==', team.id).where('status', '==', 'pending').get();
    if (mine.docs.some(d => d.data().add === addId && d.data().drop === dropId)) fail('Такая заявка уже подана');
    const priority = Math.max(0, ...mine.docs.map(d => d.data().priority)) + 1;
    await sub('claims').add({ teamId: team.id, add: addId, drop: dropId, priority, status: 'pending', gw: state.current?.n ?? 0, createdAt: FieldValue.serverTimestamp(), by: uid });
    await audit(uid, 'waiver.claim', { addId, dropId });
    return { mode: 'claims', message: `Заявка подана: ${add.name}. Разбор — ${formatLeagueTime(new Date(state.waiverRunAt), league.tz)}` };
  }
  await swapRoster(league, team.id, addId, dropId, pool);
  const fresh = (await getTeams()).find(t => t.id === team.id);
  await repairFutureLineups(league, fresh, pool);
  const text = `${team.name}: +${add.name}, −${pool.get(dropId)?.name}`;
  await feed('free_agent', text, { teamId: team.id });
  await audit(uid, 'free_agent.swap', { addId, dropId });
  return { mode: 'free', message: `${add.name} в вашей команде` };
}

export async function cancelClaim(team, claimId) {
  const ref = sub('claims').doc(claimId);
  const c = await ref.get();
  if (!c.exists || c.data().teamId !== team.id || c.data().status !== 'pending') fail('Заявка не найдена');
  await ref.update({ status: 'cancelled' });
}

export async function reorderClaims(team, ids) {
  const batch = db.batch();
  const snaps = await db.getAll(...ids.map(id => sub('claims').doc(id)));
  snaps.forEach((s, i) => {
    if (s.exists && s.data().teamId === team.id && s.data().status === 'pending') batch.update(s.ref, { priority: i + 1 });
  });
  await batch.commit();
}

/** Разбор заявок по обратному порядку таблицы (ФТ-23). */
export async function processWaivers(league, gw) {
  const teams = await getTeams();
  const matchups = await getSchedule();
  const standings = standingsFrom(teams.map(t => t.id), matchups);
  const order = standings.some(s => s.played > 0)
    ? [...standings].reverse().map(s => s.teamId)
    : [...teams].sort((a, b) => (a.waiverPriority ?? 99) - (b.waiverPriority ?? 99)).map(t => t.id);
  const snap = await sub('claims').where('status', '==', 'pending').get();
  const claims = snap.docs.map(d => ({ id: d.id, ...d.data() }));
  const pool = await loadPool();
  const res = runWaivers(
    order,
    claims.map(c => ({ id: c.id, teamId: c.teamId, addId: c.add, dropId: c.drop, priority: c.priority })),
    new Map(teams.map(t => [t.id, rosterOf(t, pool)])),
    new Map([...pool].map(([k, v]) => [k, rp(v)])),
    new Set(teams.flatMap(t => t.roster || [])),
    league.settings,
  );
  const failedExec = new Set();
  for (const c of res.executed) {
    try { await swapRoster(league, c.teamId, c.addId, c.dropId, pool); } catch { failedExec.add(c.id); }
  }
  const lines = [];
  const batch = db.batch();
  const byTeam = new Map();
  for (const o of res.outcomes) {
    const c = claims.find(x => x.id === o.id);
    const won = o.status === 'won' && !failedExec.has(o.id);
    const reason = won ? null : o.reason || 'Ошибка при исполнении';
    batch.update(sub('claims').doc(o.id), { status: won ? 'won' : 'failed', reason, processedAt: FieldValue.serverTimestamp() });
    const team = teams.find(t => t.id === c.teamId);
    if (won) lines.push(`${team?.name}: +${pool.get(c.add)?.name}, −${pool.get(c.drop)?.name}`);
    byTeam.set(c.teamId, [...(byTeam.get(c.teamId) || []), `${won ? '✅' : '❌'} ${pool.get(c.add)?.name}${reason ? ` — ${reason}` : ''}`]);
  }
  batch.update(sub('gameweeks').doc(String(gw.n)), { waiversAt: FieldValue.serverTimestamp() });
  await batch.commit();
  for (const t of await getTeams()) await repairFutureLineups(league, t, pool);
  const text = lines.length ? `Разбор заявок:\n${lines.join('\n')}` : 'Разбор заявок: удовлетворённых заявок нет';
  await feed('waivers', text, { gw: gw.n });
  for (const [teamId, l] of byTeam) await pushToTeam(teamId, { title: '📋 Итоги заявок', body: l.join('\n'), tag: 'waivers', url: '#/transactions' });
  await audit(null, 'waiver.process', { executed: res.executed.length - failedExec.size, total: claims.length });
}

// ───────────── Обмены ─────────────

async function tradeCheck(league, t, teams, pool) {
  const a = teams.find(x => x.id === t.from), b = teams.find(x => x.id === t.to);
  if (!a || !b) return 'Команда не найдена';
  return validateTrade(rosterOf(a, pool), rosterOf(b, pool), t.give, t.get, league.settings);
}

export async function proposeTrade(league, team, uid, { to, give, get, message }) {
  const state = await transactionState(league);
  if (!state.tradesOpen) fail('Окно обменов закрыто');
  if (team.id === to) fail('Нельзя меняться с самим собой');
  const [teams, pool] = await Promise.all([getTeams(), loadPool()]);
  const err = await tradeCheck(league, { from: team.id, to, give, get }, teams, pool);
  if (err) fail(err);
  const ref = await sub('trades').add({ from: team.id, to, give, get, message: String(message || '').slice(0, 300), status: 'proposed', votes: {}, createdAt: FieldValue.serverTimestamp() });
  await pushToTeam(to, { title: `🤝 ${team.name} предлагает обмен`, body: `${names(give, pool)} ↔ ${names(get, pool)}`, tag: 'trade', url: '#/transactions' });
  await audit(uid, 'trade.propose', { tradeId: ref.id, to, give, get });
}

async function loadTrade(id) {
  const s = await sub('trades').doc(id).get();
  if (!s.exists) fail('Обмен не найден');
  return { id, ...s.data() };
}

export async function respondTrade(league, team, uid, tradeId, accept) {
  const t = await loadTrade(tradeId);
  if (t.to !== team.id) fail('Это предложение не вам');
  if (t.status !== 'proposed') fail('Предложение уже неактуально');
  if (!accept) {
    await sub('trades').doc(t.id).update({ status: 'rejected' });
    await pushToTeam(t.from, { title: '🙅 Обмен отклонён', body: `${team.name} отказались от обмена`, tag: 'trade', url: '#/transactions' });
    await audit(uid, 'trade.reject', { tradeId });
    return;
  }
  const state = await transactionState(league);
  if (!state.tradesOpen) fail('Окно обменов закрыто');
  const [teams, pool] = await Promise.all([getTeams(), loadPool()]);
  const err = await tradeCheck(league, t, teams, pool);
  if (err) fail(err);
  const voteEnds = Date.now() + league.settings.tradeVoteHours * 3600_000;
  await sub('trades').doc(t.id).update({ status: 'voting', voteEnds });
  const name = id => teams.find(x => x.id === id)?.name;
  const text = `${name(t.from)} ⇄ ${name(t.to)}: ${names(t.give, pool)} ↔ ${names(t.get, pool)}`;
  await feed('trade_vote', `На голосовании обмен: ${text}`, { tradeId: t.id });
  await pushToLeague({ title: '🗳 Голосование по обмену', body: `${text}. ${league.settings.tradeVoteHours} ч на голосование`, tag: 'trade', url: '#/transactions' }, { except: [t.from, t.to] });
  await pushToTeam(t.from, { title: '🤝 Обмен принят', body: 'Вторая сторона согласна, идёт голосование лиги', tag: 'trade', url: '#/transactions' });
  await audit(uid, 'trade.accept', { tradeId });
}

export async function cancelTrade(team, uid, tradeId) {
  const t = await loadTrade(tradeId);
  if (t.from !== team.id) fail('Отменить может только автор предложения');
  if (t.status !== 'proposed') fail('Предложение уже принято или закрыто');
  await sub('trades').doc(t.id).update({ status: 'cancelled' });
  await audit(uid, 'trade.cancel', { tradeId });
}

export async function voteTrade(team, uid, tradeId, approve) {
  const t = await loadTrade(tradeId);
  if (t.status !== 'voting') fail('Голосование закрыто');
  if (t.from === team.id || t.to === team.id) fail('Участники обмена не голосуют');
  await sub('trades').doc(t.id).update({ [`votes.${team.id}`]: !!approve });
  await audit(uid, 'trade.vote', { tradeId, approve: !!approve });
}

export async function vetoTrade(uid, tradeId, reason) {
  const t = await loadTrade(tradeId);
  if (!['proposed', 'voting'].includes(t.status)) fail('Обмен уже закрыт');
  await sub('trades').doc(t.id).update({ status: 'vetoed', reason: reason || 'Решение комиссара' });
  await feed('trade', `Комиссар отменил обмен${reason ? `: ${reason}` : ''}`, { tradeId });
  for (const id of [t.from, t.to]) await pushToTeam(id, { title: '⛔ Обмен отменён', body: `Комиссар отменил обмен${reason ? `: ${reason}` : ''}`, tag: 'trade', url: '#/transactions' });
  await audit(uid, 'trade.veto', { tradeId, reason });
}

/** Итоги голосований: исполнение или отмена (ФТ-25). */
export async function finalizeTrades(league) {
  const snap = await sub('trades').where('status', '==', 'voting').get();
  const due = snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(t => t.voteEnds <= Date.now());
  if (!due.length) return 0;
  const pool = await loadPool();
  for (const t of due) {
    const teams = await getTeams();
    const name = id => teams.find(x => x.id === id)?.name;
    const against = Object.entries(t.votes || {}).filter(([id, v]) => !v && id !== t.from && id !== t.to).length;
    const uninterested = teams.filter(x => x.id !== t.from && x.id !== t.to).length;
    const tell = async (title, body) => { for (const id of [t.from, t.to]) await pushToTeam(id, { title, body, tag: 'trade', url: '#/transactions' }); };
    if (tradeVetoed(against, uninterested)) {
      await sub('trades').doc(t.id).update({ status: 'vetoed', reason: `Против ${against} из ${uninterested}` });
      await feed('trade', `Лига отклонила обмен ${name(t.from)} ⇄ ${name(t.to)} (против ${against} из ${uninterested})`);
      await tell('⛔ Лига отклонила обмен', `Против ${against} из ${uninterested}`);
      continue;
    }
    try {
      await db.runTransaction(async tx => {
        const tSnap = await tx.get(sub('teams'));
        const all = tSnap.docs.map(d => ({ id: d.id, ...d.data() }));
        const err = await tradeCheck(league, t, all, pool);
        if (err) throw new Error(err);
        const a = all.find(x => x.id === t.from), b = all.find(x => x.id === t.to);
        tx.update(sub('teams').doc(a.id), { roster: [...a.roster.filter(id => !t.give.includes(id)), ...t.get] });
        tx.update(sub('teams').doc(b.id), { roster: [...b.roster.filter(id => !t.get.includes(id)), ...t.give] });
        tx.update(sub('trades').doc(t.id), { status: 'executed', executedAt: Date.now() });
      });
    } catch (e) {
      await sub('trades').doc(t.id).update({ status: 'failed', reason: e.message });
      await tell('⚠️ Обмен не исполнен', e.message);
      continue;
    }
    for (const tm of (await getTeams()).filter(x => x.id === t.from || x.id === t.to)) await repairFutureLineups(league, tm, pool);
    const text = `Обмен: ${name(t.from)} получает ${names(t.get, pool)}, ${name(t.to)} получает ${names(t.give, pool)}`;
    await feed('trade', text, { tradeId: t.id });
    await pushToLeague({ title: '🤝 Обмен состоялся', body: text, tag: 'trade', url: '#/league' });
    await audit(null, 'trade.execute', { tradeId: t.id });
  }
  return due.length;
}
