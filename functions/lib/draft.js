// Драфт «змейкой». Всё состояние — в одном документе leagues/main/state/draft,
// поэтому телефоны видят каждый пик мгновенно через одну подписку.
//   { status: lobby|live|paused|done, mode, order: [teamId], orderDrawnAt, pickNo, total,
//     deadline (ms), pausedRemaining (сек), startedAt, picks: [{ n, t: teamId, p: playerId, auto, at }] }
// Список пожеланий: leagues/main/wishlists/{teamId} { ids: [playerId] } — пишет сам менеджер.
import { db, L, sub, stateDoc, fail, feed, audit, getTeams, requireLeague, FieldValue } from './db.js';
import { loadPool, rp } from './pool.js';
import { pushToTeam, pushToLeague } from './notify.js';
import { squadSize } from '../domain/settings.js';
import { addBlockReason, chooseAutopick, shuffle, snakeTeamIndex } from '../domain/draft.js';
import { pickDeadline } from '../domain/time.js';
import { generateSeason } from './season.js';

const DRAFT = () => stateDoc('draft');

export async function getDraft(tx) {
  const s = tx ? await tx.get(DRAFT()) : await DRAFT().get();
  return s.exists ? s.data() : { status: 'lobby', order: [], picks: [], pickNo: 0, total: 0 };
}

export function nextPickDeadline(league, from = Date.now()) {
  const d = league.settings.draft;
  const seconds = d.mode === 'live' ? d.liveSeconds : d.slowSeconds;
  return pickDeadline(new Date(from), seconds, d.mode === 'slow' ? d.nightPause : null, league.tz).getTime();
}

export const teamOnClock = draft => draft.order[snakeTeamIndex(draft.pickNo, draft.order.length)];

/** Жребий порядка драфта (ФТ-4). */
export async function drawOrder(uid) {
  const draft = await getDraft();
  if (draft.status !== 'lobby') fail('Жребий можно провести только до старта драфта');
  const teams = await getTeams();
  if (teams.length < 2) fail('Сначала пригласите участников');
  const order = shuffle(teams.map(t => t.id), () => {
    const b = new Uint32Array(1); crypto.getRandomValues(b); return b[0] / 2 ** 32;
  });
  await DRAFT().set({ status: 'lobby', order, orderDrawnAt: FieldValue.serverTimestamp(), picks: [], pickNo: 0, total: 0 }, { merge: true });
  await feed('draft', 'Жребий драфта:\n' + order.map((id, i) => `${i + 1}. ${teams.find(t => t.id === id)?.name}`).join('\n'));
  await audit(uid, 'draft.draw_order', { order });
}

export async function scheduleDraft(uid, atIso) {
  const league = await requireLeague();
  if (atIso && Number.isNaN(Date.parse(atIso))) fail('Неверная дата');
  await L().update({ 'settings.draft.scheduledAt': atIso || null });
  await audit(uid, 'draft.schedule', { at: atIso || null });
  return league;
}

export async function startDraft(uid) {
  const league = await requireLeague();
  const teams = await getTeams();
  if (teams.length < 4) fail('Для драфта нужно минимум 4 команды');
  const pool = await loadPool();
  if (pool.size < squadSize(league.settings) * teams.length) fail('Пул игроков ещё не загружен (Админка → «Загрузить игроков»)');
  await db.runTransaction(async tx => {
    const draft = await getDraft(tx);
    if (draft.status !== 'lobby') fail('Драфт уже запущен');
    const ok = draft.order?.length === teams.length && teams.every(t => draft.order.includes(t.id));
    if (!ok) fail('Сначала проведите жребий порядка (состав команд изменился)');
    const now = Date.now();
    tx.set(DRAFT(), {
      status: 'live', mode: league.settings.draft.mode, startedAt: now, pickNo: 1,
      total: squadSize(league.settings) * teams.length, deadline: nextPickDeadline(league, now), picks: [], pausedRemaining: null,
    }, { merge: true });
    tx.update(L(), { status: 'draft', settingsLocked: true });
  });
  await audit(uid, 'draft.start');
  await feed('draft', 'Драфт начался!');
  const draft = await getDraft();
  await pushToLeague({ title: '🟢 Драфт начался!', body: 'Заходите в драфт-комнату', tag: 'draft', url: '#/draft' }, { except: [teamOnClock(draft)] });
  await pushToTeam(teamOnClock(draft), { title: '⏰ Ваш ход в драфте!', body: 'Пик 1 — выберите игрока', tag: 'draft', url: '#/draft' });
}

