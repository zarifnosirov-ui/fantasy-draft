// Загрузка данных из API-Football (или демо-провайдера): клубы, игроки, расписание,
// статистика матчей, травмы. Бережёт дневной лимит бесплатного тарифа (100 запросов).
import { db, stateDoc, due, markRun, chunk, FieldValue } from './db.js';
import { COMPETITIONS } from '../domain/settings.js';
import { loadClubs, loadPool, putPlayers, patchPlayers } from './pool.js';
import { getProvider, MAX_IDS_PER_REQUEST, ApiLimitError, requestsToday } from './providers/index.js';
import { getGameweeks, recomputeGameweek } from './season.js';

const COMP_BY_API = new Map(COMPETITIONS.map(c => [c.apiId, c.code]));
const day = d => d.toISOString().slice(0, 10);
const P = id => `p${id}`;
const C = id => `c${id}`;
const F = id => `f${id}`;

/**
 * Пул игроков: клубы пяти чемпионатов и их составы. Составы обновляются по частям
 * (maxSquads за запуск), чтобы растянуть ~100 запросов на несколько дней; потом раз в неделю.
 */
export async function syncPlayerPool(cfg, season, maxSquads = 45) {
  const provider = getProvider(cfg);
  let clubs = await loadClubs();
  if (!Object.keys(clubs).length || (await due('clubs', 24 * 7))) {
    const update = {};
    for (const comp of COMPETITIONS) {
      for (const c of await provider.getClubs(comp.apiId, season)) {
        update[C(c.externalId)] = { n: c.name, s: c.shortName || c.name.slice(0, 3).toUpperCase(), comp: comp.code, logo: c.logo || null, synced: clubs[C(c.externalId)]?.synced || 0 };
      }
    }
    if (Object.keys(update).length) await db.doc('pool/clubs').set({ clubs: update }, { merge: true });
    await markRun('clubs');
    clubs = await loadClubs();
  }
  const weekAgo = Date.now() - 6 * 86400_000;
  const stale = Object.entries(clubs).filter(([, c]) => !c.synced || c.synced < weekAgo).sort((a, b) => (a[1].synced || 0) - (b[1].synced || 0)).slice(0, maxSquads);
  if (!stale.length) return { squads: 0 };
  const pool = await loadPool();
  let squads = 0;
  for (const [clubId, club] of stale) {
    const players = await provider.getSquad(Number(clubId.slice(1)));
    squads++;
    if (players.length) {
      const ids = new Set(players.map(p => P(p.externalId)));
      // переходы между клубами: игрок мог раньше числиться в другом чемпионате
      const moved = {};
      for (const p of players) {
        const old = pool.get(P(p.externalId));
        if (old && old.comp !== club.comp) (moved[old.comp] ??= {})[old.id] = { st: 'left' };
      }
      if (Object.keys(moved).length) await patchPlayers(moved);
      await putPlayers(club.comp, players.map(p => {
        const old = pool.get(P(p.externalId));
        return { id: P(p.externalId), name: p.name, pos: p.position, club: clubId, status: old && old.status !== 'left' ? old.status : 'active', note: old?.note, rank: old?.rank };
      }));
      // кто пропал из заявки клуба — «ушёл»
      const gone = {};
      for (const p of pool.values()) if (p.club === clubId && !ids.has(p.id) && p.status !== 'left') (gone[p.comp] ??= {})[p.id] = { st: 'left' };
      if (Object.keys(gone).length) await patchPlayers(gone);
    }
    await db.doc('pool/clubs').update({ [`clubs.${clubId}.synced`]: Date.now() });
  }
  return { squads };
}

