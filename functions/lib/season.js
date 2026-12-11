// Сезон: календарь, составы на тур, подсчёт очков, публикация туров, плей-офф.
//   leagues/main/gameweeks/{n}   { n, deadline, end, status: open|live|scoring|closed, playoff,
//                                  publishedAt, closedAt, waiversAt, reminded, teamScores: { teamId: очки } }
//   leagues/main/scores/{n}      { scores: { pid: { p: очки, m: минуты, b: [{ l: событие, c: кол-во, p: очки }] } } } — отдельно, чтобы не грузить лишнее
//   leagues/main/lineups/{n}_{teamId} { gw, teamId, formation, starters, bench, captain, vice, locked, deadline, final, total }
//   leagues/main/state/schedule  { matchups: [{ id, gw, a, b|null (медиана), stage, seedA, seedB, sa, sb, done }] }
//   leagues/main/state/points    { season: { pid: очки за сезон } }
//   fixtures/{id}  { comp, home, away, kickoff (ms), status, hg, ag, loadedAt, refreshedAt }
//   stats/{fixtureId} { players: { pid: статистика }, override: { pid: правка комиссара } }
import { db, L, sub, stateDoc, ts, ms, feed, getTeams, requireLeague, FieldValue, chunk } from './db.js';
import { loadPool } from './pool.js';
import { pushToLeague } from './notify.js';
import { nextWeekly } from '../domain/time.js';
import { applyAutoSubs, defaultLineup, repairLineup, teamTotal, validateLineup } from '../domain/lineup.js';
import { scoreGameweek, EMPTY_STAT } from '../domain/scoring.js';
import { computeStandings, median, playoffRound1, playoffRound2, playoffRoundsCount, playoffWinner, roundRobin, STAGE_LABEL } from '../domain/schedule.js';

const round1 = x => Math.round(x * 10) / 10;

// ───────────── Туры и календарь ─────────────

export async function getGameweeks() {
  const snap = await sub('gameweeks').get();
  return snap.docs.map(d => toGw(d)).sort((a, b) => a.n - b.n);
}
const toGw = d => {
  const x = d.data();
  return { ...x, id: d.id, deadlineMs: ms(x.deadline), endMs: ms(x.end), publishedMs: ms(x.publishedAt) };
};
export async function getGameweek(n) {
  const d = await sub('gameweeks').doc(String(n)).get();
  return d.exists ? toGw(d) : null;
}

/** Текущий тур (дедлайн прошёл) и следующий (дедлайн впереди). */
export function currentAndNext(gws, now = Date.now()) {
  const past = gws.filter(g => g.deadlineMs <= now);
  return { current: past[past.length - 1] || null, next: gws.find(g => g.deadlineMs > now) || null };
}

export async function getSchedule() {
  const s = await stateDoc('schedule').get();
  return s.exists ? s.data().matchups || [] : [];
}

/** Календарь после драфта: туры по неделям, круговая система H2H, места под плей-офф. */
export async function generateSeason(league, teamOrder, now = Date.now()) {
  const existing = await sub('gameweeks').limit(1).get();
  if (!existing.empty) return;
  const s = league.settings;
  const rounds = roundRobin(teamOrder, s.roundRobinCycles);
  const playoffs = teamOrder.length >= s.playoffTeams ? playoffRoundsCount(s.playoffTeams) : 0;
  const total = rounds.length + playoffs;
  const deadlines = [];
  let t = new Date(now);
  for (let i = 0; i <= total; i++) {
    t = nextWeekly(t, s.deadline.weekday, s.deadline.time, league.tz);
    deadlines.push(t.getTime());
  }
  const batch = db.batch();
  for (let i = 0; i < total; i++) {
    batch.set(sub('gameweeks').doc(String(i + 1)), {
      n: i + 1, deadline: ts(deadlines[i]), end: ts(deadlines[i + 1]), status: 'open', playoff: i >= rounds.length,
      publishedAt: null, closedAt: null, waiversAt: null, reminded: false, teamScores: {},
    });
  }
  const matchups = rounds.flatMap((round, i) => round.map((p, j) => ({ id: `${i + 1}-${j}`, gw: i + 1, a: p.a, b: p.b, stage: 'regular', sa: 0, sb: 0, done: false })));
  batch.set(stateDoc('schedule'), { matchups });
  await batch.commit();
}

