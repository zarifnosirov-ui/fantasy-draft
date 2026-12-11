// Подключение к Firebase: анонимный вход, база, вызов облачной функции api, push-уведомления.
import * as F from '../vendor/firebase.js';

const cfg = window.FD_FIREBASE || {};
const emulator = (() => { try { return localStorage.getItem('fd_emulator'); } catch { return null; } })();
export const configured = !!(cfg.apiKey && cfg.projectId) || !!emulator;

let app, auth, db, fns, callable;
export let uid = null;

export async function start() {
  const conf = emulator && !cfg.apiKey ? { apiKey: 'demo-key', projectId: 'demo-fd', appId: 'demo' } : cfg;
  app = F.initializeApp(conf);
  auth = F.getAuth(app);
  if (emulator) F.connectAuthEmulator(auth, `http://${emulator}:9099`, { disableWarnings: true });
  try {
    db = F.initializeFirestore(app, { localCache: F.persistentLocalCache({ tabManager: F.persistentMultipleTabManager() }) });
  } catch {
    db = F.initializeFirestore(app, { localCache: F.memoryLocalCache() });
  }
  if (emulator) F.connectFirestoreEmulator(db, emulator, 8080);
  fns = F.getFunctions(app, window.FD_REGION || 'europe-west1');
  if (emulator) F.connectFunctionsEmulator(fns, emulator, 5001);
  callable = F.httpsCallable(fns, 'api', { timeout: 120_000 });
  // анонимный аккаунт: ни почты, ни пароля; он живёт в этом приложении на этом телефоне
  uid = await new Promise((resolve, reject) => {
    const stop = F.onAuthStateChanged(auth, user => {
      if (user) { stop(); resolve(user.uid); }
      else F.signInAnonymously(auth).catch(err => { stop(); reject(err); });
    });
  });
  return uid;
}

/** Вызов облачной функции: call('pick', { playerId }). Ошибки — с русским текстом. */
export async function call(op, args = {}) {
  try {
    return (await callable({ op, ...args })).data;
  } catch (e) {
    const msg = String(e.message || e).replace(/\s*\[\d+\]$/, '');
    const err = new Error(e.code === 'functions/unavailable' || e.code === 'functions/internal' && /fetch/i.test(msg) ? 'Нет связи с сервером' : msg);
    err.code = e.code;
    throw err;
  }
}

export const ref = path => F.doc(db, path);
export const col = path => F.collection(db, path);
export function watch(target, cb, onErr) {
  return F.onSnapshot(target, cb, err => { console.warn('watch', err.code, err.message); onErr?.(err); });
}
export const getOne = async path => {
  const s = await F.getDoc(F.doc(db, path));
  return s.exists() ? s.data() : null;
};
export const q = (path, ...conds) => F.query(F.collection(db, path), ...conds.map(([f, op, v]) => F.where(f, op, v)));
export const getMany = async query => (await F.getDocs(query)).docs.map(d => ({ id: d.id, ...d.data() }));
export const setOne = (path, data) => F.setDoc(F.doc(db, path), data);

// ---------- push-уведомления ----------
export const pushState = () => (typeof Notification === 'undefined' ? 'unsupported' : Notification.permission);

export async function enablePush() {
  if (!(await F.messagingSupported())) throw new Error('Этот браузер не поддерживает уведомления. На iPhone откройте приложение с главного экрана.');
  if (!cfg.vapidKey) throw new Error('Не задан vapidKey в config.js (SETUP.md, шаг 4)');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Уведомления запрещены в настройках телефона');
  const reg = await navigator.serviceWorker.ready;
  const token = await F.getToken(F.getMessaging(app), { vapidKey: cfg.vapidKey, serviceWorkerRegistration: reg });
  const cur = (await getOne(`users/${uid}`))?.tokens || [];
  if (!cur.includes(token)) await setOne(`users/${uid}`, { tokens: [...cur, token].slice(-10) });
  try { localStorage.setItem('fd_push_token', token); } catch {}
  return token;
}

export async function disablePush() {
  const token = localStorage.getItem('fd_push_token');
  try { await F.deleteToken(F.getMessaging(app)); } catch {}
  const cur = (await getOne(`users/${uid}`))?.tokens || [];
  await setOne(`users/${uid}`, { tokens: cur.filter(t => t !== token) });
  localStorage.removeItem('fd_push_token');
}
export const pushEnabled = () => !!localStorage.getItem('fd_push_token') && pushState() === 'granted';

export { F };
