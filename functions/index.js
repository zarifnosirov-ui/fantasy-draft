// Облачные функции драфт-лиги.
//  - api    — все действия из приложения (один вызываемый метод: { op, ...аргументы }).
//             Права проверяются здесь: участник, менеджер своей команды, комиссар.
//  - tick   — каждую минуту: таймер драфта, дедлайны, публикация туров, заявки, обмены, бэкап.
//  - stats  — каждые 30 минут: расписание и статистика из API-Football.
// Развёртывание: firebase deploy --only functions (нужен тариф Blaze; см. SETUP.md).
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { setGlobalOptions, logger } from 'firebase-functions/v2';
import { defineSecret, defineString, defineInt } from 'firebase-functions/params';
import { getLeague, getMember, requireLeague, fail, sub, audit } from './lib/db.js';
import * as league from './lib/league.js';
import * as draft from './lib/draft.js';
import * as season from './lib/season.js';
import * as tx from './lib/tx.js';
import * as sync from './lib/sync.js';
import * as admin from './lib/admin.js';
import * as jobs from './lib/jobs.js';
import { loadPool } from './lib/pool.js';

// Регион функций — тот же, что у базы Firestore (SETUP.md, шаг 3).
const REGION = 'us-central1';
setGlobalOptions({ region: REGION, maxInstances: 5 });

const API_KEY = defineSecret('API_FOOTBALL_KEY');
const PROVIDER = defineString('STATS_PROVIDER', { default: 'api-football', description: 'api-football или mock (демо-данные)' });
const DAILY_LIMIT = defineInt('API_FOOTBALL_DAILY_LIMIT', { default: 100 });

const providerCfg = () => ({ provider: PROVIDER.value(), key: API_KEY.value(), limit: DAILY_LIMIT.value() });

// Кто может: anyone — любой вошедший, member — участник лиги (и гость), manager — у кого есть команда, commissioner — комиссар.
const OPS = {
  // вход и лига
  status: ['anyone', async c => {
    const [lg, m] = await Promise.all([getLeague(), getMember(c.uid)]);
    return { exists: !!lg, member: !!m, name: lg?.name || null };
  }],
  createLeague: ['anyone', (c, a) => league.createLeague(c.uid, a)],
  inviteInfo: ['anyone', (c, a) => league.inviteInfo(a.code)],
  join: ['anyone', (c, a) => league.joinLeague(c.uid, a)],
  updateTeam: ['manager', (c, a) => league.updateTeam(c.uid, c.team.id, a)],
  updateMyName: ['manager', (c, a) => league.updateMyName(c.uid, a.name)],
  createInvite: ['commissioner', (c, a) => league.createInvite(c.uid, a)],
  transferInvite: ['manager', c => league.transferInvite(c.uid)],
  updateSettings: ['commissioner', (c, a) => league.updateSettings(c.uid, a.settings)],
  proposeSettings: ['manager', (c, a) => league.proposeSettings(c.uid, c.team.id, a.settings, a.note)],
  voteSettings: ['manager', (c, a) => league.voteSettings(c.uid, c.team.id, a.id, a.approve)],
  setGuestAccess: ['commissioner', (c, a) => league.setGuestAccess(c.uid, a.enabled)],
  resetGuestLink: ['commissioner', c => league.resetGuestLink(c.uid)],
  removeManager: ['commissioner', (c, a) => league.removeManager(c.uid, a)],

  // драфт
  drawOrder: ['commissioner', c => draft.drawOrder(c.uid)],
  scheduleDraft: ['commissioner', (c, a) => draft.scheduleDraft(c.uid, a.at)],
  startDraft: ['commissioner', c => draft.startDraft(c.uid)],
  pauseDraft: ['commissioner', c => draft.pauseDraft(c.uid)],
  resumeDraft: ['commissioner', c => draft.resumeDraft(c.uid)],
  undoPick: ['commissioner', c => draft.undoLastPick(c.uid)],
  pick: ['manager', (c, a) => {
    const teamId = a.teamId && c.isCommissioner ? a.teamId : c.team.id;
    return draft.makePick({ uid: c.uid, teamId, playerId: a.playerId, expectPickNo: a.pickNo ?? null });
  }],
  // таймер вышел: любой открытый телефон просит сервер сделать автовыбор (не ждать минутной задачи)
  draftTick: ['member', () => draft.autopickIfExpired()],

  // составы
  saveLineup: ['manager', async (c, a) => {
    const lg = await requireLeague();
    const teamId = a.teamId && a.teamId !== c.team.id ? (c.isCommissioner ? a.teamId : fail('Чужой состав')) : c.team.id;
    const force = teamId !== c.team.id || (c.isCommissioner && !!a.force);
    const [gw, teamSnap, pool] = await Promise.all([season.getGameweek(a.gw), sub('teams').doc(teamId).get(), loadPool()]);
    if (!gw) fail('Тур не найден');
    const team = { id: teamId, ...teamSnap.data() };
    try {
      await season.saveLineup(team, gw, a.lineup, season.rosterEntries(team, pool), lg.settings, force);
    } catch (e) {
      fail(e.message === 'DEADLINE_PASSED' ? 'Дедлайн тура прошёл — состав заблокирован' : e.message);
    }
    if (force) await audit(c.uid, 'lineup.force', { teamId, gw: a.gw });
  }],

  // заявки и обмены
  addPlayer: ['manager', async (c, a) => tx.addPlayer(await requireLeague(), c.team, c.uid, a.add, a.drop)],
  cancelClaim: ['manager', (c, a) => tx.cancelClaim(c.team, a.id)],
  reorderClaims: ['manager', (c, a) => tx.reorderClaims(c.team, a.ids || [])],
  proposeTrade: ['manager', async (c, a) => tx.proposeTrade(await requireLeague(), c.team, c.uid, a)],
  respondTrade: ['manager', async (c, a) => tx.respondTrade(await requireLeague(), c.team, c.uid, a.id, !!a.accept)],
  cancelTrade: ['manager', (c, a) => tx.cancelTrade(c.team, c.uid, a.id)],
  voteTrade: ['manager', (c, a) => tx.voteTrade(c.team, c.uid, a.id, !!a.approve)],
  vetoTrade: ['commissioner', (c, a) => tx.vetoTrade(c.uid, a.id, a.reason)],

  // админка
  editStat: ['commissioner', (c, a) => admin.editStat(c.uid, a)],
  recalc: ['commissioner', (c, a) => admin.recalc(c.uid, a.gw)],
  publishNow: ['commissioner', (c, a) => admin.publishNow(c.uid, a.gw)],
  shiftGameweeks: ['commissioner', (c, a) => admin.shift(c.uid, a.from, a.days ?? 7)],
  transferPlayer: ['commissioner', (c, a) => admin.transferPlayer(c.uid, a)],
  syncPool: ['commissioner', async (c, a) => {
    const lg = await requireLeague();
    const cfg = providerCfg();
    const pool = await sync.syncPlayerPool(cfg, lg.season, a.maxSquads ?? 45);
    const fixtures = await sync.syncFixtures(cfg, lg.season, { force: true, from: a.from, to: a.to });
    return { ...pool, ...fixtures };
  }],
  runStats: ['commissioner', async () => sync.statsJob(providerCfg(), await getLeague())],
  runJobs: ['commissioner', () => jobs.tick()],
  processWaiversNow: ['commissioner', async () => {
    const lg = await requireLeague();
    const st = await tx.transactionState(lg);
    if (!st.current) fail('Нет текущего тура');
    if (st.current.waiversAt) fail('Заявки этого тура уже разобраны');
    await tx.processWaivers(lg, st.current);
  }],
  importRanks: ['commissioner', async (c, a) => ({ updated: await sync.importRanks(a.csv) })],
  exportLeague: ['commissioner', () => jobs.exportLeague()],
};

