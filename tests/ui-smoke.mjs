// Проверка интерфейса в браузере на эмуляторах: создание лиги, вход по ссылке, драфт, все экраны.
// Нужно: запущенные эмуляторы (firebase emulators:start --project demo-fd --only auth,firestore,functions)
// и сайт на http://localhost:5500 (python3 -m http.server 5500 из корня проекта).
// Запуск: node tests/ui-smoke.mjs [папка для скриншотов]
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { initializeApp as clientApp } from 'firebase/app';
import { getAuth, signInAnonymously, connectAuthEmulator } from 'firebase/auth';
import { getFunctions, httpsCallable, connectFunctionsEmulator } from 'firebase/functions';
import { initializeApp as adminApp } from 'firebase-admin/app';
import { getFirestore as adminDb, Timestamp } from 'firebase-admin/firestore';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const SITE = process.env.SITE || 'http://localhost:5500/';
const OUT = process.argv[2] || 'ui-shots';
mkdirSync(OUT, { recursive: true });
process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8080';
adminApp({ projectId: 'demo-fd' });
const A = adminDb();
// чистая база эмулятора перед проверкой
await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/demo-fd/databases/(default)/documents`, { method: 'DELETE' });

let n = 0;
async function user() {
  const app = clientApp({ apiKey: 'demo-key', projectId: 'demo-fd', appId: 'x' }, 'u' + n++);
  const auth = getAuth(app);
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  const fn = getFunctions(app, 'us-central1');
  connectFunctionsEmulator(fn, '127.0.0.1', 5001);
  const { user: u } = await signInAnonymously(auth);
  const api = httpsCallable(fn, 'api', { timeout: 300_000 });
  return { uid: u.uid, call: async (op, args = {}) => (await api({ op, ...args })).data };
}

const errors = [];
const browser = await chromium.launch();
async function phone(label) {
  const ctx = await browser.newContext({ viewport: { width: 375, height: 780 }, deviceScaleFactor: 1, locale: 'ru-RU' });
  await ctx.addInitScript(() => localStorage.setItem('fd_emulator', '127.0.0.1'));
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(`[${label}] pageerror: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${label}] ${m.type()}: ${m.text()}`); });
  return page;
}
const shot = (page, name) => page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
const settle = page => page.waitForTimeout(700);
async function go(page, hash, name) {
  await page.evaluate(h => { location.hash = h; }, hash);
  await settle(page);
  if (name) await shot(page, name);
  const text = await page.locator('#app').innerText();
  if (/undefined|NaN|\[object Object\]/.test(text)) errors.push(`${hash}: подозрительный текст: ${text.match(/.{0,40}(undefined|NaN|\[object Object\]).{0,40}/s)?.[0]}`);
}
const toastText = async page => (await page.locator('.toast').allInnerTexts()).join(' | ');

try {
  // 1. Комиссар создаёт лигу
  const C = await phone('комиссар');
  await C.goto(SITE);
  await C.waitForSelector('#f-league', { timeout: 30_000 });
  await shot(C, '01-create');
  await C.fill('#f-name', 'Зариф');
  await C.fill('#f-team', 'Красные');
  await C.click('#f-emoji .choice:nth-child(3)');
  await C.click('#f-go');
  await C.waitForSelector('#tabs:not([hidden])', { timeout: 30_000 });
  await settle(C);
  await shot(C, '02-draft-lobby');

  // 2. Приглашения: одно по ссылке в браузере, два — через API
  const codes = await C.evaluate(async () => {
    const fb = await import('/app/fb.js');
    return [(await fb.call('createInvite')).code, (await fb.call('createInvite')).code, (await fb.call('createInvite')).code];
  });
  const B = await phone('игрок');
  await B.goto(`${SITE}#/join/${codes[0]}`);
  await B.waitForSelector('#f-name', { timeout: 30_000 });
  await shot(B, '03-join');
  await B.fill('#f-name', 'Алишер');
  await B.fill('#f-team', 'Синие');
  await B.click('#f-go');
  await B.waitForSelector('#tabs:not([hidden])', { timeout: 30_000 });
  const bots = [];
  for (const [i, code] of codes.slice(1).entries()) {
    const u = await user();
    await u.call('join', { code, name: `Бот ${i + 1}`, team: { name: `Команда ${i + 3}`, emoji: '⚡' } });
    bots.push(u);
  }

  // 3. Админка: игроки и расписание, жребий, старт драфта
  await go(C, '#/admin', '04-admin');
  await C.click('[data-act="sync-pool"]');
  await C.waitForSelector('.toast', { timeout: 120_000 });
  console.log('sync:', await toastText(C));
  await go(C, '#/draft');
  await C.click('[data-act="draw"]');
  await C.waitForTimeout(1500);
  await C.click('[data-act="start"]');
  await C.waitForTimeout(2000);
  await shot(C, '05-draft-room');
  await go(B, '#/draft', '05b-draft-room-player');

  // первый пик — через интерфейс того, чей ход
  const d0 = (await A.doc('leagues/main/state/draft').get()).data();
  const teams = (await A.collection('leagues/main/teams').get()).docs.map(d => ({ id: d.id, ...d.data() }));
  const firstTeam = teams.find(t => t.id === d0.order[0]);
  const cUid = await C.evaluate(async () => (await import('/app/fb.js')).uid);
  const bUid = await B.evaluate(async () => (await import('/app/fb.js')).uid);
  const P = firstTeam.managers.includes(cUid) ? C : firstTeam.managers.includes(bUid) ? B : null;
  if (P) {
    await P.click('[data-act="pick"] >> nth=0');
    await P.waitForTimeout(1500);
    console.log('pick:', await toastText(P));
  }
  for (const tab of ['wishlist', 'board', 'squads']) {
    const b = C.locator(`[data-act="tab"][data-tab="${tab}"]`);
    if (await b.count()) { await b.click(); await settle(C); await shot(C, `06-draft-${tab}`); }
  }
  // остальное — автовыбором
  for (let i = 0; i < 140; i++) {
    const d = (await A.doc('leagues/main/state/draft').get()).data();
    if (d.status === 'done') break;
    await A.doc('leagues/main/state/draft').update({ deadline: Date.now() - 1000 });
    await bots[i % bots.length].call('draftTick');
  }
  console.log('draft:', (await A.doc('leagues/main/state/draft').get()).data().status);
  await C.waitForTimeout(1500);

  // 4. Сезон: экраны до дедлайна
  for (const [h, name] of [['#/tour', '07-tour'], ['#/team', '08-team'], ['#/players', '09-players'], ['#/league', '10-league'],
    ['#/league/calendar', '11-calendar'], ['#/league/playoffs', '12-playoffs'], ['#/league/teams', '13-teams'], ['#/more', '14-more'],
    ['#/transactions', '15-transactions'], ['#/admin', '16-admin-season']]) await go(C, h, name);
  // состав: тап по двум игрокам — обмен, капитан
  await go(C, '#/team');
  await C.locator('.pitch .chip-p').first().click();
  await settle(C);
  await shot(C, '17-team-selected');
  await C.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  const posLabel = await C.locator('.pitch .chip-p .shirt').first().innerText();
  await C.locator('.bench .chip-p', { has: C.locator(`.shirt:text-is("${posLabel}")`) }).first().click();
  await settle(C);
  await shot(C, '18-team-swapped');
  const save = C.locator('.savebar.show .btn').last();
  if (await save.count()) { await save.click(); await C.waitForTimeout(1500); console.log('lineup:', await toastText(C)); }

  // карточка игрока и обмен
  await go(C, '#/players');
  await C.locator('a.item.player').first().click();
  await settle(C);
  await shot(C, '19-player');
  const other = teams.find(t => !t.managers.includes(cUid));
  const otherRoster = (await A.doc(`leagues/main/teams/${other.id}`).get()).data().roster;
  await go(C, `#/trade/${other.id}?get=${otherRoster[0]}`, '20-trade');

  // 5. Тур 1 прошёл: блокировка, статистика, публикация
  const now = new Date();
  const back = ((now.getUTCDay() + 1) % 7) || 7;
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - back);
  const end = Date.now() + 3600_000;
  await A.doc('leagues/main/gameweeks/1').update({ deadline: Timestamp.fromMillis(start), end: Timestamp.fromMillis(end) });
  await A.doc('leagues/main/gameweeks/2').update({ deadline: Timestamp.fromMillis(end) });
  for (const l of (await A.collection('leagues/main/lineups').where('gw', '==', 1).get()).docs) await l.ref.update({ deadline: Timestamp.fromMillis(start) });
  const res = await C.evaluate(async () => {
    const fb = await import('/app/fb.js');
    const iso = ms => new Date(ms).toISOString().slice(0, 10);
    await fb.call('syncPool', { from: iso(Date.now() - 20 * 86400_000), to: iso(Date.now() + 20 * 86400_000) });
    const a = await fb.call('runJobs');
    const b = await fb.call('runStats');
    return { a, b };
  });
  console.log('jobs:', JSON.stringify(res).slice(0, 300));
  await C.waitForTimeout(1500);
  await go(C, '#/tour', '21-tour-live');
  await go(C, '#/team', '22-team-live');
  const m = C.locator('a.match').first();
  if (await m.count()) { await m.click(); await settle(C); await shot(C, '23-match'); }
  await go(C, '#/players');
  await C.locator('a.item.player').first().click();
  await settle(C);
  await shot(C, '24-player-scores');
  await go(B, '#/tour', '25-player-tour');
  await go(B, '#/more', '26-player-more');
  await go(B, '#/team', '27-player-team');

  // 6. Перенос на другое устройство (как Safari → приложение на главном экране): комиссар с правами
  await go(C, '#/more');
  await C.click('[data-act="transfer"]');
  await C.waitForSelector('.sheet .code', { timeout: 30_000 });
  const tcode = (await C.locator('.sheet .code').innerText()).trim();
  await shot(C, '28-transfer-code');
  const N = await phone('новое устройство');
  await N.goto(SITE);
  await N.waitForSelector('#f-code', { timeout: 30_000 });
  await shot(N, '29-not-member');
  await N.fill('#f-code', tcode.toLowerCase());
  await N.click('#fc-go');
  await N.waitForSelector('#f-go', { timeout: 30_000 });
  await shot(N, '30-transfer-confirm');
  await N.click('#f-go');
  await N.waitForSelector('#tabs:not([hidden])', { timeout: 30_000 });
  await go(N, '#/admin', '31-new-device-admin');
  if (!(await N.locator('h1', { hasText: 'Админка' }).count())) errors.push('после переноса нет прав комиссара');
} catch (e) {
  errors.push('СБОЙ: ' + (e.stack || e.message));
} finally {
  await browser.close();
}
const real = errors.filter(e => !/Download the React|DevTools|favicon/.test(e));
console.log(real.length ? 'Ошибки:\n' + real.join('\n') : 'Ошибок нет');
process.exit(real.length ? 1 : 0);
