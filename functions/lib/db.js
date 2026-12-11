// Доступ к Firestore и общие помощники. Схема данных описана в README (раздел «Данные»).
import { initializeApp, getApps } from 'firebase-admin/app';
import { getFirestore, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { parseSettings } from '../domain/settings.js';

if (!getApps().length) initializeApp();
export const db = getFirestore();
export { FieldValue, Timestamp };

/** В приложении одна лига — её документ всегда leagues/main. */
export const LEAGUE_ID = 'main';
export const L = () => db.collection('leagues').doc(LEAGUE_ID);
export const sub = name => L().collection(name);
export const stateDoc = name => L().collection('state').doc(name);

/** Ошибка, которую увидит пользователь (текст на русском). */
export const fail = (msg, code = 'failed-precondition') => { throw new HttpsError(code, msg); };

export async function getLeague(tx) {
  const snap = tx ? await tx.get(L()) : await L().get();
  if (!snap.exists) return null;
  const data = snap.data();
  return { ...data, settings: parseSettings(data.settings), tz: data.tz || 'Asia/Dushanbe' };
}
export async function requireLeague(tx) {
  const l = await getLeague(tx);
  if (!l) fail('Лига ещё не создана');
  return l;
}

export async function getTeams(tx) {
  const snap = tx ? await tx.get(sub('teams')) : await sub('teams').get();
  return snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (a.createdAt?.toMillis?.() ?? 0) - (b.createdAt?.toMillis?.() ?? 0));
}

export async function getMember(uid) {
  if (!uid) return null;
  const s = await sub('members').doc(uid).get();
  return s.exists ? { uid, ...s.data() } : null;
}

export const ms = v => (v == null ? null : typeof v === 'number' ? v : v.toMillis ? v.toMillis() : new Date(v).getTime());
export const ts = msValue => Timestamp.fromMillis(msValue);

/** Лента событий лиги (видна всем участникам). */
export async function feed(kind, text, extra = {}) {
  await sub('feed').add({ kind, text, ...extra, at: FieldValue.serverTimestamp() });
}
/** Журнал действий (виден комиссару). */
export async function audit(uid, action, details = {}) {
  await sub('audit').add({ uid: uid || null, action, details, at: FieldValue.serverTimestamp() });
}

/** Состояние фоновых задач: когда последний раз запускались. */
export async function lastRun(job) {
  const s = await db.doc('system/jobs').get();
  return s.exists ? s.data()[job] ?? null : null;
}
export async function markRun(job) {
  await db.doc('system/jobs').set({ [job]: Date.now() }, { merge: true });
}
export async function due(job, hours) {
  const t = await lastRun(job);
  return !t || Date.now() - t >= hours * 3600_000 - 60_000;
}

/** Случайный код из букв без похожих символов. */
export function code(len = 8) {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  return [...bytes].map(b => A[b % A.length]).join('');
}

export function chunk(arr, n) {
  const out = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}