/** Сдвиг тура и всех следующих на N дней (перерыв на сборные). */
export async function shiftGameweeks(fromN, days) {
  const gws = await getGameweeks();
  const delta = days * 86400_000;
  const batch = db.batch();
  for (const g of gws) {
    if (g.n < fromN || g.deadlineMs <= Date.now()) continue;
    batch.update(sub('gameweeks').doc(g.id), { deadline: ts(g.deadlineMs + delta), end: ts(g.endMs + delta) });
  }
  const prev = gws.find(g => g.n === fromN - 1);
  const moved = gws.find(g => g.n === fromN);
  if (prev && moved && moved.deadlineMs > Date.now()) batch.update(sub('gameweeks').doc(prev.id), { end: ts(moved.deadlineMs + delta) });
  await batch.commit();
  // дедлайн в составах нужен правилам доступа (чужие составы видны после дедлайна)
  for (const g of gws.filter(x => x.n >= fromN && x.deadlineMs > Date.now())) {
    const ls = await sub('lineups').where('gw', '==', g.n).get();
    for (const d of ls.docs) await d.ref.update({ deadline: ts(g.deadlineMs + delta) });
  }
}

// ───────────── Составы ─────────────

const fromDoc = x => ({ formation: x.formation, starters: x.starters, bench: x.bench, captainId: x.captain ?? null, viceId: x.vice ?? null });
const toDoc = l => ({ formation: l.formation, starters: l.starters, bench: l.bench, captain: l.captainId, vice: l.viceId });

/** Ростер команды в виде, нужном правилам составов: { id, position, rank }. */
export function rosterEntries(team, pool) {
  return (team.roster || []).map(id => {
    const p = pool.get(id);
    return { id, position: p?.pos || 'MID', rank: p?.rank ?? 99999 };
  });
}

/**
 * Состав команды на тур: сохранённый; если его нет — перенос прошлого (ФТ-13),
 * подправленный под текущий ростер; если прошлых нет — состав по умолчанию.
 */
export async function effectiveLineup(teamId, gwN, roster, settings) {
  const snap = await sub('lineups').where('teamId', '==', teamId).get();
  const docs = snap.docs.map(d => d.data()).filter(x => x.gw <= gwN).sort((a, b) => b.gw - a.gw);
  const own = docs.find(x => x.gw === gwN);
  if (own) {
    if (own.locked) return { lineup: fromDoc(own), saved: true, locked: true };
    return { lineup: repairLineup(fromDoc(own), roster, settings), saved: true, locked: false };
  }
  const prev = docs.find(x => x.gw < gwN);
  return { lineup: repairLineup(prev ? fromDoc(prev) : null, roster, settings), saved: false, locked: false };
}