export async function pauseDraft(uid) {
  await db.runTransaction(async tx => {
    const d = await getDraft(tx);
    if (d.status !== 'live') fail('Драфт не идёт');
    const remaining = d.deadline ? Math.max(0, Math.round((d.deadline - Date.now()) / 1000)) : null;
    tx.update(DRAFT(), { status: 'paused', pausedRemaining: remaining, deadline: null });
  });
  await audit(uid, 'draft.pause');
}

export async function resumeDraft(uid) {
  const league = await requireLeague();
  await db.runTransaction(async tx => {
    const d = await getDraft(tx);
    if (d.status !== 'paused') fail('Драфт не на паузе');
    const deadline = d.pausedRemaining && d.pausedRemaining > 10 ? Date.now() + d.pausedRemaining * 1000 : nextPickDeadline(league);
    tx.update(DRAFT(), { status: 'live', deadline, pausedRemaining: null });
  });
  await audit(uid, 'draft.resume');
}

/** Отмена последнего пика: игрок возвращается в пул, драфт встаёт на паузу. */
export async function undoLastPick(uid) {
  const league = await requireLeague();
  if (league.status !== 'draft') fail('Сезон уже начался — используйте перевод игроков в админке');
  let undone = null;
  await db.runTransaction(async tx => {
    const d = await getDraft(tx);
    if (!d.picks?.length) fail('Пиков ещё нет');
    const last = d.picks[d.picks.length - 1];
    const teamRef = sub('teams').doc(last.t);
    const team = (await tx.get(teamRef)).data();
    tx.update(teamRef, { roster: (team.roster || []).filter(id => id !== last.p) });
    tx.update(DRAFT(), { picks: d.picks.slice(0, -1), pickNo: last.n, status: 'paused', deadline: null, pausedRemaining: null });
    undone = last;
  });
  await audit(uid, 'draft.undo', { pick: undone });
  await feed('draft', `Комиссар отменил пик №${undone.n}`);
}

/**
 * Пик менеджера или автопик. Проверка очереди, позиции, лимита клуба и занятости игрока
 * идёт внутри транзакции: два одновременных выбора одного игрока невозможны.
 */
