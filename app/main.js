// Запуск приложения: вход, подписки на данные лиги, маршруты (#/draft, #/team …) и нижнее меню.
import * as fb from './fb.js';
import { S, connect, onChange } from './store.js';
import { esc } from './ui.js';
import * as start from './screens/start.js';
import * as draft from './screens/draft.js';
import * as tour from './screens/tour.js';
import * as teamScreen from './screens/team.js';
import * as players from './screens/players.js';
import * as league from './screens/league.js';
import * as tx from './screens/tx.js';
import * as more from './screens/more.js';
import * as admin from './screens/admin.js';

const $app = document.getElementById('app');
const $tabs = document.getElementById('tabs');

const ROUTES = {
  draft, tour, team: teamScreen, players, player: players, league, transactions: tx, trade: tx, more, admin,
};

function parseHash() {
  const [path, qs] = location.hash.replace(/^#\/?/, '').split('?');
  const [name = '', ...rest] = path.split('/').filter(Boolean).map(decodeURIComponent);
  return { name, rest, query: new URLSearchParams(qs || '') };
}

const inSeason = () => ['season', 'playoffs', 'finished'].includes(S.league?.status);
export const home = () => (inSeason() ? '#/tour' : '#/draft');

const ICON = {
  tour: '<path d="M4 5h16v14H4z"/><path d="M4 10h16M9 5v14"/>',
  team: '<path d="M8 3h8l4 4-3 2v12H7V9L4 7z"/>',
  players: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  league: '<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M17 6h3v2a3 3 0 0 1-3 3M7 6H4v2a3 3 0 0 0 3 3"/>',
  more: '<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>',
  draft: '<path d="M4 4h16v16H4z"/><path d="M4 9h16M4 14h16M9 4v16M14 4v16"/>',
};
function tabs(active) {
  const list = inSeason()
    ? [['tour', 'Тур'], ['team', 'Команда'], ['players', 'Игроки'], ['league', 'Лига'], ['more', 'Ещё']]
    : [['draft', 'Драфт'], ['players', 'Игроки'], ['league', 'Лига'], ['more', 'Ещё']];
  if (S.isGuest) {
    const allowed = ['tour', 'league', 'more', 'draft', 'players'];
    return list.filter(([k]) => allowed.includes(k)).map(x => tab(x, active)).join('');
  }
  return list.map(x => tab(x, active)).join('');
}
const badge = k => {
  if (k === 'more') {
    const incoming = S.trades.filter(t => (t.status === 'proposed' && t.to === S.myTeam?.id) || (t.status === 'voting' && t.from !== S.myTeam?.id && t.to !== S.myTeam?.id && !(S.myTeam?.id in (t.votes || {})))).length;
    const props = S.proposals.filter(p => p.status === 'open' && S.myTeam && !(S.myTeam.id in (p.approvals || {}))).length;
    return incoming + props;
  }
  return 0;
};
const tab = ([k, label], active) => {
  const b = S.isGuest ? 0 : badge(k);
  return `<a href="#/${k}" class="${active === k || (active === 'player' && k === 'players') || ((active === 'transactions' || active === 'trade' || active === 'admin') && k === 'more') ? 'on' : ''}">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[k]}</svg>
    <em>${label}</em>${b ? `<i class="dot">${b}</i>` : ''}</a>`;
};

let current = null;
let lastRouteKey = '';

function render() {
  const r = parseHash();
  if (!S.ready) return;
  if (!r.name) { location.replace(home()); return; }
  const screen = ROUTES[r.name];
  if (!screen) { location.replace(home()); return; }
  // сохранить фокус и позицию курсора при перерисовке
  const active = document.activeElement;
  const focusId = active && active.id && $app.contains(active) ? active.id : null;
  const sel = focusId && 'selectionStart' in active ? [active.selectionStart, active.selectionEnd] : null;
  const routeKey = location.hash;
  current = screen;
  $app.innerHTML = screen.render(r);
  $tabs.innerHTML = tabs(r.name);
  $tabs.hidden = false;
  if (routeKey !== lastRouteKey) { window.scrollTo(0, 0); lastRouteKey = routeKey; screen.mounted?.(r); }
  if (focusId) {
    const el = document.getElementById(focusId);
    if (el) { el.focus({ preventScroll: true }); if (sel) try { el.setSelectionRange(...sel); } catch {} }
  }
}

// события: экран получает клики по [data-act] и ввод в поля
$app.addEventListener('click', e => {
  const t = e.target.closest('[data-act]');
  if (t && current?.onAct) { e.preventDefault(); current.onAct(t.dataset.act, t, e); }
});
$app.addEventListener('input', e => current?.onInput?.(e.target, e));
$app.addEventListener('change', e => current?.onChange?.(e.target, e));
$app.addEventListener('submit', e => { e.preventDefault(); current?.onSubmit?.(e.target, e); });

// раз в секунду — таймеры (драфт, дедлайн)
setInterval(() => current?.everySecond?.(), 1000);

export const rerender = () => render();

async function boot() {
  if (!fb.configured) { $app.innerHTML = start.notConfigured(); return; }
  try {
    await fb.start();
  } catch (e) {
    $app.innerHTML = `<div class="page"><h1>Нет связи</h1><p class="muted">${esc(e.message)}</p><button class="btn" onclick="location.reload()">Повторить</button></div>`;
    return;
  }
  let status;
  try { status = await fb.call('status'); }
  catch (e) {
    $app.innerHTML = `<div class="page"><h1>Нет связи с сервером</h1><p class="muted">${esc(e.message)}</p><button class="btn" onclick="location.reload()">Повторить</button></div>`;
    return;
  }
  const r = parseHash();
  if (!status.member) {
    start.show($app, { status, code: r.name === 'join' ? r.rest[0] : null });
    return;
  }
  if (r.name === 'join') location.replace('#/');
  onChange(render);
  window.addEventListener('hashchange', render);
  await connect();
}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
boot();
