// Лига, участники, приглашения, команды, настройки.
//   leagues/main                 { name, season, tz, status: setup|draft|season|playoffs|finished, commissioner, settings, settingsLocked, guestCode }
//   leagues/main/members/{uid}   { name, role: commissioner|manager|guest, teamId }
//   leagues/main/teams/{id}      { name, emoji, color, managers: [uid], roster: [playerId], waiverPriority }
//   leagues/main/invites/{code}  { teamId (null — новая команда), createdBy, createdAt, usedBy }
//   leagues/main/proposals/{id}  { settings, by, approvals: { teamId: true|false }, status: open|applied|rejected }
// Вход без Telegram и паролей: у каждого телефона анонимный аккаунт Firebase,
// в лигу попадают по ссылке-приглашению. Новый телефон — новая ссылка от комиссара на ту же команду.
import { db, L, sub, fail, feed, audit, getTeams, requireLeague, code, FieldValue } from './db.js';
import { DEFAULT_SETTINGS, parseSettings, settingsError } from '../domain/settings.js';
import { DEFAULT_TZ } from '../domain/time.js';
import { pushToLeague } from './notify.js';

const MAX_TEAMS = 6;
const EMOJI = ['⚽', '🦁', '🐺', '🦅', '🐉', '🔥', '⚡', '👑', '🚀', '🛡', '🐯', '🦈'];

function cleanTeam(t = {}) {
  const name = String(t.name || '').trim().slice(0, 30);
  if (name.length < 2) fail('Название команды — от 2 символов');
  const emoji = EMOJI.includes(t.emoji) ? t.emoji : '⚽';
  const color = /^#[0-9a-f]{6}$/i.test(t.color || '') ? t.color : '#2e7d32';
  return { name, emoji, color };
}
// код можно ввести вручную: без пробелов, в любом регистре, или вставить всю ссылку
const normCode = v => {
  const s = String(v || '').trim();
  const m = s.match(/join\/([A-Za-z0-9]+)/);
  return (m ? m[1] : s).replace(/[^A-Za-z0-9]/g, '').toUpperCase();
};

const cleanName = n => {
  const s = String(n || '').trim().slice(0, 30);
  if (s.length < 2) fail('Укажите имя (от 2 символов)');
  return s;
};

export async function createLeague(uid, { leagueName, name, team, season }) {
  const t = cleanTeam(team);
  const person = cleanName(name);
  await db.runTransaction(async tx => {
    if ((await tx.get(L())).exists) fail('Лига уже создана — попросите у комиссара ссылку-приглашение', 'already-exists');
    const teamRef = sub('teams').doc();
    tx.set(L(), {
      name: String(leagueName || 'Драфт-лига «Топ-5 Европы»').slice(0, 60), season: Number(season) || 2026, tz: DEFAULT_TZ,
      status: 'setup', commissioner: uid, settings: DEFAULT_SETTINGS, settingsLocked: false, guestCode: code(10), createdAt: FieldValue.serverTimestamp(),
    });
    tx.set(teamRef, { ...t, managers: [uid], roster: [], waiverPriority: null, createdAt: FieldValue.serverTimestamp() });
    tx.set(sub('members').doc(uid), { name: person, role: 'commissioner', teamId: teamRef.id, joinedAt: FieldValue.serverTimestamp() });
  });
  await audit(uid, 'league.create', { leagueName });
}

/** Приглашение: в новую команду (teamId = null) или в существующую — для нового телефона. */
export async function createInvite(uid, { teamId = null } = {}) {
  const league = await requireLeague();
  if (!teamId) {
    if (league.status !== 'setup') fail('Новые команды можно добавлять только до драфта');
    if ((await getTeams()).length >= MAX_TEAMS) fail(`В лиге уже ${MAX_TEAMS} команд`);
  } else if (!(await sub('teams').doc(teamId).get()).exists) fail('Команда не найдена');
  const c = code(8);
  await sub('invites').doc(c).set({ teamId, createdBy: uid, createdAt: FieldValue.serverTimestamp(), usedBy: null });
  await audit(uid, 'invite.create', { teamId });
  return { code: c };
}

/**
 * Перенос своей команды на другое устройство (новый телефон, приложение с главного экрана на iPhone —
 * у него отдельное хранилище, чем у Safari). Код действует 24 часа. Комиссар переносит и права комиссара.
 */
export async function transferInvite(uid) {
  const league = await requireLeague();
  const me = (await sub('members').doc(uid).get()).data();
  if (!me?.teamId) fail('У вас нет команды');
  const c = code(8);
  await sub('invites').doc(c).set({
    teamId: me.teamId, createdBy: uid, transfer: true, commissioner: league.commissioner === uid,
    expiresAt: Date.now() + 24 * 3600_000, createdAt: FieldValue.serverTimestamp(), usedBy: null,
  });
  await audit(uid, 'invite.transfer', { teamId: me.teamId });
  return { code: c, commissioner: league.commissioner === uid };
}

