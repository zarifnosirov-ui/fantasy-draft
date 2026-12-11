// Push-уведомления через Firebase Cloud Messaging (вместо Telegram-бота).
// Токены телефонов лежат в users/{uid}.tokens — их сохраняет само приложение,
// когда человек нажимает «Включить уведомления».
import { getMessaging } from 'firebase-admin/messaging';
import { logger } from 'firebase-functions/v2';
import { db, FieldValue, getTeams } from './db.js';

const DEAD = new Set(['messaging/registration-token-not-registered', 'messaging/invalid-registration-token', 'messaging/invalid-argument']);

/** Отправляет уведомление на все телефоны одного человека. url — экран приложения, например '#/team'. */
export async function pushToUser(uid, { title, body, tag = 'league', url = '#/' }) {
  if (process.env.FUNCTIONS_EMULATOR === 'true' && !process.env.PUSH_IN_EMULATOR) {
    logger.info('push (эмулятор)', { uid, title, body });
    return 0;
  }
  const ref = db.doc(`users/${uid}`);
  const snap = await ref.get();
  const tokens = (snap.exists && snap.data().tokens) || [];
  if (!tokens.length) return 0;
  try {
    const res = await getMessaging().sendEachForMulticast({
      tokens,
      data: { title, body, tag, url },
      webpush: { headers: { Urgency: 'high', TTL: String(24 * 3600) } },
    });
    const dead = [];
    res.responses.forEach((r, i) => {
      const code = r.error && r.error.code;
      if (DEAD.has(code)) dead.push(tokens[i]);
      else if (r.error) logger.warn('push failed', code);
    });
    if (dead.length) await ref.update({ tokens: FieldValue.arrayRemove(...dead) });
    return res.successCount;
  } catch (e) {
    logger.warn('push error', e.message);
    return 0;
  }
}

/** Всем менеджерам команды (у команды может быть несколько телефонов/людей). */
export async function pushToTeam(teamOrId, msg) {
  let team = teamOrId;
  if (typeof teamOrId === 'string') {
    team = (await getTeams()).find(t => t.id === teamOrId);
  }
  if (!team) return;
  await Promise.all((team.managers || []).map(uid => pushToUser(uid, msg)));
}

/** Всем командам, кроме перечисленных. */
export async function pushToLeague(msg, { except = [] } = {}) {
  const teams = await getTeams();
  await Promise.all(teams.filter(t => !except.includes(t.id)).map(t => pushToTeam(t, msg)));
}
