// Сквозной сезон на эмуляторах Firebase (Auth + Firestore + Functions) с демо-провайдером статистики:
// лига → приглашения → пул игроков → жребий → драфт с автовыбором → календарь → дедлайн →
// статистика → публикация тура → заявки → обмены с голосованием → правка комиссара → плей-офф → чемпион.
// Запуск: ./tests/run-emulator.sh  (поднимает эмуляторы и запускает этот файл)
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { initializeApp as clientApp } from 'firebase/app';
import { getAuth, signInAnonymously, connectAuthEmulator } from 'firebase/auth';
import { getFunctions, httpsCallable, connectFunctionsEmulator } from 'firebase/functions';
import { getFirestore, connectFirestoreEmulator, doc, getDoc, getDocs, collection, query, where, setDoc } from 'firebase/firestore';
import { initializeApp as adminApp } from 'firebase-admin/app';
import { getFirestore as adminDb, Timestamp } from 'firebase-admin/firestore';
import { DEFAULT_SETTINGS } from '../domain/settings.js';
import { rosterViolation } from '../domain/draft.js';
import { validateTrade } from '../domain/transactions.js';
import { validateLineup } from '../domain/lineup.js';
import { computeStandings } from '../domain/schedule.js';

const PROJECT = process.env.GCLOUD_PROJECT || 'demo-fd';
const REGION = 'us-central1';
adminApp({ projectId: PROJECT });
const A = adminDb();
const L = A.doc('leagues/main');
const day = 86400_000;

let n = 0;
async function user() {
  const app = clientApp({ apiKey: 'demo-key', projectId: PROJECT, appId: 'x' }, 'u' + n++);
  const auth = getAuth(app);
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  const fn = getFunctions(app, REGION);
  connectFunctionsEmulator(fn, '127.0.0.1', 5001);
  const db = getFirestore(app);
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
  const { user: u } = await signInAnonymously(auth);
  const api = httpsCallable(fn, 'api', { timeout: 300_000 });
  const call = async (op, args = {}) => (await api({ op, ...args })).data;
  return { uid: u.uid, db, call };
}
const rejects = (p, re) => assert.rejects(p, e => { assert.match(e.message, re); return true; });
const denied = p => assert.rejects(p, e => { assert.equal(e.code, 'permission-denied', e.message); return true; });

const U = [];
let teams = [];
const loadTeams = async () => (teams = (await A.collection('leagues/main/teams').orderBy('createdAt').get()).docs.map(d => ({ id: d.id, ...d.data() })));
const teamOf = u => teams.find(t => t.managers.includes(u.uid));
async function pool() {
  const out = new Map();
  for (const d of (await A.collection('pool').get()).docs) {
    if (d.id === 'clubs') continue;
    for (const [id, p] of Object.entries(d.data().players || {})) out.set(id, { id, ...p });
  }
  return out;
}
const draftState = async () => (await A.doc('leagues/main/state/draft').get()).data();
const schedule = async () => (await A.doc('leagues/main/state/schedule').get()).data().matchups;
const gameweeks = async () => (await A.collection('leagues/main/gameweeks').get()).docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => a.n - b.n);
const rp = p => ({ id: p.id, position: p.pos, clubId: p.c });

before(async () => {
  for (let i = 0; i < 7; i++) U.push(await user());
});

