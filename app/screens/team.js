// Состав на тур: схема, старт, скамейка (порядок важен для автозамен), капитан и вице.
// Нажмите на игрока, затем на другого — они поменяются местами.
import { S, team, player, club, gwScores, opponentOf, teamLineup, currentAndNext } from '../store.js';
import { esc, pos, emblem, teamName, statusTag, act, left, when, fmtPts, toast, empty } from '../ui.js';
import { POSITION_LABEL } from '../../domain/settings.js';
import { defaultLineup, formationOf, repairLineup, validateLineup } from '../../domain/lineup.js';
import { rerender } from '../main.js';

const st = { key: '', lineup: null, dirty: false, sel: null, other: null };

const entries = t => (t.roster || []).map(id => { const p = player(id); return { id, position: p?.pos || 'MID', rank: p?.rank ?? 99999 }; });
const fromDoc = x => x && { formation: x.formation, starters: x.starters, bench: x.bench, captainId: x.captain ?? null, viceId: x.vice ?? null };

/** Тот же порядок, что на сервере: сохранённый → перенос прошлого → по умолчанию. */
function effective(t, gw, own) {
  const roster = entries(t);
  if (own) return own.locked ? fromDoc(own) : repairLineup(fromDoc(own), roster, S.settings);
  if (t.id === S.myTeam?.id) {
    const prev = [...S.myLineups.values()].filter(x => x.gw < gw.n).sort((a, b) => b.gw - a.gw)[0];
    return repairLineup(fromDoc(prev), roster, S.settings);
  }
  return defaultLineup(roster, S.settings);
}

function pickGw(r) {
  const n = Number(r.query.get('gw'));
  if (n) return S.gameweeks.find(g => g.n === n);
  const { next, current } = currentAndNext();
  if (current && current.status === 'live') return current;
  return next || current;
}

export function render(r) {
  const tid = r.rest[0] && S.isCommissioner ? r.rest[0] : S.myTeam?.id;
  const t = team(tid);
  if (!t) return `<div class="page">${empty('У вас нет команды в этой лиге.')}</div>`;
  if (!S.gameweeks.length) return `<div class="page"><h1>Состав</h1>${empty('Календарь появится после драфта.', '<a class="btn" href="#/draft">К драфту</a>')}</div>`;
  const gw = pickGw(r);
  const isMine = t.id === S.myTeam?.id;
  const own = isMine ? S.myLineups.get(gw.n) : st.other?.key === `${gw.n}_${t.id}` ? st.other.doc : undefined;
  if (!isMine && own === undefined) {
    teamLineup(t.id, gw.n).then(doc => { st.other = { key: `${gw.n}_${t.id}`, doc }; rerender(); });
  }
  const key = `${t.id}:${gw.n}`;
  if (st.key !== key || !st.dirty) {
    const base = effective(t, gw, own);
    if (st.key !== key) st.sel = null;
    st.key = key;
    st.lineup = base ? structuredClone(base) : null;
    st.dirty = false;
  }
  const L = st.lineup;
  const locked = gw.deadlineMs <= Date.now() && !(S.isCommissioner && !isMine);
  const posMap = new Map(entries(t).map(e => [e.id, e.position]));
  const err = L ? validateLineup(L, posMap, S.settings) : 'Состав не собран';
  const scores = gw.status !== 'open' ? gwScores(gw.n) : null;
  const final = own?.final?.applied ? own.final : null;
  const subsIn = new Set((final?.subs || []).map(s => s.in));
  const subsOut = new Set((final?.subs || []).map(s => s.out));
  const total = own?.total ?? gw.teamScores?.[t.id];
  const nav = gwNav(gw, t, isMine);
  st.deadlineMs = locked ? null : gw.deadlineMs;

  return `<div class="page">
    <header class="top"><div><p class="eyebrow">${emblem(t, 'sm')} ${esc(t.name)}${isMine ? '' : ' · правка комиссаром'}</p><h1>Тур ${gw.n}${gw.playoff ? ' · плей-офф' : ''}</h1></div>
      ${scores && total != null ? `<div class="score-big">${fmtPts(total)}<small>очков</small></div>` : ''}</header>
    ${nav}
    <p class="muted small">${locked ? `Дедлайн прошёл ${when(gw.deadlineMs)} — состав зафиксирован.` : `Дедлайн ${when(gw.deadlineMs)} · осталось <b id="dl">${left(gw.deadlineMs)}</b>`}
      ${!own && !locked ? ' · состав перенесён с прошлого тура, сохраните при изменениях' : ''}</p>
    ${L ? pitch(L, { locked, scores, subsIn, subsOut, gw, final }) : empty('Не удалось собрать состав.')}
    ${!locked && L ? `<div class="savebar ${st.dirty ? 'show' : ''}">
      <span class="${err ? 'error' : 'muted'} small">${err ? esc(err) : `Схема ${L.formation}`}</span>
      <button class="btn" data-act="save" ${err || !st.dirty ? 'disabled' : ''}>Сохранить</button></div>` : ''}
    ${!locked && st.sel ? actionBar() : ''}
  </div>`;
}

function opponentLine(gw, t) {
  const m = S.schedule.find(x => x.gw === gw.n && (x.a === t.id || x.b === t.id));
  if (!m) return '<span class="muted">нет матча</span>';
  return `<span class="muted">против</span> ${teamName(m.a === t.id ? m.b : m.a)}`;
}

