// Драфт: лобби (приглашения, жребий, старт), комната с таймером, доска пиков, составы.
import { S, team, player, club, pts } from '../store.js';
import { setOne } from '../fb.js';
import { esc, pos, emblem, teamName, clubShort, statusTag, act, left, when, inviteSheet, beep, buzz, toast, plural, fmtPts, empty, confirmSheet } from '../ui.js';
import { call } from '../fb.js';
import { POSITIONS, POSITION_LABEL, POSITION_NAME, COMPETITIONS, squadSize } from '../../domain/settings.js';
import { addBlockReason, snakeTeamIndex, pickRound, positionCounts } from '../../domain/draft.js';
import { rerender } from '../main.js';

const st = { tab: 'players', q: '', pos: '', comp: '', limit: 60, squadTeam: null, lastBeep: 0, tickAsked: 0 };

const onClock = d => (d && d.order?.length && d.pickNo ? d.order[snakeTeamIndex(d.pickNo, d.order.length)] : null);
const myRoster = () => (S.myTeam?.roster || []).map(player).filter(Boolean).map(p => ({ id: p.id, position: p.pos, clubId: p.club }));

export function render() {
  const d = S.draft || { status: 'lobby', order: [], picks: [] };
  if (d.status === 'lobby') return lobby(d);
  return room(d);
}