export async function saveLineup(team, gw, lineup, roster, settings, force = false) {
  const passed = gw.deadlineMs <= Date.now();
  if (passed && !force) throw new Error('DEADLINE_PASSED');
  const err = validateLineup(lineup, new Map(roster.map(r => [r.id, r.position])), settings);
  if (err) throw new Error(err);
  await sub('lineups').doc(`${gw.n}_${team.id}`).set({
    gw: gw.n, teamId: team.id, ...toDoc(lineup), locked: passed, deadline: ts(gw.deadlineMs), savedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
}

/** Блокировка составов на дедлайне: у кого нет сохранённого — переносится прошлый. */
export async function lockLineups(league, gw) {
  const [teams, pool] = await Promise.all([getTeams(), loadPool()]);
  for (const team of teams) {
    const roster = rosterEntries(team, pool);
    const { lineup } = await effectiveLineup(team.id, gw.n, roster, league.settings);
    const l = lineup || defaultLineup(roster, league.settings);
    if (!l) continue;
    await sub('lineups').doc(`${gw.n}_${team.id}`).set({
      gw: gw.n, teamId: team.id, ...toDoc(l), locked: true, deadline: ts(gw.deadlineMs), savedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
  }
  await sub('gameweeks').doc(gw.id).update({ status: 'live' });
}

/** После изменения ростера чиним составы будущих (незаблокированных) туров. */
export async function repairFutureLineups(league, team, pool) {
  pool = pool || await loadPool();
  const roster = rosterEntries(team, pool);
  const snap = await sub('lineups').where('teamId', '==', team.id).get();
  for (const d of snap.docs) {
    const x = d.data();
    if (x.locked || ms(x.deadline) <= Date.now()) continue;
    const fixed = repairLineup(fromDoc(x), roster, league.settings);
    if (fixed) await d.ref.update(toDoc(fixed));
  }
}

// ───────────── Очки ─────────────

const STAT_KEYS = Object.keys(EMPTY_STAT);
export function effectiveStat(raw, override) {
  const out = { ...EMPTY_STAT };
  for (const k of STAT_KEYS) {
    if (override && override[k] !== undefined && override[k] !== null) out[k] = Number(override[k]);
    else if (raw && raw[k] !== undefined) out[k] = raw[k];
  }
  if (override && 'rating' in override && override.rating === null) out.rating = null;
  return out;
}

export async function fixturesInWindow(fromMs, toMs) {
  const snap = await db.collection('fixtures').where('kickoff', '>=', fromMs).where('kickoff', '<', toMs).get();
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

/** Все ли матчи окна тура завершены и загружены. */
export async function gameweekComplete(gw, now = Date.now()) {
  if (gw.deadlineMs > now) return false;
  const fixtures = await fixturesInWindow(gw.deadlineMs, gw.endMs);
  if (!fixtures.length) return gw.endMs <= now;
  const lastKickoff = Math.max(...fixtures.map(f => f.kickoff));
  if (lastKickoff > now) return false;
  return fixtures.every(f => f.status === 'postponed' || f.status === 'cancelled' || (f.status === 'finished' && f.loadedAt));
}

/**
 * Пересчёт тура. Идемпотентен: очки каждый раз считаются заново из статистики
 * и перезаписываются, повторный запуск даёт тот же результат.
 * final = true — применить автозамены и определить исходы матчей.
 */
export async function recomputeGameweek(league, gw, final) {
  const s = league.settings;
  const [fixtures, pool] = await Promise.all([fixturesInWindow(gw.deadlineMs, gw.endMs), loadPool()]);
  const statDocs = [];
  for (const part of chunk(fixtures.map(f => db.collection('stats').doc(f.id)), 100)) {
    if (part.length) statDocs.push(...(await db.getAll(...part)));
  }
  // 1. очки игроков
  const byPlayer = new Map();
  for (const d of statDocs) {
    if (!d.exists) continue;
    const { players = {}, override = {} } = d.data();
    const ids = new Set([...Object.keys(players), ...Object.keys(override)]);
    for (const pid of ids) {
      const pos = pool.get(pid)?.pos;
      if (!pos) continue;
      const e = byPlayer.get(pid) || { pos, stats: [] };
      e.stats.push(effectiveStat(players[pid], override[pid]));
      byPlayer.set(pid, e);
    }
  }
  const scores = {};
  const points = new Map();
  const minutes = new Map();
  for (const [pid, e] of byPlayer) {
    const r = scoreGameweek(e.stats, e.pos, s.scoring);
    scores[pid] = { p: r.points, m: r.minutes, b: r.breakdown.map(x => ({ l: x.label, c: x.count, p: x.points })) };
    points.set(pid, r.points);
    minutes.set(pid, r.minutes);
  }

  // 2. очки команд
  const lineups = await sub('lineups').where('gw', '==', gw.n).get();
  const positions = new Map([...pool].map(([id, p]) => [id, p.pos]));
  const teamScores = {};
  const batch = db.batch();
  for (const d of lineups.docs) {
    const x = d.data();
    const lineup = fromDoc(x);
    const subs = final ? applyAutoSubs(lineup, positions, minutes, s) : { starters: lineup.starters, subs: [] };
    const res = teamTotal(subs.starters, points, minutes, lineup.captainId, lineup.viceId, s.scoring.captainMultiplier);
    teamScores[x.teamId] = round1(res.total);
    batch.update(d.ref, { final: { starters: subs.starters, subs: subs.subs, captain: res.captainApplied, applied: final }, total: round1(res.total) });
  }
  batch.update(sub('gameweeks').doc(gw.id), { teamScores, scoredAt: FieldValue.serverTimestamp() });
  batch.set(sub('scores').doc(String(gw.n)), { scores });
  await batch.commit();

  // 3. матчи тура
  const med = median(Object.values(teamScores));
  await db.runTransaction(async tx => {
    const snap = await tx.get(stateDoc('schedule'));
    const matchups = snap.exists ? snap.data().matchups || [] : [];
    for (const m of matchups) {
      if (m.gw !== gw.n) continue;
      m.sa = teamScores[m.a] ?? 0;
      m.sb = m.b ? teamScores[m.b] ?? 0 : round1(med);
      m.done = !!final;
    }
    tx.set(stateDoc('schedule'), { matchups }, { merge: true });
  });
  await updateSeasonPoints();
}

/** Очки игроков за сезон (сумма по турам) — для сортировки и рейтинга. */
export async function updateSeasonPoints() {
  const gws = await sub('scores').get();
  const season = {};
  for (const d of gws.docs) {
    for (const [pid, sc] of Object.entries(d.data().scores || {})) season[pid] = round1((season[pid] || 0) + sc.p);
  }
  await stateDoc('points').set({ season, updatedAt: FieldValue.serverTimestamp() });
}

/** Таблица регулярного сезона по сыгранным матчам. */
export function standingsFrom(teamIds, matchups) {
  const results = matchups.filter(m => m.stage === 'regular' && m.done).map(m => ({ a: m.a, b: m.b, scoreA: m.sa, scoreB: m.sb }));
  return computeStandings(teamIds, results);
}

/** Публикация итогов тура: автозамены, исходы, лента, push; затем плей-офф. */
export async function publishGameweek(league, gw) {
  await recomputeGameweek(league, gw, true);
  await sub('gameweeks').doc(gw.id).update({ status: 'scoring', publishedAt: FieldValue.serverTimestamp() });
  const teams = await getTeams();
  const name = id => (id ? teams.find(t => t.id === id)?.name ?? '?' : 'Медиана');
  const matchups = (await getSchedule()).filter(m => m.gw === gw.n);
  const lines = matchups.map(m => `${name(m.a)} ${m.sa} : ${m.sb} ${name(m.b)}`);
  const text = `Итоги ${gw.n}-го тура:\n${lines.join('\n')}`;
  await feed('gameweek', text, { gw: gw.n });
  await pushToLeague({ title: `🏁 Итоги ${gw.n}-го тура`, body: lines.join('\n'), tag: `gw${gw.n}`, url: '#/league' });
  await advancePlayoffs(await requireLeague());
}

/** Создание пар плей-офф после регулярки и после первого раунда. */
export async function advancePlayoffs(league) {
  const gws = await getGameweeks();
  const regular = gws.filter(g => !g.playoff);
  const playoff = gws.filter(g => g.playoff);
  const published = g => g.status === 'scoring' || g.status === 'closed';
  if (!playoff.length) {
    if (regular.length && regular.every(published)) await finishLeague(league);
    return;
  }
  const matchups = await getSchedule();
  const teams = await getTeams();
  const r1 = playoff[0];
  const lastRegular = regular[regular.length - 1];
  if (lastRegular && published(lastRegular) && !matchups.some(m => m.gw === r1.n)) {
    const seeds = standingsFrom(teams.map(t => t.id), matchups).map(r => r.teamId);
    const pairs = playoffRound1(seeds, league.settings.playoffTeams);
    await addMatchups(pairs.map((p, i) => ({ id: `${r1.n}-${i}`, gw: r1.n, a: p.a, b: p.b, stage: p.stage, seedA: p.seedA, seedB: p.seedB, sa: 0, sb: 0, done: false })));
    await L().update({ status: 'playoffs' });
    await feed('playoffs', 'Регулярный сезон завершён. Сетка плей-офф готова!');
    await pushToLeague({ title: '🏆 Плей-офф', body: 'Регулярный сезон завершён, сетка плей-офф готова', url: '#/league/playoffs' });
    return;
  }
  const r2 = playoff[1];
  if (r2 && published(r1) && !matchups.some(m => m.gw === r2.n)) {
    const played = matchups.filter(m => m.gw === r1.n && m.b).map(m => ({ stage: m.stage, a: m.a, b: m.b, seedA: m.seedA, seedB: m.seedB, scoreA: m.sa, scoreB: m.sb }));
    const pairs = playoffRound2(played);
    await addMatchups(pairs.map((p, i) => ({ id: `${r2.n}-${i}`, gw: r2.n, a: p.a, b: p.b, stage: p.stage, seedA: p.seedA, seedB: p.seedB, sa: 0, sb: 0, done: false })));
    return;
  }
  if (playoff.every(published)) await finishLeague(league);
}

async function addMatchups(list) {
  await db.runTransaction(async tx => {
    const snap = await tx.get(stateDoc('schedule'));
    const matchups = snap.exists ? snap.data().matchups || [] : [];
    const ids = new Set(matchups.map(m => m.id));
    tx.set(stateDoc('schedule'), { matchups: [...matchups, ...list.filter(m => !ids.has(m.id))] }, { merge: true });
  });
}

/** Победитель утешительного кубка — по сумме двух туров. */
export function consolationResult(matchups) {
  const legs = matchups.filter(m => m.stage === 'consolation' && m.b);
  if (!legs.length) return null;
  const first = legs[0];
  const total = { [first.a]: 0, [first.b]: 0 };
  for (const m of legs) { total[m.a] = (total[m.a] || 0) + m.sa; total[m.b] = (total[m.b] || 0) + m.sb; }
  const aWins = total[first.a] > total[first.b] || (total[first.a] === total[first.b] && first.seedA < first.seedB);
  return { winner: aWins ? first.a : first.b, total, done: legs.every(m => m.done) };
}

async function finishLeague(league) {
  if (league.status === 'finished') return;
  const matchups = await getSchedule();
  const teams = await getTeams();
  const final = matchups.filter(m => m.stage === 'final' && m.b).pop();
  let text = 'Сезон завершён!';
  let champion = null;
  if (final) {
    champion = playoffWinner({ stage: 'final', a: final.a, b: final.b, seedA: final.seedA, seedB: final.seedB, scoreA: final.sa, scoreB: final.sb }).winner;
    text = `🏆 Чемпион сезона — ${teams.find(t => t.id === champion)?.name}!`;
  }
  await L().update({ status: 'finished', champion });
  await feed('season', text);
  await pushToLeague({ title: 'Сезон завершён', body: text, url: '#/league/playoffs' });
}

export { STAGE_LABEL };