const inviteValid = d => d && !d.usedBy && !(d.expiresAt && d.expiresAt < Date.now());

/** Что за приглашение (до входа), чтобы показать правильную форму. */
export async function inviteInfo(rawCode) {
  const league = await requireLeague();
  const codeValue = normCode(rawCode);
  if (!codeValue) fail('Введите код приглашения');
  if (codeValue === league.guestCode) {
    if (!league.settings.guestAccess) fail('Гостевой доступ выключен');
    return { kind: 'guest', league: league.name };
  }
  const inv = await sub('invites').doc(codeValue).get();
  if (!inv.exists || !inviteValid(inv.data())) fail('Код недействителен, просрочен или уже использован');
  const teamId = inv.data().teamId;
  if (teamId) {
    const t = await sub('teams').doc(teamId).get();
    if (inv.data().transfer) {
      const from = (await sub('members').doc(inv.data().createdBy).get()).data();
      return { kind: 'transfer', league: league.name, team: t.exists ? t.data().name : '?', name: from?.name || '', commissioner: !!inv.data().commissioner };
    }
    return { kind: 'device', league: league.name, team: t.exists ? t.data().name : '?' };
  }
  return { kind: 'team', league: league.name };
}

export async function joinLeague(uid, { code: rawCode, name, team }) {
  const league = await requireLeague();
  const codeValue = normCode(rawCode);
  if (!codeValue) fail('Введите код приглашения');
  const pre = codeValue === league.guestCode ? null : (await sub('invites').doc(codeValue).get()).data();
  // при переносе имя берём с прежнего устройства
  const fromName = pre?.transfer ? (await sub('members').doc(pre.createdBy).get()).data()?.name : null;
  const person = cleanName(name || fromName);
  const existing = await sub('members').doc(uid).get();
  if (codeValue === league.guestCode) {
    if (!league.settings.guestAccess) fail('Гостевой доступ выключен');
    if (existing.exists) return { role: existing.data().role };
    await sub('members').doc(uid).set({ name: person, role: 'guest', teamId: null, joinedAt: FieldValue.serverTimestamp() });
    return { role: 'guest' };
  }
  let result;
  await db.runTransaction(async tx => {
    const invRef = sub('invites').doc(codeValue);
    const inv = await tx.get(invRef);
    if (!inv.exists || !inviteValid(inv.data())) fail('Код недействителен, просрочен или уже использован');
    const teamsSnap = await tx.get(sub('teams'));
    const lgNow = (await tx.get(L())).data();
    const me = existing.exists ? existing.data() : null;
    if (me?.teamId && me.teamId !== inv.data().teamId) fail('Этот телефон уже управляет другой командой');
    // перенос комиссара: права переходят на новое устройство, прежнее остаётся менеджером команды
    const takeCommissioner = inv.data().transfer && inv.data().commissioner && lgNow.commissioner === inv.data().createdBy;
    const role = me?.role === 'commissioner' || takeCommissioner ? 'commissioner' : 'manager';
    if (takeCommissioner && inv.data().createdBy !== uid) {
      tx.update(L(), { commissioner: uid });
      tx.set(sub('members').doc(inv.data().createdBy), { role: 'manager' }, { merge: true });
    }
    let teamId = inv.data().teamId;
    if (teamId) {
      const tDoc = teamsSnap.docs.find(d => d.id === teamId);
      if (!tDoc) fail('Команда не найдена');
      tx.update(tDoc.ref, { managers: FieldValue.arrayUnion(uid) });
    } else {
      const l = lgNow;
      if (l.status !== 'setup') fail('Драфт уже начался — новые команды не добавляются');
      if (teamsSnap.size >= MAX_TEAMS) fail(`В лиге уже ${MAX_TEAMS} команд`);
      const ref = sub('teams').doc();
      tx.set(ref, { ...cleanTeam(team), managers: [uid], roster: [], waiverPriority: null, createdAt: FieldValue.serverTimestamp() });
      teamId = ref.id;
    }
    tx.set(sub('members').doc(uid), { name: person, role, teamId, joinedAt: FieldValue.serverTimestamp() }, { merge: true });
    tx.update(invRef, { usedBy: uid, usedAt: FieldValue.serverTimestamp() });
    result = { role, teamId };
  });
  if (!pre?.teamId) {
    const t = (await sub('teams').doc(result.teamId).get()).data();
    await feed('league', `${person} присоединился к лиге: ${t.emoji} ${t.name}`);
    await pushToLeague({ title: 'Новый участник', body: `${person} — ${t.emoji} ${t.name}`, url: '#/draft' }, { except: [result.teamId] });
  }
  await audit(uid, 'league.join', { teamId: result.teamId });
  return result;
}