export const api = onCall({ secrets: [API_KEY], timeoutSeconds: 300, memory: '512MiB', cors: true }, async req => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Нужен вход');
  const { op, ...args } = req.data || {};
  const entry = OPS[op];
  if (!entry) throw new HttpsError('invalid-argument', `Неизвестное действие: ${op}`);
  const [need, fn] = entry;
  const uid = req.auth.uid;
  const ctx = { uid };
  if (need !== 'anyone') {
    const [member, lg] = await Promise.all([getMember(uid), getLeague()]);
    if (!member) throw new HttpsError('permission-denied', 'Вы не участник лиги');
    ctx.member = member;
    ctx.isCommissioner = lg?.commissioner === uid;
    if (need === 'commissioner' && !ctx.isCommissioner) throw new HttpsError('permission-denied', 'Только для комиссара');
    if (need === 'manager') {
      if (!member.teamId) throw new HttpsError('permission-denied', 'Нужна своя команда');
      const t = await sub('teams').doc(member.teamId).get();
      if (!t.exists || !(t.data().managers || []).includes(uid)) throw new HttpsError('permission-denied', 'Команда не найдена');
      ctx.team = { id: t.id, ...t.data() };
    }
  }
  try {
    const out = await fn(ctx, args);
    return out === undefined ? { ok: true } : out;
  } catch (e) {
    if (e instanceof HttpsError) throw e;
    logger.error(op, e);
    throw new HttpsError('internal', e.message || 'Ошибка сервера');
  }
});

export const tick = onSchedule({ schedule: 'every 1 minutes', timeoutSeconds: 240, memory: '512MiB', retryCount: 0 }, async () => {
  const res = await jobs.tick();
  if (res.done?.length) logger.info('tick', res);
});

export const stats = onSchedule({ schedule: 'every 30 minutes', secrets: [API_KEY], timeoutSeconds: 540, memory: '512MiB', retryCount: 0 }, async () => {
  const res = await sync.statsJob(providerCfg(), await getLeague());
  logger.info('stats', res);
});