/** Расписание: 5 запросов в день, по одному на чемпионат. */
export async function syncFixtures(cfg, season, { force = false, from, to } = {}) {
  if (!force && !(await due('fixtures', 20))) return { fixtures: 0 };
  const provider = getProvider(cfg);
  const clubs = await loadClubs();
  from = from || day(new Date(Date.now() - 3 * 86400_000));
  to = to || day(new Date(Date.now() + 10 * 86400_000));
  let n = 0;
  for (const comp of COMPETITIONS) {
    const fixtures = await provider.getFixtures(comp.apiId, season, from, to);
    for (const part of chunk(fixtures, 400)) {
      const batch = db.batch();
      for (const f of part) {
        if (!clubs[C(f.homeClubId)] || !clubs[C(f.awayClubId)]) continue;
        batch.set(db.collection('fixtures').doc(F(f.externalId)), {
          comp: COMP_BY_API.get(f.competitionApiId) || comp.code, home: C(f.homeClubId), away: C(f.awayClubId),
          kickoff: Date.parse(f.kickoff), status: f.status, hg: f.homeGoals, ag: f.awayGoals,
        }, { merge: true });
        n++;
      }
      await batch.commit();
    }
  }
  await markRun('fixtures');
  return { fixtures: n };
}

/**
 * Статистика игроков: через 2 часа после начала матча и повторно через сутки
 * (подтянуть правки провайдера). До 20 матчей за один запрос.
 * Правки комиссара хранятся отдельно (поле override) и не затираются.
 */