describe('сезон от создания лиги до чемпиона', () => {
  it('создаёт лигу и принимает участников по приглашениям', async () => {
    assert.deepEqual(await U[0].call('status'), { exists: false, member: false, name: null });
    await U[0].call('createLeague', { leagueName: 'Тест', name: 'Комиссар', team: { name: 'Команда 1', emoji: '🦁', color: '#123456' } });
    await rejects(U[1].call('createLeague', { name: 'Иван', team: { name: 'Чужая' } }), /уже создана/);
    await rejects(U[1].call('createInvite'), /не участник/);
    for (let i = 1; i < 6; i++) {
      const { code } = await U[0].call('createInvite');
      assert.equal((await U[i].call('inviteInfo', { code })).kind, 'team');
      await U[i].call('join', { code, name: `Игрок ${i}`, team: { name: `Команда ${i + 1}`, emoji: '⚡' } });
      await rejects(U[6].call('join', { code, name: 'Поздно', team: { name: 'Лишняя' } }), /недействител/);
    }
    await rejects(U[1].call('createInvite'), /Только для комиссара/);
    await loadTeams();
    assert.equal(teams.length, 6);
    // второй телефон для команды 2 — по ссылке на существующую команду
    const { code } = await U[0].call('createInvite', { teamId: teams[1].id });
    assert.equal((await U[6].call('inviteInfo', { code })).kind, 'device');
    await U[6].call('join', { code, name: 'Игрок 1 (планшет)' });
    await loadTeams();
    assert.deepEqual(teams[1].managers.sort(), [U[1].uid, U[6].uid].sort());
  });

  it('правила доступа: чужие не читают лигу, заявки и списки пожеланий скрыты', async () => {
    const stranger = await user();
    await denied(getDoc(doc(stranger.db, 'leagues/main')));
    await denied(getDocs(collection(stranger.db, 'leagues/main/teams')));
    assert.equal((await getDoc(doc(U[1].db, 'leagues/main'))).data().name, 'Тест');
    await denied(getDocs(collection(U[1].db, 'leagues/main/invites')));
    await setDoc(doc(U[1].db, `leagues/main/wishlists/${teams[1].id}`), { ids: ['p1'] });
    await denied(setDoc(doc(U[1].db, `leagues/main/wishlists/${teams[2].id}`), { ids: ['p1'] }));
    await denied(getDoc(doc(U[2].db, `leagues/main/wishlists/${teams[1].id}`)));
    await denied(setDoc(doc(U[1].db, `leagues/main/teams/${teams[1].id}`), { roster: [] }));
    await setDoc(doc(U[1].db, `users/${U[1].uid}`), { tokens: ['t'] });
    await denied(setDoc(doc(U[1].db, `users/${U[2].uid}`), { tokens: ['t'] }));
    await denied(getDocs(collection(U[1].db, 'leagues/main/audit')));
    assert.ok((await getDocs(collection(U[0].db, 'leagues/main/audit'))).size > 0);
  });

  it('загружает пул игроков и расписание из провайдера', async () => {
    const iso = ms => new Date(ms).toISOString().slice(0, 10);
    const res = await U[0].call('syncPool', { maxSquads: 100, from: iso(Date.now() - 20 * day), to: iso(Date.now() + 20 * day) });
    assert.equal(res.squads, 30);
    assert.ok(res.fixtures > 30);
    const p = await pool();
    assert.equal(p.size, 30 * 24);
    // рейтинг для автовыбора: импорт CSV (как до сезона)
    const csv = [...p.keys()].map((id, i) => `${id},${((i * 7919) % p.size) + 1}`).join('\n');
    assert.equal((await U[0].call('importRanks', { csv })).updated, p.size);
  });

  it('проводит драфт змейкой с автовыбором и проверкой правил', async () => {
    await rejects(U[0].call('startDraft'), /жребий/);
    await U[0].call('drawOrder');
    await U[0].call('startDraft');
    const lg = (await L.get()).data();
    assert.equal(lg.status, 'draft');
    assert.equal(lg.settingsLocked, true);
    await rejects(U[0].call('updateSettings', { settings: { clubLimit: 4 } }), /голосование/);

    let d = await draftState();
    const first = teams.find(t => t.id === d.order[0]);
    const firstUser = U.find(u => first.managers[0] === u.uid);
    const other = U.find(u => !first.managers.includes(u.uid) && u !== U[6]);
    const gks = [...(await pool()).values()].filter(p => p.pos === 'GK').sort((a, b) => a.r - b.r);
    await rejects(other.call('pick', { playerId: gks[0].id }), /не ваш ход/);
    await firstUser.call('pick', { playerId: gks[0].id, pickNo: 1 });
    await rejects(firstUser.call('pick', { playerId: gks[1].id }), /не ваш ход/);
    d = await draftState();
    const second = teams.find(t => t.id === d.order[1]);
    const secondUser = U.find(u => second.managers[0] === u.uid);
    await rejects(secondUser.call('pick', { playerId: gks[0].id }), /уже выбран/);

    // комиссар: пауза, отмена пика, продолжение
    await U[0].call('pauseDraft');
    await rejects(secondUser.call('pick', { playerId: gks[1].id }), /паузе/);
    await U[0].call('undoPick');
    d = await draftState();
    assert.equal(d.picks.length, 0);
    assert.equal(d.pickNo, 1);
    await U[0].call('resumeDraft');

    // остальные пики — автовыбором по истечении таймера (телефон просит сервер — draftTick)
    for (let i = 0; i < 130; i++) {
      d = await draftState();
      if (d.status === 'done') break;
      await A.doc('leagues/main/state/draft').update({ deadline: Date.now() - 1000 });
      await U[(i % 5) + 1].call('draftTick');
    }
    d = await draftState();
    assert.equal(d.status, 'done');
    assert.equal(d.picks.length, 108);
    assert.equal(new Set(d.picks.map(x => x.p)).size, 108);
    const P = await pool();
    await loadTeams();
    for (const t of teams) assert.equal(rosterViolation(t.roster.map(id => rp(P.get(id))), DEFAULT_SETTINGS), null, t.name);
    assert.equal((await L.get()).data().status, 'season');
    const gws = await gameweeks();
    assert.equal(gws.length, 17); // 15 туров регулярки + 2 плей-офф
    assert.equal((await schedule()).filter(m => m.stage === 'regular').length, 45);
  });

  it('сохраняет состав, блокирует его на дедлайне и считает очки тура', async () => {
    const P = await pool();
    const me = teamOf(U[0]);
    const gws = await gameweeks();
    // на первый тур состава нет — сервер подставит состав по умолчанию; соберём его сами
    const byPos = pos => me.roster.filter(id => P.get(id).pos === pos);
    const starters = [byPos('GK')[0], ...byPos('DEF').slice(0, 4), ...byPos('MID').slice(0, 4), ...byPos('FWD').slice(0, 2)];
    const bench = me.roster.filter(id => !starters.includes(id));
    const lineup = { formation: '4-4-2', starters, bench, captainId: starters[10], viceId: starters[9] };
    assert.equal(validateLineup(lineup, new Map(me.roster.map(id => [id, P.get(id).pos])), DEFAULT_SETTINGS), null);
    await U[0].call('saveLineup', { gw: 1, lineup });
    await rejects(U[0].call('saveLineup', { gw: 1, lineup: { ...lineup, formation: '2-5-3' } }), /не разрешена/);
    await rejects(U[0].call('saveLineup', { gw: 1, lineup: { ...lineup, captainId: lineup.viceId } }), /разными/);
    // свой состав виден, чужой до дедлайна — нет
    assert.ok((await getDoc(doc(U[0].db, `leagues/main/lineups/1_${me.id}`))).exists());
    await denied(getDoc(doc(U[1].db, `leagues/main/lineups/1_${me.id}`)));

    // тур 1 в прошлом: окно [прошлая суббота 00:00 UTC, через час) — демо-матчи идут по субботам
    const now = new Date();
    const back = ((now.getUTCDay() + 1) % 7) || 7;
    const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - back);
    const end = Date.now() + 3600_000;
    await A.doc('leagues/main/gameweeks/1').update({ deadline: Timestamp.fromMillis(start), end: Timestamp.fromMillis(end) });
    await A.doc('leagues/main/gameweeks/2').update({ deadline: Timestamp.fromMillis(end) });
    await A.doc(`leagues/main/lineups/1_${me.id}`).update({ deadline: Timestamp.fromMillis(start) });
    // разбор заявок — сегодня в 23:59 по времени лиги, т.е. ещё впереди
    const todayWd = new Date(Date.now() + 5 * 3600_000).getUTCDay();
    await L.update({ 'settings.waivers': { type: 'reverse_standings', weekday: todayWd, time: '23:59' } });

    let res = await U[0].call('runJobs');
    assert.ok(res.done.includes('lock:1'), JSON.stringify(res));
    const locked = await A.collection('leagues/main/lineups').where('gw', '==', 1).get();
    assert.equal(locked.size, 6);
    assert.ok(locked.docs.every(x => x.data().locked));
    await rejects(U[0].call('saveLineup', { gw: 1, lineup }), /Дедлайн/);
    // после дедлайна чужой состав виден
    assert.ok((await getDoc(doc(U[1].db, `leagues/main/lineups/1_${me.id}`))).exists());

    const stats = await U[0].call('runStats');
    assert.ok(stats.stats.players > 100, JSON.stringify(stats));
    const s1 = (await A.doc('leagues/main/scores/1').get()).data().scores;
    const sum = o => Object.values(o).reduce((a, x) => a + x.p, 0);
    const afterFirst = sum(s1);
    assert.ok(afterFirst !== 0);
    // идемпотентность: повторный пересчёт даёт тот же результат
    await U[0].call('recalc', { gw: 1 });
    assert.equal(sum((await A.doc('leagues/main/scores/1').get()).data().scores), afterFirst);

    res = await U[0].call('runJobs'); // все матчи окна завершены → публикация
    assert.ok(res.done.includes('publish:1'), JSON.stringify(res));
    const m1 = (await schedule()).filter(m => m.gw === 1);
    assert.ok(m1.every(m => m.done));
    assert.ok(m1.some(m => m.sa > 0 || m.sb > 0));
    const st = computeStandings(teams.map(t => t.id), m1.map(m => ({ a: m.a, b: m.b, scoreA: m.sa, scoreB: m.sb })));
    assert.equal(st.reduce((s, r) => s + r.played, 0), 6);
    assert.ok((await A.doc('leagues/main/state/points').get()).data().season);
  });

  it('принимает заявки до разбора и разбирает их по обратному порядку таблицы', async () => {
    await loadTeams();
    const P = await pool();
    const owned = new Set(teams.flatMap(t => t.roster));
    const freeMid = [...P.values()].filter(p => p.pos === 'MID' && !owned.has(p.id) && p.st !== 'left').sort((a, b) => a.r - b.r)
      .find(p => teams.slice(0, 2).every(t => t.roster.filter(id => P.get(id).c === p.c).length < 3));
    const [t1, t2] = [teamOf(U[0]), teamOf(U[1])];
    const midOf = t => t.roster.find(id => P.get(id).pos === 'MID' && P.get(id).c !== freeMid.c);
    const defOf = t => t.roster.find(id => P.get(id).pos === 'DEF');
    await rejects(U[0].call('addPlayer', { add: freeMid.id, drop: defOf(t1) }), /ПЗ|ЗАЩ/);
    const r1 = await U[0].call('addPlayer', { add: freeMid.id, drop: midOf(t1) });
    assert.equal(r1.mode, 'claims');
    await U[1].call('addPlayer', { add: freeMid.id, drop: midOf(t2) });
    // заявки чужой команды не видны до разбора
    const visible = await getDocs(query(collection(U[1].db, 'leagues/main/claims'), where('teamId', '==', t2.id)));
    assert.equal(visible.size, 1);
    await denied(getDocs(query(collection(U[1].db, 'leagues/main/claims'), where('teamId', '==', t1.id))));

    await U[0].call('processWaiversNow');
    await loadTeams();
    const m = (await schedule()).filter(x => x.done && x.stage === 'regular');
    const st = computeStandings(teams.map(t => t.id), m.map(x => ({ a: x.a, b: x.b, scoreA: x.sa, scoreB: x.sb })));
    const worse = st.findIndex(r => r.teamId === t1.id) > st.findIndex(r => r.teamId === t2.id) ? t1.id : t2.id;
    assert.ok(teams.find(t => t.id === worse).roster.includes(freeMid.id));
    const claims = (await A.collection('leagues/main/claims').get()).docs.map(d => d.data().status).sort();
    assert.deepEqual(claims, ['failed', 'won']);
    // после разбора — свободные агенты сразу
    const P2 = await pool();
    const owned2 = new Set(teams.flatMap(t => t.roster));
    const me = teamOf(U[2]);
    const fwd = [...P2.values()].find(p => p.pos === 'FWD' && !owned2.has(p.id) && p.st !== 'left' && me.roster.filter(id => P2.get(id).c === p.c).length < 3);
    const r = await U[2].call('addPlayer', { add: fwd.id, drop: me.roster.find(id => P2.get(id).pos === 'FWD') });
    assert.equal(r.mode, 'free');
    await loadTeams();
    assert.ok(teamOf(U[2]).roster.includes(fwd.id));
  });

  it('исполняет обмен после голосования и отклоняет при большинстве против', async () => {
    await loadTeams();
    const P = await pool();
    const [ua, ub] = [U[2], U[3]];
    const [a, b] = [teamOf(ua), teamOf(ub)];
    // любой допустимый обмен «1 на 1» (та же позиция, лимит клуба соблюдён)
    const findTrade = (x, y) => {
      for (const g of x.roster) for (const h of y.roster) {
        if (!validateTrade(x.roster.map(id => rp(P.get(id))), y.roster.map(id => rp(P.get(id))), [g], [h], DEFAULT_SETTINGS)) return [[g], [h]];
      }
      return [null, null];
    };
    const [give, get] = findTrade(a, b);
    assert.ok(give, 'нашёлся допустимый обмен');
    await ua.call('proposeTrade', { to: b.id, give, get, message: 'давай' });
    let trades = (await A.collection('leagues/main/trades').get()).docs;
    const tradeId = trades[0].id;
    await ub.call('respondTrade', { id: tradeId, accept: true });
    await rejects(ua.call('voteTrade', { id: tradeId, approve: true }), /не голосуют/);
    await U[0].call('voteTrade', { id: tradeId, approve: false });
    await U[1].call('voteTrade', { id: tradeId, approve: true });
    await A.doc(`leagues/main/trades/${tradeId}`).update({ voteEnds: Date.now() - 1000 });
    const res = await U[0].call('runJobs');
    assert.ok(res.done.includes('trades'), JSON.stringify(res));
    assert.equal((await A.doc(`leagues/main/trades/${tradeId}`).get()).data().status, 'executed');
    await loadTeams();
    assert.ok(teamOf(ub).roster.includes(give[0]));

    // второй обмен: 3 из 4 незаинтересованных против → отменён
    const a2 = teamOf(ua), b2 = teamOf(ub);
    const [g2, h2] = findTrade(a2, b2);
    assert.ok(g2);
    await ua.call('proposeTrade', { to: b2.id, give: g2, get: h2 });
    trades = (await A.collection('leagues/main/trades').where('status', '==', 'proposed').get()).docs;
    const t2 = trades[0].id;
    await ub.call('respondTrade', { id: t2, accept: true });
    for (const u of [U[0], U[1], U[4]]) await u.call('voteTrade', { id: t2, approve: false });
    await A.doc(`leagues/main/trades/${t2}`).update({ voteEnds: Date.now() - 1000 });
    await U[0].call('runJobs');
    assert.equal((await A.doc(`leagues/main/trades/${t2}`).get()).data().status, 'vetoed');
  });

  it('правка комиссара перекрывает данные API и не затирается синхронизацией', async () => {
    const statDocs = (await A.collection('stats').get()).docs;
    const s = statDocs.find(d => Object.values(d.data().players).some(p => p.minutes > 0 && p.goals === 0));
    const [pid] = Object.entries(s.data().players).find(([, p]) => p.minutes > 0 && p.goals === 0);
    const before = (await A.doc('leagues/main/scores/1').get()).data().scores[pid].p;
    await rejects(U[0].call('editStat', { fixtureId: s.id, playerId: pid, patch: { goals: 3 } }), /причину/);
    await rejects(U[1].call('editStat', { fixtureId: s.id, playerId: pid, patch: { goals: 3 }, reason: 'хочу' }), /комиссара/);
    await U[0].call('editStat', { fixtureId: s.id, playerId: pid, patch: { goals: 3 }, reason: 'гол засчитан' });
    const after = (await A.doc('leagues/main/scores/1').get()).data().scores[pid].p;
    assert.ok(after > before, `${before} → ${after}`);
    // повторная загрузка статистики (суточное обновление) не трогает правку
    await A.doc(`fixtures/${s.id}`).update({ refreshedAt: null, kickoff: Date.now() - 2 * day });
    await U[0].call('runStats');
    assert.equal((await A.doc(`stats/${s.id}`).get()).data().override[pid].goals, 3);
    // очистка правки возвращает данные API
    await U[0].call('editStat', { fixtureId: s.id, playerId: pid, patch: { goals: '' }, reason: 'отмена' });
    assert.equal((await A.doc(`stats/${s.id}`).get()).data().override?.[pid], undefined);
  });

  it('строит плей-офф после регулярки и завершает сезон', async () => {
    for (let i = 0; i < 20; i++) {
      const gws = await gameweeks();
      const next = gws.find(g => g.status === 'open' || g.status === 'live');
      if (!next) break;
      await A.doc(`leagues/main/gameweeks/${next.n}`).update({ deadline: Timestamp.fromMillis(Date.now() - 3600_000), end: Timestamp.fromMillis(Date.now() - 1000) });
      await U[0].call('runJobs'); // блокировка составов
      const res = await U[0].call('runJobs'); // публикация (матчей в окне нет)
      assert.ok(res.done.includes(`publish:${next.n}`) || (await gameweeks())[next.n - 1].status !== 'live', JSON.stringify(res));
      const lg = (await L.get()).data();
      if (next.n === 15) {
        assert.equal(lg.status, 'playoffs');
        const po = (await schedule()).filter(m => m.stage !== 'regular');
        assert.deepEqual(po.map(m => m.stage).sort(), ['consolation', 'semifinal', 'semifinal']);
        const reg = (await schedule()).filter(m => m.stage === 'regular');
        const st = computeStandings(teams.map(t => t.id), reg.map(m => ({ a: m.a, b: m.b, scoreA: m.sa, scoreB: m.sb })));
        const sf1 = po.find(m => m.seedA === 1);
        assert.deepEqual([sf1.a, sf1.b], [st[0].teamId, st[3].teamId]);
      }
      if (next.n === 16) {
        const r2 = (await schedule()).filter(m => m.gw === 17);
        assert.deepEqual(r2.map(m => m.stage).sort(), ['consolation', 'final', 'third_place']);
      }
    }
    const lg = (await L.get()).data();
    assert.equal(lg.status, 'finished');
    assert.ok(lg.champion);
    const feed = (await A.collection('leagues/main/feed').where('kind', '==', 'season').get()).docs;
    assert.match(feed[0].data().text, /Чемпион/);
  });

  it('переносит команду на другое устройство (iPhone: Safari → главный экран), комиссар — с правами', async () => {
    const meTeam = teamOf(U[0]);
    const { code, commissioner } = await U[0].call('transferInvite');
    assert.equal(commissioner, true);
    const phone = await user();
    const info = await phone.call('inviteInfo', { code: ` ${code.toLowerCase()} ` });
    assert.equal(info.kind, 'transfer');
    assert.equal(info.name, 'Комиссар');
    await phone.call('join', { code: `https://x/#/join/${code}` });
    assert.equal((await L.get()).data().commissioner, phone.uid);
    assert.equal((await A.doc(`leagues/main/members/${phone.uid}`).get()).data().name, 'Комиссар');
    assert.equal((await A.doc(`leagues/main/members/${U[0].uid}`).get()).data().role, 'manager');
    assert.ok((await A.doc(`leagues/main/teams/${meTeam.id}`).get()).data().managers.includes(phone.uid));
    await rejects(U[0].call('createInvite'), /Только для комиссара/);
    await phone.call('createInvite', { teamId: meTeam.id });
    await rejects(phone.call('join', { code }), /недействителен/);
    // обычный менеджер переносит только команду
    const { code: c2, commissioner: k2 } = await U[2].call('transferInvite');
    assert.equal(k2, false);
    const tablet = await user();
    await tablet.call('join', { code: c2 });
    assert.equal((await L.get()).data().commissioner, phone.uid);
    assert.ok((await A.doc(`leagues/main/teams/${teamOf(U[2]).id}`).get()).data().managers.includes(tablet.uid));
    // просроченный код
    const { code: c3 } = await U[3].call('transferInvite');
    await A.doc(`leagues/main/invites/${c3}`).update({ expiresAt: Date.now() - 1 });
    await rejects((await user()).call('inviteInfo', { code: c3 }), /просрочен/);
  });
});
