// Игроки: поиск по пулу пяти чемпионатов, карточка игрока с очками по турам,
// взять свободного агента / подать заявку, предложить обмен, правки комиссара.
import { S, player, club, pts, ownerOf, gwScores, gwFixtures } from '../store.js';
import { getOne } from '../fb.js';
import { esc, pos, emblem, teamName, clubShort, statusTag, act, fmtPts, when, sheet, closeSheet, toast, empty } from '../ui.js';
import { POSITIONS, POSITION_LABEL, COMPETITIONS } from '../../domain/settings.js';
import { rosterViolation } from '../../domain/draft.js';
import { txState } from './tx.js';
import { rerender } from '../main.js';

const st = { q: '', pos: '', comp: '', own: 'all', sort: 'pts', limit: 60, open: null };

export function render(r) {
  if (r.name === 'player') return card(r.rest[0]);
  const ql = st.q.toLowerCase();
  const list = [...S.pool.values()].filter(p => {
    if (p.status === 'left' && st.own !== 'mine') return false;
    if (st.pos && p.pos !== st.pos) return false;
    if (st.comp && p.comp !== st.comp) return false;
    if (ql && !p.name.toLowerCase().includes(ql) && !club(p.club).n.toLowerCase().includes(ql)) return false;
    const o = ownerOf(p.id);
    if (st.own === 'free' && o) return false;
    if (st.own === 'mine' && o?.id !== S.myTeam?.id) return false;
    if (st.own === 'taken' && !o) return false;
    return true;
  }).sort((a, b) => st.sort === 'name' ? a.name.localeCompare(b.name) : st.sort === 'rank' ? a.rank - b.rank : pts(b.id) - pts(a.id) || a.rank - b.rank);
  const tx = txState();
  return `<div class="page">
    <header class="top"><div><p class="eyebrow">${tx.label}</p><h1>Игроки</h1></div></header>
    <div class="filters">
      <input id="p-q" type="search" placeholder="Игрок или клуб" value="${esc(st.q)}" autocomplete="off">
      <div class="chips">${['', ...POSITIONS].map(p => `<button data-act="pos" data-v="${p}" class="${st.pos === p ? 'on' : ''}">${p ? POSITION_LABEL[p] : 'Все'}</button>`).join('')}</div>
      <div class="row gap">
        <select id="p-comp"><option value="">Все лиги</option>${COMPETITIONS.map(c => `<option value="${c.code}" ${st.comp === c.code ? 'selected' : ''}>${c.name}</option>`).join('')}</select>
        <select id="p-own">${[['all', 'Все'], ['free', 'Свободные'], ['mine', 'Мои'], ['taken', 'В командах']].map(([v, l]) => `<option value="${v}" ${st.own === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <select id="p-sort">${[['pts', 'По очкам'], ['rank', 'По рейтингу'], ['name', 'По имени']].map(([v, l]) => `<option value="${v}" ${st.sort === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
      </div>
    </div>
    <ul class="list">${list.slice(0, st.limit).map(row).join('') || '<li class="muted">Никого не нашли</li>'}</ul>
    ${list.length > st.limit ? `<button class="btn ghost wide" data-act="more">Показать ещё (${list.length - st.limit})</button>` : ''}
  </div>`;
}

function row(p) {
  const o = ownerOf(p.id);
  return `<li><a class="item player" href="#/player/${p.id}">
    <div class="grow"><b>${esc(p.name)}</b> ${statusTag(p)}<span class="muted small">${pos(p.pos)} ${esc(club(p.club).n)}</span></div>
    <span class="owner">${o ? emblem(o, 'sm') : '<span class="tag free">свободен</span>'}</span>
    <b class="pts">${fmtPts(pts(p.id))}</b></a></li>`;
}

// ───────── карточка игрока ─────────
function card(id) {
  const p = player(id);
  if (!p) return `<div class="page">${empty('Игрок не найден')}</div>`;
  const o = ownerOf(id);
  const scored = S.gameweeks.filter(g => g.status !== 'open');
  const rows = scored.map(g => ({ g, s: gwScores(g.n)[id] })).reverse();
  const mine = o && o.id === S.myTeam?.id;
  const tx = txState();
  const canAdd = !o && S.myTeam && !S.isGuest && tx.mode !== 'closed' && p.status !== 'left';
  const canTrade = o && !mine && S.myTeam && !S.isGuest && tx.tradesOpen;
  return `<div class="page">
    <header class="top"><div><p class="eyebrow">${pos(p.pos)} ${esc(club(p.club).n)} · ${esc(COMPETITIONS.find(c => c.code === p.comp)?.name || '')}</p><h1>${esc(p.name)}</h1></div>
      <div class="score-big">${fmtPts(pts(id))}<small>за сезон</small></div></header>
    <section class="card">
      <div class="row between"><span>${o ? `${teamName(o.id)}${mine ? ' <span class="tag accent">ваш</span>' : ''}` : '<span class="tag free">Свободный агент</span>'}</span>${statusTag(p)}</div>
      ${p.note ? `<p class="muted small">${esc(p.note)}</p>` : ''}
      <p class="muted small">Рейтинг для драфта: ${p.rank < 99999 ? p.rank : '—'}</p>
      <div class="row gap wrap">
        ${canAdd ? `<button class="btn" data-act="add" data-id="${id}">${tx.mode === 'claims' ? 'Подать заявку' : 'Взять в команду'}</button>` : ''}
        ${canTrade ? `<a class="btn ghost" href="#/trade/${o.id}?get=${id}">Предложить обмен</a>` : ''}
        ${S.isCommissioner ? `<button class="btn ghost small" data-act="transfer" data-id="${id}">Перевести (комиссар)</button><button class="btn ghost small" data-act="edit" data-id="${id}">Править статистику</button>` : ''}
      </div>
      ${!o && tx.mode === 'claims' ? `<p class="muted small">Сейчас период заявок: разбор ${when(tx.waiverRunAt)} по обратному порядку таблицы.</p>` : ''}
    </section>
    <section><h2>По турам</h2>${rows.length ? `<ul class="list">${rows.map(({ g, s }) => `<li class="item col">
      <button class="row between plain" data-act="open" data-n="${g.n}"><span>Тур ${g.n}</span><span class="muted small">${s ? `${s.m}′` : 'не играл'}</span><b>${fmtPts(s?.p || 0)}</b></button>
      ${st.open === g.n && s ? `<ul class="mini">${s.b.map(b => `<li><span>${esc(b.l)}${b.c > 1 ? ` ×${b.c}` : ''}</span><b>${b.p > 0 ? '+' : ''}${fmtPts(b.p)}</b></li>`).join('') || '<li class="muted">без событий</li>'}</ul>` : ''}
    </li>`).join('')}</ul>` : '<p class="muted">Очков пока нет.</p>'}</section>
  </div>`;
}

// ───────── взять игрока: выбор, кого отчислить ─────────
function addSheet(addId) {
  const add = player(addId);
  const roster = (S.myTeam.roster || []).map(player).filter(Boolean);
  const rp = x => ({ id: x.id, position: x.pos, clubId: x.club });
  const options = roster.filter(x => x.pos === add.pos).map(x => {
    const reason = rosterViolation([...roster.filter(y => y.id !== x.id).map(rp), rp(add)], S.settings);
    return `<li class="item"><div class="grow"><b>${esc(x.name)}</b> ${statusTag(x)}<span class="muted small">${clubShort(x.club)} · ${fmtPts(pts(x.id))} очк.${reason ? ` · ${esc(reason)}` : ''}</span></div>
      <button class="btn small ${reason ? 'off' : ''}" data-sa="drop" data-id="${x.id}" ${reason ? `data-reason="${esc(reason)}"` : ''}>Отчислить</button></li>`;
  }).join('');
  const tx = txState();
  sheet(`<h3>${tx.mode === 'claims' ? 'Заявка' : 'Взять'}: ${esc(add.name)} ${pos(add.pos)}</h3>
    <p class="muted small">Кого отчислить? Позиция должна совпадать, чтобы состав остался ${POSITIONS.map(x => S.settings.squad[x]).join('/')}.</p>
    <ul class="list">${options}</ul>`, {
    onAction: async (a, b) => {
      if (a !== 'drop') return;
      if (b.dataset.reason) return toast(b.dataset.reason, 'bad');
      const res = await act(b, 'addPlayer', { add: addId, drop: b.dataset.id });
      if (res) closeSheet();
    },
  });
}

function transferSheet(id) {
  const p = player(id);
  const o = ownerOf(id);
  sheet(`<h3>Перевести ${esc(p.name)}</h3><p class="muted small">Сейчас: ${o ? esc(o.name) : 'свободен'}. Перевод без проверок состава — используйте для исправления ошибок.</p>
    <label class="field">Куда<select id="tr-to"><option value="">В свободные агенты</option>${S.teams.filter(t => t.id !== o?.id).map(t => `<option value="${t.id}">${esc(t.emoji)} ${esc(t.name)}</option>`).join('')}</select></label>
    <label class="field">Причина<input id="tr-reason" placeholder="Обязательно для журнала"></label>
    <button class="btn wide" data-sa="go">Перевести</button>`, {
    onAction: async (a, b, root) => {
      const to = root.querySelector('#tr-to').value || null;
      const reason = root.querySelector('#tr-reason').value.trim();
      if (!reason) return toast('Укажите причину', 'bad');
      if (await act(b, 'transferPlayer', { playerId: id, toTeamId: to, reason }, 'Игрок переведён')) closeSheet();
    },
  });
}

const STAT_FIELDS = [['minutes', 'Минуты'], ['goals', 'Голы'], ['assists', 'Передачи'], ['conceded', 'Пропущено командой'], ['saves', 'Сейвы'], ['penaltySaved', 'Отбитые пенальти'], ['penaltyMissed', 'Незабитые пенальти'], ['yellow', 'ЖК'], ['red', 'КК'], ['ownGoals', 'Автоголы'], ['rating', 'Оценка']];

async function editSheet(id) {
  const p = player(id);
  const gws = S.gameweeks.filter(g => g.deadlineMs <= Date.now()).reverse();
  const fixtures = gws.flatMap(g => gwFixtures(g).filter(f => f.home === p.club || f.away === p.club).map(f => ({ f, g })));
  if (!fixtures.length) return toast('Нет матчей клуба в прошедших турах (или они ещё загружаются)', 'bad');
  const pickHtml = fixtures.map(({ f, g }) => `<option value="${f.id}">Тур ${g.n}: ${esc(club(f.home).s)} — ${esc(club(f.away).s)}, ${when(f.kickoff)}</option>`).join('');
  const el = sheet(`<h3>Статистика: ${esc(p.name)}</h3>
    <label class="field">Матч<select id="es-fx">${pickHtml}</select></label>
    <div id="es-form"><p class="muted">Загрузка…</p></div>`, {
    onAction: async (a, b, root) => {
      if (a !== 'save') return;
      const patch = {};
      for (const [k] of STAT_FIELDS) {
        const input = root.querySelector(`#es-${k}`);
        if (input.value !== input.dataset.orig) patch[k] = input.value === '' ? null : input.value;
      }
      const reason = root.querySelector('#es-reason').value.trim();
      if (!Object.keys(patch).length) return toast('Ничего не изменено', 'bad');
      if (await act(b, 'editStat', { fixtureId: root.querySelector('#es-fx').value, playerId: id, patch, reason }, 'Сохранено, тур пересчитан')) closeSheet();
    },
  });
  const load = async () => {
    const fid = el.querySelector('#es-fx').value;
    let d = null;
    try { d = await getOne(`stats/${fid}`); } catch (e) { toast(e.message, 'bad'); }
    const raw = d?.players?.[id] || {};
    const ov = d?.override?.[id] || {};
    el.querySelector('#es-form').innerHTML = `<p class="muted small">Пустое поле — значение из API. Изменённые поля помечены.</p>
      <div class="grid2">${STAT_FIELDS.map(([k, label]) => {
        const v = ov[k] ?? '';
        return `<label class="field ${k in ov ? 'changed' : ''}">${label}<input id="es-${k}" inputmode="decimal" value="${esc(v)}" data-orig="${esc(v)}" placeholder="${esc(raw[k] ?? '0')}"></label>`;
      }).join('')}</div>
      <label class="field">Причина правки<input id="es-reason" placeholder="Например, гол переписан"></label>
      <button class="btn wide" data-sa="save">Сохранить и пересчитать</button>`;
  };
  el.querySelector('#es-fx').addEventListener('change', load);
  load();
}

export function onAct(a, el) {
  switch (a) {
    case 'pos': st.pos = el.dataset.v; st.limit = 60; return rerender();
    case 'more': st.limit += 60; return rerender();
    case 'open': st.open = st.open === +el.dataset.n ? null : +el.dataset.n; return rerender();
    case 'add': return addSheet(el.dataset.id);
    case 'transfer': return transferSheet(el.dataset.id);
    case 'edit': return editSheet(el.dataset.id);
  }
}
export function onInput(el) { if (el.id === 'p-q') { st.q = el.value; st.limit = 60; rerender(); } }
export function onChange(el) {
  if (el.id === 'p-comp') st.comp = el.value;
  else if (el.id === 'p-own') st.own = el.value;
  else if (el.id === 'p-sort') st.sort = el.value;
  else return;
  st.limit = 60;
  rerender();
}