export async function syncStats(cfg) {
  const now = Date.now();
  const snap = await db.collection('fixtures').where('kickoff', '>=', now - 10 * 86400_000).get();
  const all = snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(f => {
    if (f.status === 'postponed' || f.status === 'cancelled') return false;
    if (!f.loadedAt) return f.kickoff <= now - 2 * 3600_000;
    return !f.refreshedAt && f.kickoff <= now - 24 * 3600_000;
  });
  if (!all.length) return { fixtures: 0, players: 0, touched: [] };
  const provider = getProvider(cfg);
  const [pool, clubs] = await Promise.all([loadPool(), loadClubs()]);
  const touched = [];
  let saved = 0;
  for (const part of chunk(all, MAX_IDS_PER_REQUEST)) {
    const details = await provider.getFixtureDetails(part.map(f => Number(f.id.slice(1))));
    for (const d of details) {
      const fx = part.find(f => f.id === F(d.externalId));
      if (!fx) continue;
      const patch = { status: d.status, hg: d.homeGoals, ag: d.awayGoals, kickoff: Date.parse(d.kickoff) };
      if (d.status === 'finished' && d.players.length) {
        // новички (дозаявленные по ходу сезона) попадают в пул
        const fresh = {};
        for (const p of d.players) {
          const id = P(p.playerExternalId);
          const club = clubs[C(p.clubExternalId)];
          if (!pool.has(id) && club) (fresh[club.comp] ??= []).push({ id, name: p.name, pos: p.position || 'MID', club: C(p.clubExternalId) });
        }
        for (const [comp, list] of Object.entries(fresh)) {
          await putPlayers(comp, list);
          for (const p of list) pool.set(p.id, { ...p, comp, status: 'active', rank: 99999 });
        }
        const players = {};
        for (const p of d.players) {
          if (!pool.has(P(p.playerExternalId))) continue;
          players[P(p.playerExternalId)] = {
            minutes: p.minutes, goals: p.goals, assists: p.assists, conceded: p.conceded, saves: p.saves,
            penaltySaved: p.penaltySaved, penaltyMissed: p.penaltyMissed, yellow: p.yellow, red: p.red, ownGoals: p.ownGoals, rating: p.rating,
          };
        }
        await db.collection('stats').doc(fx.id).set({ players, kickoff: patch.kickoff, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
        saved += Object.keys(players).length;
        patch[fx.loadedAt ? 'refreshedAt' : 'loadedAt'] = Date.now();
      } else if (d.status === 'finished' && fx.loadedAt) {
        patch.refreshedAt = Date.now();
      }
      await db.collection('fixtures').doc(fx.id).update(patch);
      touched.push({ ...fx, kickoff: patch.kickoff });
    }
  }
  return { fixtures: touched.length, players: saved, touched };
}

/** Травмы и дисквалификации на сегодня: 5 запросов в день. */
export async function syncInjuries(cfg, season) {
  if (!(await due('injuries', 20))) return { injuries: 0 };
  const provider = getProvider(cfg);
  const list = [];
  for (const comp of COMPETITIONS) {
    for (const x of await provider.getInjuries(comp.apiId, season, day(new Date()))) list.push(x);
  }
  const pool = await loadPool();
  const marks = new Map(list.map(x => [P(x.playerExternalId), x]));
  const patch = {};
  for (const p of pool.values()) {
    if (p.status === 'left') continue;
    const m = marks.get(p.id);
    if (m) (patch[p.comp] ??= {})[p.id] = { st: m.kind, note: m.note || null };
    else if (p.status === 'injured' || p.status === 'suspended') (patch[p.comp] ??= {})[p.id] = { st: 'active', note: null };
  }
  if (Object.keys(patch).length) await patchPlayers(patch);
  await markRun('injuries');
  return { injuries: list.length };
}

/**
 * Рейтинг для автовыбора и сортировки: очки за сезон в этой лиге.
 * При равенстве (до сезона у всех 0) сохраняется прежний порядок — например, импортированный.
 */
export async function updateRanks(force = false) {
  if (!force && !(await due('ranks', 20))) return;
  const [pool, pts] = await Promise.all([loadPool(), stateDoc('points').get()]);
  const season = pts.exists ? pts.data().season || {} : {};
  if (!Object.keys(season).length) return;
  const sorted = [...pool.values()].sort((a, b) => (season[b.id] || 0) - (season[a.id] || 0) || a.rank - b.rank);
  const patch = {};
  sorted.forEach((p, i) => { if (p.rank !== i + 1) (patch[p.comp] ??= {})[p.id] = { r: i + 1 }; });
  if (Object.keys(patch).length) await patchPlayers(patch);
  await markRun('ranks');
}

/** Импорт рейтинга для драфта: строки «external_id,место» или «p123,место». */
export async function importRanks(csv) {
  const pool = await loadPool();
  const patch = {};
  let n = 0;
  for (const line of String(csv).split(/\r?\n/)) {
    const [rawId, rawRank] = line.split(/[,;\t]/).map(s => s && s.trim());
    if (!rawId || !rawRank || !/^\d+$/.test(rawRank)) continue;
    const id = rawId.startsWith('p') ? rawId : P(rawId);
    const p = pool.get(id);
    if (!p) continue;
    (patch[p.comp] ??= {})[id] = { r: Number(rawRank) };
    n++;
  }
  if (n) await patchPlayers(patch);
  return n;
}

/** Пересчёт туров, в окна которых попали обновлённые матчи. */
export async function recomputeTouched(league, touched) {
  if (!touched.length) return;
  for (const gw of await getGameweeks()) {
    if (gw.status === 'open' || gw.status === 'closed') continue;
    if (touched.some(f => f.kickoff >= gw.deadlineMs && f.kickoff < gw.endMs)) await recomputeGameweek(league, gw, gw.status === 'scoring');
  }
}

/** Основная задача синхронизации (каждые 30 минут, ФТ-15). */
export async function statsJob(cfg, league) {
  const season = league?.season ?? 2026;
  const report = {};
  try {
    report.pool = await syncPlayerPool(cfg, season, 45);
    report.fixtures = await syncFixtures(cfg, season);
    const stats = await syncStats(cfg);
    report.stats = { fixtures: stats.fixtures, players: stats.players };
    report.injuries = await syncInjuries(cfg, season);
    if (league && stats.touched.length) await recomputeTouched(league, stats.touched);
    if (league) await updateRanks();
  } catch (e) {
    if (e instanceof ApiLimitError) report.limit = e.message;
    else throw e;
  }
  report.requestsToday = await requestsToday();
  return report;
}