export async function updateTeam(uid, teamId, data) {
  const t = cleanTeam(data);
  await sub('teams').doc(teamId).update(t);
  await audit(uid, 'team.update', t);
}

export async function updateMyName(uid, name) {
  await sub('members').doc(uid).update({ name: cleanName(name) });
}

/** Настройки напрямую — только до старта драфта (ФТ-3). */
export async function updateSettings(uid, raw) {
  const league = await requireLeague();
  if (league.settingsLocked) fail('Драфт начался: изменения настроек — только через голосование всех менеджеров');
  const s = mergeSettings(league.settings, raw);
  await L().update({ settings: s });
  await audit(uid, 'settings.update', { settings: s });
}

function mergeSettings(current, raw) {
  if (!raw || typeof raw !== 'object') fail('Неверные настройки');
  let s;
  try { s = parseSettings({ ...current, ...raw }); } catch (e) { fail(e.message); }
  const err = settingsError(s);
  if (err) fail(err);
  return s;
}

/** После старта драфта: предложение изменить настройки, применится при согласии всех команд. */
export async function proposeSettings(uid, teamId, raw, note) {
  const league = await requireLeague();
  if (!league.settingsLocked) fail('До драфта настройки меняются напрямую');
  const s = mergeSettings(league.settings, raw);
  const ref = await sub('proposals').add({ settings: s, note: String(note || '').slice(0, 300), by: uid, approvals: { [teamId]: true }, status: 'open', createdAt: FieldValue.serverTimestamp() });
  await feed('settings', `Предложено изменение настроек${note ? `: ${note}` : ''}. Нужно согласие всех менеджеров.`);
  await pushToLeague({ title: '⚙️ Голосование по настройкам', body: note || 'Предложено изменить настройки лиги', url: '#/more' }, { except: [teamId] });
  await audit(uid, 'settings.propose', { id: ref.id });
  await maybeApply(ref.id);
}

export async function voteSettings(uid, teamId, id, approve) {
  const ref = sub('proposals').doc(id);
  const p = await ref.get();
  if (!p.exists || p.data().status !== 'open') fail('Голосование закрыто');
  if (!approve) {
    await ref.update({ [`approvals.${teamId}`]: false, status: 'rejected' });
    await feed('settings', 'Изменение настроек отклонено');
  } else {
    await ref.update({ [`approvals.${teamId}`]: true });
    await maybeApply(id);
  }
  await audit(uid, 'settings.vote', { id, approve: !!approve });
}

async function maybeApply(id) {
  const ref = sub('proposals').doc(id);
  const p = (await ref.get()).data();
  const teams = await getTeams();
  if (p.status !== 'open' || !teams.every(t => p.approvals?.[t.id] === true)) return;
  await L().update({ settings: p.settings });
  await ref.update({ status: 'applied' });
  await feed('settings', 'Новые настройки лиги приняты всеми менеджерами');
}

export async function setGuestAccess(uid, enabled) {
  const league = await requireLeague();
  await L().update({ 'settings.guestAccess': !!enabled, guestCode: league.guestCode || code(10) });
  await audit(uid, 'settings.guest', { enabled: !!enabled });
}

export async function resetGuestLink(uid) {
  await L().update({ guestCode: code(10) });
  const guests = await sub('members').where('role', '==', 'guest').get();
  await Promise.all(guests.docs.map(d => d.ref.delete()));
  await audit(uid, 'settings.guest_reset');
}

/** Отвязать телефон/менеджера от команды; до драфта — удалить команду целиком. */
export async function removeManager(uid, { teamId, memberUid }) {
  const league = await requireLeague();
  const ref = sub('teams').doc(teamId);
  const t = await ref.get();
  if (!t.exists) fail('Команда не найдена');
  const managers = t.data().managers || [];
  const removeAll = !memberUid;
  const removed = removeAll ? managers : managers.filter(m => m === memberUid);
  if (removed.includes(league.commissioner)) fail('Комиссара удалить нельзя');
  for (const m of removed) await sub('members').doc(m).delete();
  if (removeAll && league.status === 'setup') {
    await ref.delete();
    const d = await db.doc(`leagues/main/state/draft`).get();
    if (d.exists && (d.data().order || []).includes(teamId)) await d.ref.update({ order: [] });
  } else {
    await ref.update({ managers: managers.filter(m => !removed.includes(m)) });
  }
  await audit(uid, 'league.remove_manager', { teamId, removed });
}