export async function makePick({ uid, teamId, playerId, auto = false, expectPickNo = null }) {
  const league = await requireLeague();
  const pool = await loadPool();
  const player = pool.get(playerId);
  if (!player || player.status === 'left') fail('Игрок недоступен');
  let result;
  await db.runTransaction(async tx => {
    const d = await getDraft(tx);
    if (d.status !== 'live') fail(d.status === 'paused' ? 'Драфт на паузе' : 'Драфт не идёт');
    if (expectPickNo != null && expectPickNo !== d.pickNo) fail('Этот пик уже сделан', 'aborted');
    const onClock = teamOnClock(d);
    if (onClock !== teamId) fail('Сейчас не ваш ход');
    if (d.picks.some(p => p.p === playerId)) fail('Игрок уже выбран');
    const teamRef = sub('teams').doc(teamId);
    const team = (await tx.get(teamRef)).data();
    const roster = (team.roster || []).map(id => pool.get(id)).filter(Boolean).map(rp);
    const reason = addBlockReason(roster, rp(player), league.settings);
    if (reason) fail(reason);
    const pick = { n: d.pickNo, t: teamId, p: playerId, auto, at: Date.now() };
    const done = d.pickNo >= d.total;
    tx.update(teamRef, { roster: [...(team.roster || []), playerId] });
    tx.update(DRAFT(), {
      picks: [...d.picks, pick],
      pickNo: done ? d.pickNo : d.pickNo + 1,
      status: done ? 'done' : 'live',
      deadline: done ? null : nextPickDeadline(league),
      ...(done ? { finishedAt: Date.now() } : {}),
    });
    result = { pick, done, order: d.order };
  });
  await audit(uid, auto ? 'draft.autopick' : 'draft.pick', { pickNo: result.pick.n, teamId, playerId });
  // убрать выбранного игрока из чужих списков пожеланий
  const wl = await sub('wishlists').where('ids', 'array-contains', playerId).get();
  await Promise.all(wl.docs.map(d => d.ref.update({ ids: FieldValue.arrayRemove(playerId) })));
  if (result.done) await completeDraft(league, result.order);
  else {
    const d = await getDraft();
    if (league.settings.draft.mode === 'slow' || auto) {
      await pushToTeam(teamOnClock(d), { title: '⏰ Ваш ход в драфте', body: `Пик ${d.pickNo} — выберите игрока`, tag: 'draft', url: '#/draft' });
    }
  }
  return result.pick;
}

async function completeDraft(league, order) {
  await generateSeason(league, order);
  // приоритет заявок до первых результатов — обратный порядок драфта
  const batch = db.batch();
  [...order].reverse().forEach((id, i) => batch.update(sub('teams').doc(id), { waiverPriority: i + 1 }));
  batch.update(L(), { status: 'season' });
  await batch.commit();
  await feed('draft', 'Драфт завершён! Календарь сезона сформирован.');
  await pushToLeague({ title: '✅ Драфт завершён', body: 'Календарь готов — выставьте состав на первый тур', tag: 'draft', url: '#/team' });
}

/** Автовыбор, если время хода вышло (ФТ-8). Вызывается каждую минуту и телефоном по окончании таймера. */
export async function autopickIfExpired() {
  const d = await getDraft();
  if (d.status !== 'live' || !d.deadline || d.deadline > Date.now()) return false;
  const league = await requireLeague();
  const teamId = teamOnClock(d);
  const [pool, teamSnap, wlSnap] = await Promise.all([loadPool(), sub('teams').doc(teamId).get(), sub('wishlists').doc(teamId).get()]);
  const picked = new Set(d.picks.map(p => p.p));
  const available = [...pool.values()].filter(p => !picked.has(p.id) && p.status !== 'left' && p.club).map(p => ({ ...rp(p), rank: p.rank }));
  const roster = (teamSnap.data().roster || []).map(id => pool.get(id)).filter(Boolean).map(rp);
  const wishlist = wlSnap.exists ? wlSnap.data().ids || [] : [];
  const choice = chooseAutopick(wishlist, available, roster, league.settings);
  if (!choice) {
    await pauseDraft(null);
    await feed('draft', 'Автовыбор не нашёл подходящего игрока — драфт на паузе');
    return false;
  }
  try {
    await makePick({ uid: null, teamId, playerId: choice.id, auto: true, expectPickNo: d.pickNo });
    return true;
  } catch (e) {
    if (e.code === 'aborted' || /уже/.test(e.message)) return false; // пик уже сделан параллельно
    throw e;
  }
}

/** Автостарт драфта в назначенное время, если жребий проведён. */
export async function autoStartIfScheduled() {
  const league = await requireLeague();
  const at = league.settings.draft.scheduledAt;
  const d = await getDraft();
  if (d.status !== 'lobby' || !at || !d.order?.length || Date.parse(at) > Date.now()) return false;
  try { await startDraft(null); return true; } catch { return false; }
}