// ───────── лобби ─────────
function lobby(d) {
  const L = S.league;
  const s = S.settings.draft;
  const ordered = d.order?.length ? d.order.map(team).filter(Boolean) : null;
  const ready = S.teams.length >= 4;
  const invite = S.isCommissioner && S.league.status === 'setup' && S.teams.length < 6
    ? '<button class="btn" data-act="invite">＋ Пригласить команду</button>' : '';
  return `<div class="page">
    <header class="top"><div><p class="eyebrow">${esc(L.name)}</p><h1>Драфт</h1></div></header>
    <section class="card hero">
      <p class="eyebrow">${s.mode === 'live' ? 'Живой драфт' : 'Медленный драфт'} · змейка · ${squadSize(S.settings)} ${plural(squadSize(S.settings), 'раунд', 'раунда', 'раундов')}</p>
      <h2>${s.scheduledAt ? `Старт ${when(Date.parse(s.scheduledAt))}` : 'Время старта не назначено'}</h2>
      <p class="muted">На ход ${s.mode === 'live' ? `${s.liveSeconds} сек` : `${Math.round(s.slowSeconds / 3600)} ч${s.nightPause.enabled ? `, ночью (${s.nightPause.start}–${s.nightPause.end}) таймер стоит` : ''}`}. Не успели — сработает автовыбор: первый доступный из вашего списка пожеланий, иначе лучший по рейтингу.</p>
      ${S.isCommissioner ? `<div class="stack">
        <label class="field">Назначить старт<input type="datetime-local" id="d-at" value="${s.scheduledAt ? toLocalInput(Date.parse(s.scheduledAt)) : ''}"></label>
        <div class="row gap wrap"><button class="btn ghost" data-act="schedule">Сохранить время</button>
        <button class="btn ghost" data-act="draw">${ordered ? 'Перетянуть жребий' : 'Провести жребий'}</button>
        <button class="btn" data-act="start" ${ready && ordered ? '' : 'disabled'}>Начать драфт</button></div>
        ${!ready ? `<p class="muted small">Нужно минимум 4 команды (сейчас ${S.teams.length}).</p>` : !ordered ? '<p class="muted small">Сначала проведите жребий порядка.</p>' : ''}
        ${S.pool.size < 500 ? '<p class="warn small">Пул игроков ещё не загружен: «Ещё → Админка → Загрузить игроков».</p>' : ''}
      </div>` : ''}
    </section>
    <section>
      <div class="row between"><h2>Команды · ${S.teams.length}/6</h2>${invite}</div>
      <ol class="list">${(ordered || S.teams).map((t, i) => `<li class="item">${ordered ? `<b class="num">${i + 1}</b>` : ''}${emblem(t)}<div class="grow"><b>${esc(t.name)}</b><span class="muted small">${esc((t.managers || []).map(uidName).join(', '))}</span></div>${t.id === S.myTeam?.id ? '<span class="tag accent">вы</span>' : ''}</li>`).join('')}</ol>
      ${ordered ? '<p class="muted small">Порядок первого раунда; дальше — змейкой (2-й раунд в обратном порядке).</p>' : ''}
    </section>
    ${S.myTeam ? `<section>${tabsBar(['players', 'wishlist'])}${st.tab === 'wishlist' ? wishlistView() : playersView(d, false)}</section>` : ''}
  </div>`;
}
const uidName = uid => S.members.find(m => m.uid === uid)?.name || '…';
const toLocalInput = msValue => {
  const dt = new Date(msValue);
  return new Date(dt.getTime() - dt.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};

// ───────── комната ─────────
function room(d) {
  const clock = onClock(d);
  const mine = clock && clock === S.myTeam?.id;
  const n = d.order.length;
  const done = d.status === 'done';
  if (mine && d.status === 'live' && st.lastBeep !== d.pickNo) { st.lastBeep = d.pickNo; beep(); setTimeout(() => beep(1175), 200); buzz([120, 60, 120]); }
  const nextUp = done ? [] : [1, 2, 3].map(k => d.pickNo + k).filter(p => p <= d.total).map(p => d.order[snakeTeamIndex(p, n)]);
  const tabList = done ? ['board', 'squads'] : S.myTeam ? ['players', 'wishlist', 'board', 'squads'] : ['players', 'board', 'squads'];
  if (!tabList.includes(st.tab)) st.tab = tabList[0];
  return `<div class="page">
    <header class="top"><div><p class="eyebrow">${esc(S.league.name)}</p><h1>Драфт</h1></div>
      ${done ? '' : `<span class="tag ${d.status === 'paused' ? 'warn' : 'live'}">${d.status === 'paused' ? 'пауза' : '● идёт'}</span>`}</header>
    ${done ? `<section class="card hero"><h2>Драфт завершён 🎉</h2><p class="muted">Календарь сезона готов. Выставьте состав на первый тур.</p><a class="btn" href="#/team">Мой состав</a></section>`
    : `<section class="card hero clock ${mine ? 'my-turn' : ''}">
      <p class="eyebrow">Пик ${d.pickNo} из ${d.total} · раунд ${pickRound(d.pickNo, n)}</p>
      <div class="row between"><h2>${mine ? 'Ваш ход!' : teamName(clock)}</h2>
        <b class="timer" id="clock">${d.status === 'paused' ? '⏸' : d.deadline ? left(d.deadline) : ''}</b></div>
      ${d.status === 'paused' ? '<p class="warn">Комиссар поставил драфт на паузу.</p>' : mine ? '<p class="muted">Выберите игрока во вкладке «Игроки» или из своего списка.</p>' : ''}
      ${nextUp.length ? `<p class="muted small">Дальше: ${nextUp.map(id => (id === S.myTeam?.id ? '<b>вы</b>' : esc(team(id)?.name || '?'))).join(' → ')}</p>` : ''}
      ${S.isCommissioner ? `<div class="row gap wrap">${d.status === 'paused' ? '<button class="btn small" data-act="resume">Продолжить</button>' : '<button class="btn ghost small" data-act="pause">Пауза</button>'}
        <button class="btn ghost small" data-act="undo" ${d.picks.length ? '' : 'disabled'}>Отменить последний пик</button></div>` : ''}
    </section>`}
    ${lastPicks(d)}
    ${tabsBar(tabList)}
    ${st.tab === 'players' ? playersView(d, mine && d.status === 'live') : st.tab === 'wishlist' ? wishlistView() : st.tab === 'board' ? boardView(d) : squadsView()}
  </div>`;
}

function lastPicks(d) {
  const last = d.picks.slice(-3).reverse();
  if (!last.length) return '';
  return `<div class="ticker">${last.map(p => {
    const pl = player(p.p);
    return `<span>${p.n}. ${emblem(team(p.t), 'sm')} <b>${esc(pl?.name || '?')}</b> ${pl ? pos(pl.pos) : ''}${p.auto ? ' <i class="muted">авто</i>' : ''}</span>`;
  }).join('')}</div>`;
}

const TAB_LABEL = { players: 'Игроки', wishlist: 'Пожелания', board: 'Доска', squads: 'Составы' };
const tabsBar = list => `<div class="tabs">${list.map(t => `<button data-act="tab" data-tab="${t}" class="${st.tab === t ? 'on' : ''}">${TAB_LABEL[t]}${t === 'wishlist' && S.wishlist.length ? ` · ${S.wishlist.length}` : ''}</button>`).join('')}</div>`;

function playersView(d, canPick) {
  const picked = new Set((d.picks || []).map(p => p.p));
  const ql = st.q.toLowerCase();
  const list = [...S.pool.values()]
    .filter(p => !picked.has(p.id) && p.status !== 'left' && (!st.pos || p.pos === st.pos) && (!st.comp || p.comp === st.comp) && (!ql || p.name.toLowerCase().includes(ql) || club(p.club).n.toLowerCase().includes(ql)))
    .sort((a, b) => a.rank - b.rank || pts(b.id) - pts(a.id) || a.name.localeCompare(b.name));
  const roster = myRoster();
  const counts = positionCounts(roster);
  const need = S.myTeam ? `<p class="muted small">Ваш состав: ${POSITIONS.map(p => `${POSITION_LABEL[p]} ${counts[p]}/${S.settings.squad[p]}`).join(' · ')}</p>` : '';
  const rows = list.slice(0, st.limit).map(p => {
    const reason = S.myTeam ? addBlockReason(roster, { id: p.id, position: p.pos, clubId: p.club }, S.settings) : 'Нет команды';
    const starred = S.wishlist.includes(p.id);
    return `<li class="item player">
      <span class="rank">${p.rank < 99999 ? p.rank : '—'}</span>
      <div class="grow"><b>${esc(p.name)}</b> ${statusTag(p)}<span class="muted small">${pos(p.pos)} ${clubShort(p.club)}${pts(p.id) ? ` · ${fmtPts(pts(p.id))} очк.` : ''}</span></div>
      ${S.myTeam ? `<button class="icon ${starred ? 'on' : ''}" data-act="star" data-id="${p.id}" aria-label="В список пожеланий">${starred ? '★' : '☆'}</button>` : ''}
      ${canPick ? `<button class="btn small ${reason ? 'off' : ''}" data-act="pick" data-id="${p.id}" ${reason ? `data-reason="${esc(reason)}" aria-disabled="true"` : ''}>Выбрать</button>` : ''}
    </li>`;
  }).join('');
  return `${need}${filters()}
    <ul class="list">${rows || '<li class="muted">Никого не нашли</li>'}</ul>
    ${list.length > st.limit ? `<button class="btn ghost wide" data-act="more">Показать ещё (${list.length - st.limit})</button>` : ''}`;
}

function filters() {
  return `<div class="filters">
    <input id="d-q" type="search" placeholder="Игрок или клуб" value="${esc(st.q)}" autocomplete="off">
    <div class="chips">${['', ...POSITIONS].map(p => `<button data-act="pos" data-v="${p}" class="${st.pos === p ? 'on' : ''}">${p ? POSITION_LABEL[p] : 'Все'}</button>`).join('')}</div>
    <select id="d-comp"><option value="">Все чемпионаты</option>${COMPETITIONS.map(c => `<option value="${c.code}" ${st.comp === c.code ? 'selected' : ''}>${c.name}</option>`).join('')}</select>
  </div>`;
}

function wishlistView() {
  const picked = new Set((S.draft?.picks || []).map(p => p.p));
  const ids = S.wishlist;
  if (!ids.length) return empty('Список пожеланий пуст. Отмечайте игроков звёздочкой ☆ — при автовыборе возьмётся первый доступный из списка.');
  return `<p class="muted small">Порядок важен: автовыбор берёт первого доступного.</p><ol class="list">${ids.map((id, i) => {
    const p = player(id);
    return `<li class="item ${picked.has(id) ? 'gone' : ''}"><b class="num">${i + 1}</b><div class="grow"><b>${esc(p?.name || id)}</b><span class="muted small">${p ? pos(p.pos) + ' ' + clubShort(p.club) : ''}${picked.has(id) ? ' · уже выбран' : ''}</span></div>
      <button class="icon" data-act="wl-up" data-i="${i}" ${i ? '' : 'disabled'} aria-label="Выше">↑</button>
      <button class="icon" data-act="wl-down" data-i="${i}" ${i < ids.length - 1 ? '' : 'disabled'} aria-label="Ниже">↓</button>
      <button class="icon" data-act="star" data-id="${id}" aria-label="Убрать">✕</button></li>`;
  }).join('')}</ol>`;
}

function boardView(d) {
  const n = d.order.length;
  const rounds = Math.ceil((d.total || 0) / n);
  const byNo = new Map(d.picks.map(p => [p.n, p]));
  let rows = '';
  for (let r = 1; r <= rounds; r++) {
    const cells = d.order.map((tid, i) => {
      const pickNo = r % 2 === 1 ? (r - 1) * n + i + 1 : (r - 1) * n + (n - i);
      const p = byNo.get(pickNo);
      const pl = p && player(p.p);
      const now = pickNo === d.pickNo && d.status !== 'done';
      return `<td class="${now ? 'now' : ''} ${pl ? 'pos-bg-' + pl.pos : ''}">${pl ? `<b>${esc(shortName(pl.name))}</b><small>${POSITION_LABEL[pl.pos]} ${clubShort(pl.club)}</small>` : `<small>${pickNo}</small>`}</td>`;
    }).join('');
    rows += `<tr><th>${r}</th>${cells}</tr>`;
  }
  return `<div class="board-wrap"><table class="board"><thead><tr><th></th>${d.order.map(id => `<th>${emblem(team(id), 'sm')}<small>${esc(team(id)?.name || '')}</small></th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`;
}
const shortName = n => { const parts = n.split(' '); return parts.length > 1 ? `${parts[0][0]}. ${parts.slice(1).join(' ')}` : n; };

function squadsView() {
  const tid = st.squadTeam || S.myTeam?.id || S.teams[0]?.id;
  const t = team(tid);
  if (!t) return '';
  const roster = (t.roster || []).map(player).filter(Boolean);
  return `<div class="chips scroll">${S.teams.map(x => `<button data-act="squad" data-id="${x.id}" class="${x.id === tid ? 'on' : ''}">${x.emoji} ${esc(x.name)}</button>`).join('')}</div>
    ${POSITIONS.map(p => {
      const list = roster.filter(x => x.pos === p);
      return `<h3 class="sub">${POSITION_NAME[p]} <span class="muted">${list.length}/${S.settings.squad[p]}</span></h3>
      <ul class="list">${list.map(x => `<li class="item"><div class="grow"><b>${esc(x.name)}</b> ${statusTag(x)}<span class="muted small">${clubShort(x.club)}</span></div></li>`).join('') || '<li class="muted small">—</li>'}</ul>`;
    }).join('')}`;
}

// ───────── действия ─────────
async function saveWishlist(ids) {
  try { await setOne(`leagues/main/wishlists/${S.myTeam.id}`, { ids }); }
  catch (e) { toast('Не удалось сохранить список: ' + e.message, 'bad'); }
}

export async function onAct(a, el) {
  const d = S.draft;
  switch (a) {
    case 'tab': st.tab = el.dataset.tab; st.limit = 60; return rerender();
    case 'pos': st.pos = el.dataset.v; st.limit = 60; return rerender();
    case 'more': st.limit += 60; return rerender();
    case 'squad': st.squadTeam = el.dataset.id; return rerender();
    case 'star': {
      const id = el.dataset.id;
      const ids = S.wishlist.includes(id) ? S.wishlist.filter(x => x !== id) : [...S.wishlist, id];
      S.wishlist = ids; rerender();
      return saveWishlist(ids);
    }
    case 'wl-up': case 'wl-down': {
      const i = +el.dataset.i, j = a === 'wl-up' ? i - 1 : i + 1;
      const ids = [...S.wishlist];
      [ids[i], ids[j]] = [ids[j], ids[i]];
      S.wishlist = ids; rerender();
      return saveWishlist(ids);
    }
    case 'pick': {
      if (el.dataset.reason) return toast(el.dataset.reason, 'bad');
      const p = player(el.dataset.id);
      return act(el, 'pick', { playerId: el.dataset.id, pickNo: d.pickNo }, `Выбран: ${p?.name}`);
    }
    case 'invite': {
      const res = await act(el, 'createInvite', {});
      if (res?.code) inviteSheet(res.code, `Приглашение в драфт-лигу «${S.league.name}»`, 'Код одноразовый: отправьте его одному другу.');
      return;
    }
    case 'draw': return act(el, 'drawOrder', {}, 'Жребий проведён');
    case 'schedule': {
      const v = document.getElementById('d-at')?.value;
      return act(el, 'scheduleDraft', { at: v ? new Date(v).toISOString() : null }, v ? 'Время старта сохранено' : 'Время старта снято');
    }
    case 'start': return act(el, 'startDraft', {}, 'Драфт начался!');
    case 'pause': return act(el, 'pauseDraft', {}, 'Пауза');
    case 'resume': return act(el, 'resumeDraft', {}, 'Продолжаем');
    case 'undo': {
      if (await confirmSheet('Отменить последний пик?', 'Игрок вернётся в пул, драфт встанет на паузу.', 'Отменить пик')) act(el, 'undoPick', {}, 'Пик отменён');
      return;
    }
  }
}

export function onInput(el) {
  if (el.id === 'd-q') { st.q = el.value; st.limit = 60; rerender(); }
}
export function onChange(el) {
  if (el.id === 'd-comp') { st.comp = el.value; st.limit = 60; rerender(); }
}

export function everySecond() {
  const d = S.draft;
  if (!d || d.status !== 'live' || !d.deadline) return;
  const el = document.getElementById('clock');
  if (el) {
    el.textContent = left(d.deadline);
    el.classList.toggle('hurry', d.deadline - Date.now() < 15_000);
  }
  // время вышло — попросить сервер сделать автовыбор (не ждать минутную задачу)
  if (d.deadline < Date.now() - 1500 && st.tickAsked !== d.pickNo && !S.isGuest) {
    st.tickAsked = d.pickNo;
    call('draftTick').catch(() => {});
  }
}