function gwNav(gw, t, isMine) {
  const prev = S.gameweeks.find(g => g.n === gw.n - 1);
  const next = S.gameweeks.find(g => g.n === gw.n + 1);
  const base = isMine ? '#/team' : `#/team/${t.id}`;
  return `<div class="row between gwnav">
    ${prev ? `<a class="btn ghost small" href="${base}?gw=${prev.n}">← ${prev.n}</a>` : '<span></span>'}
    <span class="small">${opponentLine(gw, t)}</span>
    ${next ? `<a class="btn ghost small" href="${base}?gw=${next.n}">${next.n} →</a>` : '<span></span>'}
  </div>`;
}

function chip(id, L, o, benchNo = 0) {
  const p = player(id);
  if (!p) return '';
  const sc = o.scores?.[id];
  const tag = id === (o.final?.captain) ? 'x' + S.settings.scoring.captainMultiplier : id === L.captainId ? 'C' : id === L.viceId ? 'V' : '';
  const opp = opponentOf(p.club, o.gw);
  const cls = ['chip-p', st.sel === id ? 'sel' : '', o.subsIn.has(id) ? 'sub-in' : '', o.subsOut.has(id) ? 'sub-out' : '', p.status !== 'active' ? 'warn' : ''].join(' ');
  return `<button class="${cls}" data-act="tap" data-id="${id}">
    ${tag ? `<i class="cap">${tag}</i>` : ''}${benchNo ? `<i class="benchno">${benchNo}</i>` : ''}
    <span class="shirt pos-bg-${p.pos}">${POSITION_LABEL[p.pos]}</span>
    <b>${esc(short(p.name))}</b>
    <small>${o.scores ? (sc ? `${fmtPts(sc.p)} очк.` : '0 · не играл') : esc(opp || 'нет матча')}</small>
  </button>`;
}
const short = n => { const parts = n.split(' '); return parts.length > 1 ? parts.slice(1).join(' ') : n; };

function pitch(L, o) {
  const rows = ['FWD', 'MID', 'DEF', 'GK'].map(ps => L.starters.filter(id => player(id)?.pos === ps));
  return `<div class="pitch">${rows.map(r => `<div class="prow">${r.map(id => chip(id, L, o)).join('')}</div>`).join('')}</div>
    <h3 class="sub">Скамейка <span class="muted small">— по порядку выхода на автозамену</span></h3>
    <div class="bench">${L.bench.map((id, i) => chip(id, L, o, i + 1)).join('')}</div>
    ${o.final?.subs?.length ? `<p class="muted small">Автозамены: ${o.final.subs.map(s => `${esc(player(s.out)?.name)} → ${esc(player(s.in)?.name)}`).join(', ')}</p>` : ''}`;
}

function actionBar() {
  const p = player(st.sel);
  const starter = st.lineup.starters.includes(st.sel);
  return `<div class="actionbar"><div class="grow"><b>${esc(p?.name)}</b> ${pos(p?.pos)} ${statusTag(p)}<span class="muted small">Нажмите на другого игрока, чтобы поменять местами</span></div>
    <div class="row gap wrap">
      ${starter ? `<button class="btn small" data-act="cap">Капитан</button><button class="btn ghost small" data-act="vice">Вице</button>` : ''}
      <a class="btn ghost small" href="#/player/${st.sel}">Карточка</a>
      <button class="btn ghost small" data-act="unsel">✕</button></div></div>`;
}

export async function onAct(a, el) {
  const L = st.lineup;
  if (a === 'tap') {
    const id = el.dataset.id;
    const gwLocked = el.closest('.page').querySelector('[data-act="save"]') == null;
    if (gwLocked) { location.hash = `#/player/${id}`; return; }
    if (!st.sel || st.sel === id) { st.sel = st.sel === id ? null : id; return rerender(); }
    swap(L, st.sel, id);
    st.sel = null;
    st.dirty = true;
    return rerender();
  }
  if (a === 'unsel') { st.sel = null; return rerender(); }
  if (a === 'cap' || a === 'vice') {
    if (a === 'cap') { if (L.viceId === st.sel) L.viceId = L.captainId; L.captainId = st.sel; }
    else { if (L.captainId === st.sel) L.captainId = L.viceId; L.viceId = st.sel; }
    st.dirty = true; st.sel = null;
    return rerender();
  }
  if (a === 'save') {
    const [tid, n] = st.key.split(':');
    const args = { gw: Number(n), lineup: L };
    if (tid !== S.myTeam?.id) args.teamId = tid;
    const ok = await act(el, 'saveLineup', args, 'Состав сохранён');
    if (ok) { st.dirty = false; if (tid !== S.myTeam?.id) st.other = null; rerender(); }
  }
}

/** Меняет двух игроков местами: старт ↔ скамейка, или порядок на скамейке. */
function swap(L, a, b) {
  const sa = L.starters.indexOf(a), sb = L.starters.indexOf(b);
  const ba = L.bench.indexOf(a), bb = L.bench.indexOf(b);
  if (sa >= 0 && sb >= 0) return; // оба в старте — ничего не меняется
  if (ba >= 0 && bb >= 0) { [L.bench[ba], L.bench[bb]] = [L.bench[bb], L.bench[ba]]; return; }
  const [s, bIdx, inId, outId] = sa >= 0 ? [sa, bb, b, a] : [sb, ba, a, b];
  L.starters[s] = inId;
  L.bench[bIdx] = outId;
  if (L.captainId === outId) L.captainId = inId;
  if (L.viceId === outId) L.viceId = inId;
  L.formation = formationOf(L.starters.map(id => player(id)?.pos || 'MID'));
  if (!S.settings.formations.includes(L.formation)) toast(`Схема ${L.formation} не разрешена`, 'bad');
}

export function everySecond() {
  const el = document.getElementById('dl');
  if (el && st.deadlineMs) el.textContent = left(st.deadlineMs);
}
export function mounted() { st.dirty = false; st.sel = null; }
