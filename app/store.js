// Живые данные лиги: подписки на документы Firestore. Экраны читают S и
// перерисовываются, когда что-то изменилось (onChange).
import { watch, ref, col, q, getOne, F } from './fb.js';
import * as fb from './fb.js';
import { parseSettings, COMPETITIONS } from '../domain/settings.js';
import { DEFAULT_TZ } from '../domain/time.js';

export const S = {
  ready: false, uid: null, member: null, league: null, settings: null, tz: DEFAULT_TZ,
  teams: [], teamsById: new Map(), myTeam: null, isCommissioner: false, isGuest: false,
  draft: null, schedule: [], seasonPoints: {}, gameweeks: [], pool: new Map(), clubs: {},
  wishlist: [], trades: [], proposals: [], claimsMine: [], claimsDone: [], feed: [], myLineups: new Map(), members: [],
};

const listeners = new Set();
export const onChange = fn => (listeners.add(fn), () => listeners.delete(fn));
let queued = false;
export function emit() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; listeners.forEach(fn => fn()); });
}

const unsubs = [];
const poolDocs = {};
function rebuildPool() {
  const m = new Map();
  for (const [comp, players] of Object.entries(poolDocs)) {
    for (const [id, p] of Object.entries(players)) {
      m.set(id, { id, name: p.n, pos: p.pos, club: p.c, status: p.st || 'active', note: p.note || null, rank: p.r ?? 99999, comp });
    }
  }
  S.pool = m;
}
const ms = v => (v == null ? null : typeof v === 'number' ? v : v.toMillis ? v.toMillis() : Date.parse(v));

/** Подключение к лиге: вызывается после того, как стало ясно, что человек — участник. */
export async function connect() {
  S.uid = fb.uid;
  S.member = await getOne(`leagues/main/members/${S.uid}`);
  // экран рисуем, когда пришли первые снимки основных данных (лига, команды, драфт, туры)
  const need = new Set(['league', 'teams', 'draft', 'gameweeks']);
  const W = (target, fn, key) => unsubs.push(watch(target, snap => {
    fn(snap);
    if (key && need.delete(key) && !need.size) S.ready = true;
    emit();
  }));
  W(ref('leagues/main'), s => {
    const d = s.data();
    if (!d) return;
    S.league = d;
    S.settings = parseSettings(d.settings);
    S.tz = d.tz || DEFAULT_TZ;
    S.isCommissioner = d.commissioner === S.uid;
  }, 'league');
  W(ref(`leagues/main/members/${S.uid}`), s => {
    S.member = s.data() || null;
    S.isGuest = S.member?.role === 'guest';
    S.myTeam = S.teamsById.get(S.member?.teamId) || null;
    if (!S.member) location.reload(); // исключили из лиги
  });
  W(col('leagues/main/members'), s => { S.members = s.docs.map(d => ({ uid: d.id, ...d.data() })); });
  W(col('leagues/main/teams'), s => {
    S.teams = s.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (ms(a.createdAt) ?? 0) - (ms(b.createdAt) ?? 0));
    S.teamsById = new Map(S.teams.map(t => [t.id, t]));
    S.myTeam = S.teamsById.get(S.member?.teamId) || null;
  }, 'teams');
  W(ref('leagues/main/state/draft'), s => { S.draft = s.data() || { status: 'lobby', order: [], picks: [], pickNo: 0, total: 0 }; }, 'draft');
  W(ref('leagues/main/state/schedule'), s => { S.schedule = s.data()?.matchups || []; });
  W(ref('leagues/main/state/points'), s => { S.seasonPoints = s.data()?.season || {}; });
  W(col('leagues/main/gameweeks'), s => {
    S.gameweeks = s.docs.map(d => {
      const x = d.data();
      return { ...x, deadlineMs: ms(x.deadline), endMs: ms(x.end), publishedMs: ms(x.publishedAt) };
    }).sort((a, b) => a.n - b.n);
  }, 'gameweeks');
  W(ref('pool/clubs'), s => { S.clubs = s.data()?.clubs || {}; });
  for (const c of COMPETITIONS) W(ref(`pool/${c.code}`), s => { poolDocs[c.code] = s.data()?.players || {}; rebuildPool(); });
  W(col('leagues/main/trades'), s => { S.trades = s.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (ms(b.createdAt) ?? 0) - (ms(a.createdAt) ?? 0)); });
  W(col('leagues/main/proposals'), s => { S.proposals = s.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (ms(b.createdAt) ?? 0) - (ms(a.createdAt) ?? 0)); });
  W(F.query(col('leagues/main/feed'), F.orderBy('at', 'desc'), F.limit(40)), s => { S.feed = s.docs.map(d => ({ id: d.id, ...d.data() })); });
  W(q('leagues/main/claims', ['status', 'in', ['won', 'failed']]), s => {
    S.claimsDone = s.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (ms(b.processedAt) ?? 0) - (ms(a.processedAt) ?? 0));
  });
  if (S.member?.teamId && S.member.role !== 'guest') {
    const tid = S.member.teamId;
    W(ref(`leagues/main/wishlists/${tid}`), s => { S.wishlist = s.data()?.ids || []; });
    W(q('leagues/main/claims', ['teamId', '==', tid]), s => {
      S.claimsMine = s.docs.map(d => ({ id: d.id, ...d.data() })).filter(c => c.status === 'pending').sort((a, b) => a.priority - b.priority);
    });
    W(q('leagues/main/lineups', ['teamId', '==', tid]), s => { S.myLineups = new Map(s.docs.map(d => [d.data().gw, d.data()])); });
  }
}

// ---------- производные данные ----------
export const team = id => S.teamsById.get(id);
export const player = id => S.pool.get(id);
export const club = id => S.clubs[id] || { n: '?', s: '?' };
export const ownerOf = pid => S.teams.find(t => (t.roster || []).includes(pid)) || null;
export const pts = pid => S.seasonPoints[pid] ?? 0;
export const memberName = uid => S.members.find(m => m.uid === uid)?.name || '';

export function currentAndNext(now = Date.now()) {
  const past = S.gameweeks.filter(g => g.deadlineMs <= now);
  return { current: past[past.length - 1] || null, next: S.gameweeks.find(g => g.deadlineMs > now) || null };
}
/** Тур, который сейчас интереснее всего: идущий (live) или ближайший. */
export function focusGameweek() {
  const { current, next } = currentAndNext();
  if (current && (current.status === 'live' || current.status === 'scoring')) return current;
  return next || current || S.gameweeks[S.gameweeks.length - 1] || null;
}

const scoreCache = new Map();
/** Очки игроков за тур (подписка, обновляется во время тура). */
export function gwScores(n) {
  if (!scoreCache.has(n)) {
    scoreCache.set(n, {});
    unsubs.push(watch(ref(`leagues/main/scores/${n}`), s => { scoreCache.set(n, s.data()?.scores || {}); emit(); }));
  }
  return scoreCache.get(n);
}

const fixtureCache = new Map();
/** Матчи в окне тура: [{ id, home, away, kickoff, status, hg, ag }]. */
export function gwFixtures(gw) {
  if (!gw) return [];
  const key = `${gw.deadlineMs}-${gw.endMs}`;
  if (!fixtureCache.has(key)) {
    fixtureCache.set(key, []);
    const query = F.query(col('fixtures'), F.where('kickoff', '>=', gw.deadlineMs), F.where('kickoff', '<', gw.endMs));
    unsubs.push(watch(query, s => { fixtureCache.set(key, s.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => a.kickoff - b.kickoff)); emit(); }));
  }
  return fixtureCache.get(key);
}
/** Соперник клуба в туре: «Б Арс (д)» / «—». */
export function opponentOf(clubId, gw) {
  const list = gwFixtures(gw).filter(f => f.home === clubId || f.away === clubId);
  if (!list.length) return null;
  return list.map(f => (f.home === clubId ? `${club(f.away).s} (д)` : `${club(f.home).s} (г)`)).join(', ');
}

const lineupCache = new Map();
/** Состав команды на тур (свой — всегда; чужой — после дедлайна). */
export async function teamLineup(teamId, n) {
  if (teamId === S.myTeam?.id && S.myLineups.has(n)) return S.myLineups.get(n);
  const key = `${n}_${teamId}`;
  if (lineupCache.has(key)) return lineupCache.get(key);
  let doc = null;
  try { doc = await getOne(`leagues/main/lineups/${key}`); } catch { doc = null; }
  lineupCache.set(key, doc);
  setTimeout(() => lineupCache.delete(key), 60_000);
  return doc;
}

