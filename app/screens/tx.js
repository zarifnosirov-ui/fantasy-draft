// Сделки: заявки (waivers), свободные агенты, обмены с голосованием лиги.
import { S, team, player, club, pts, currentAndNext } from '../store.js';
import { esc, pos, teamName, clubShort, statusTag, act, fmtPts, when, left, empty, confirmSheet, promptSheet } from '../ui.js';
import { POSITIONS } from '../../domain/settings.js';
import { nextWeekly } from '../../domain/time.js';
import { transactionMode, validateTrade } from '../../domain/transactions.js';
import { rerender } from '../main.js';

/** То же, что на сервере (functions/lib/tx.js): какие сделки доступны сейчас. */
export function txState() {
  const gws = S.gameweeks;
  const { current } = currentAndNext();
  const s = S.settings;
  if (!['season', 'playoffs'].includes(S.league?.status) || !gws.length) return { mode: 'closed', tradesOpen: false, label: S.league?.status === 'finished' ? 'Сезон завершён' : 'Сделки откроются после драфта' };
  const mode = transactionMode(!!current, !!current?.waiversAt);
  const waiverRunAt = current && !current.waiversAt ? nextWeekly(new Date(current.deadlineMs), s.waivers.weekday, s.waivers.time, S.tz).getTime() : null;
  const tdl = gws.find(g => g.n === s.tradeDeadlineGameweek);
  const tradesOpen = S.league.status === 'season' && !(tdl && tdl.deadlineMs <= Date.now());
  const label = mode === 'claims' ? `Период заявок · разбор ${when(waiverRunAt)}` : 'Свободные агенты — сразу, кто первый';
  return { mode, waiverRunAt, tradesOpen, current, label, tradeDeadline: tdl?.deadlineMs };
}

const TRADE_STATUS = { proposed: 'ждёт ответа', voting: 'голосование', executed: 'состоялся', rejected: 'отклонён', cancelled: 'отменён', vetoed: 'отменён лигой', failed: 'не исполнен' };
const names = ids => ids.map(id => esc(player(id)?.name || '?')).join(', ');

export function render(r) {
  if (r.name === 'trade') return builder(r);
  const tx = txState();
  const myId = S.myTeam?.id;
  const active = S.trades.filter(t => t.status === 'proposed' || t.status === 'voting');
  const history = S.trades.filter(t => !['proposed', 'voting'].includes(t.status)).slice(0, 20);
  return `<div class="page">
    <header class="top"><div><p class="eyebrow">${esc(tx.label)}</p><h1>Сделки</h1></div></header>
    <section class="card">
      <p>${tx.mode === 'claims' ? `Сейчас <b>период заявок</b>: подайте заявку «беру — отчисляю» в карточке игрока. Заявки видите только вы. Разбор — ${when(tx.waiverRunAt)} по обратному порядку таблицы, затем открываются свободные агенты.`
        : tx.mode === 'free' ? 'Сейчас можно брать <b>свободных агентов сразу</b> — до дедлайна тура. После дедлайна снова начнётся период заявок.'
        : esc(tx.label)}</p>
      ${tx.mode !== 'closed' && !S.isGuest ? '<a class="btn ghost small" href="#/players">Найти игрока</a>' : ''}
      ${tx.tradesOpen && !S.isGuest && myId ? ' <a class="btn small" href="#/trade">Предложить обмен</a>' : ''}
      ${S.league.status === 'season' && !tx.tradesOpen ? '<p class="muted small">Окно обменов закрыто (дедлайн обменов прошёл).</p>' : tx.tradeDeadline ? `<p class="muted small">Обмены — до дедлайна ${S.settings.tradeDeadlineGameweek}-го тура (${when(tx.tradeDeadline)}).</p>` : ''}
    </section>
    ${S.claimsMine.length ? `<section><h2>Мои заявки</h2><p class="muted small">Порядок — ваш приоритет: в каждом проходе разбора выполняется первая возможная.</p>
      <ol class="list">${S.claimsMine.map((c, i) => `<li class="item"><b class="num">${i + 1}</b><div class="grow"><b>+ ${esc(player(c.add)?.name)}</b> ${pos(player(c.add)?.pos)}<span class="muted small">− ${esc(player(c.drop)?.name)}</span></div>
        <button class="icon" data-act="up" data-i="${i}" ${i ? '' : 'disabled'} aria-label="Выше">↑</button>
        <button class="icon" data-act="cancel-claim" data-id="${c.id}" aria-label="Отменить">✕</button></li>`).join('')}</ol></section>` : ''}
    <section><h2>Обмены</h2>${active.length ? `<div class="stack">${active.map(t => tradeCard(t, myId)).join('')}</div>` : '<p class="muted">Активных обменов нет.</p>'}</section>
    ${history.length ? `<section><h2>История</h2><div class="stack">${history.map(t => tradeCard(t, myId)).join('')}</div></section>` : ''}
    ${S.claimsDone.length ? `<section><h2>Разобранные заявки</h2><ul class="list">${S.claimsDone.slice(0, 30).map(c => `<li class="item"><span>${c.status === 'won' ? '✅' : '❌'}</span><div class="grow">${teamName(c.teamId)}<span class="muted small">+${esc(player(c.add)?.name)} −${esc(player(c.drop)?.name)}${c.reason ? ` · ${esc(c.reason)}` : ''}</span></div></li>`).join('')}</ul></section>` : ''}
  </div>`;
}

function tradeCard(t, myId) {
  const votes = Object.entries(t.votes || {});
  const against = votes.filter(([, v]) => !v).length;
  const voters = S.teams.filter(x => x.id !== t.from && x.id !== t.to).length;
  const iCanVote = t.status === 'voting' && myId && myId !== t.from && myId !== t.to && !S.isGuest;
  const myVote = t.votes?.[myId];
  return `<div class="card trade">
    <div class="row between"><span>${teamName(t.from)} ⇄ ${teamName(t.to)}</span><span class="tag ${t.status === 'executed' ? 'good' : t.status === 'voting' ? 'live' : ''}">${TRADE_STATUS[t.status]}</span></div>
    <p class="small"><b>${esc(team(t.from)?.name)}</b> отдаёт: ${names(t.give)}<br><b>${esc(team(t.to)?.name)}</b> отдаёт: ${names(t.get)}</p>
    ${t.message ? `<p class="muted small">«${esc(t.message)}»</p>` : ''}
    ${t.reason ? `<p class="muted small">${esc(t.reason)}</p>` : ''}
    ${t.status === 'voting' ? `<p class="muted small">Против: ${against} из ${voters} · до ${when(t.voteEnds)} (${left(t.voteEnds)}). Отменяется, если против больше половины.</p>` : ''}
    <div class="row gap wrap">
      ${t.status === 'proposed' && t.to === myId ? `<button class="btn small" data-act="accept" data-id="${t.id}">Принять</button><button class="btn ghost small" data-act="reject" data-id="${t.id}">Отклонить</button>` : ''}
      ${t.status === 'proposed' && t.from === myId ? `<button class="btn ghost small" data-act="cancel-trade" data-id="${t.id}">Отозвать</button>` : ''}
      ${iCanVote ? `<button class="btn small ${myVote === true ? '' : 'ghost'}" data-act="vote-yes" data-id="${t.id}">За${myVote === true ? ' ✓' : ''}</button><button class="btn small ${myVote === false ? 'danger' : 'ghost'}" data-act="vote-no" data-id="${t.id}">Против${myVote === false ? ' ✓' : ''}</button>` : ''}
      ${S.isCommissioner && ['proposed', 'voting'].includes(t.status) ? `<button class="btn ghost small" data-act="veto" data-id="${t.id}">Отменить (комиссар)</button>` : ''}
    </div></div>`;
}

// ───────── конструктор обмена ─────────
const bst = { to: null, give: [], get: [], msg: '' };
function builder(r) {
  const me = S.myTeam;
  if (!me || S.isGuest) return `<div class="page">${empty('Обмены доступны менеджерам команд.')}</div>`;
  if (r.rest[0] && bst.to !== r.rest[0]) { bst.to = r.rest[0]; bst.give = []; bst.get = r.query.get('get') ? [r.query.get('get')] : []; }
  const other = team(bst.to);
  const rp = id => { const p = player(id); return { id, position: p?.pos, clubId: p?.club }; };
  const err = other && (bst.give.length || bst.get.length) ? validateTrade(me.roster.map(rp), other.roster.map(rp), bst.give, bst.get, S.settings) : null;
  const list = (t, sel, side) => POSITIONS.map(ps => (t.roster || []).map(player).filter(p => p && p.pos === ps)).flat().map(p => `
    <li><label class="item check"><input type="checkbox" data-side="${side}" value="${p.id}" ${sel.includes(p.id) ? 'checked' : ''}>
      <div class="grow"><b>${esc(p.name)}</b> ${statusTag(p)}<span class="muted small">${pos(p.pos)} ${clubShort(p.club)} · ${fmtPts(pts(p.id))}</span></div></label></li>`).join('');
  return `<div class="page">
    <header class="top"><div><p class="eyebrow">Обмен игроками</p><h1>Предложить обмен</h1></div><a class="btn ghost small" href="#/transactions">Назад</a></header>
    <div class="chips scroll">${S.teams.filter(t => t.id !== me.id).map(t => `<button data-act="to" data-id="${t.id}" class="${t.id === bst.to ? 'on' : ''}">${t.emoji} ${esc(t.name)}</button>`).join('')}</div>
    ${other ? `<div class="two">
      <section><h3>Вы отдаёте</h3><ul class="list">${list(me, bst.give, 'give')}</ul></section>
      <section><h3>${esc(other.name)} отдаёт</h3><ul class="list">${list(other, bst.get, 'get')}</ul></section></div>
      <label class="field">Сообщение (необязательно)<input id="t-msg" maxlength="300" value="${esc(bst.msg)}"></label>
      <div class="savebar show"><span class="small ${err ? 'error' : 'muted'}">${err ? esc(err) : bst.give.length && bst.get.length ? `${bst.give.length} ⇄ ${bst.get.length}` : 'Отметьте игроков с обеих сторон'}</span>
        <button class="btn" data-act="propose" ${err || !bst.give.length || !bst.get.length ? 'disabled' : ''}>Отправить</button></div>
      <p class="muted small">После согласия второй стороны лига голосует ${S.settings.tradeVoteHours} ч. Составы после обмена должны остаться ${POSITIONS.map(x => S.settings.squad[x]).join('/')}, не больше ${S.settings.clubLimit} из клуба.</p>`
    : '<p class="muted">Выберите команду.</p>'}
  </div>`;
}

export async function onAct(a, el) {
  const id = el.dataset.id;
  switch (a) {
    case 'up': {
      const ids = S.claimsMine.map(c => c.id);
      const i = +el.dataset.i;
      [ids[i - 1], ids[i]] = [ids[i], ids[i - 1]];
      return act(el, 'reorderClaims', { ids });
    }
    case 'cancel-claim': return act(el, 'cancelClaim', { id }, 'Заявка отменена');
    case 'accept': if (await confirmSheet('Принять обмен?', `Дальше лига голосует ${S.settings.tradeVoteHours} ч.`, 'Принять')) act(el, 'respondTrade', { id, accept: true }, 'Принято, идёт голосование'); return;
    case 'reject': return act(el, 'respondTrade', { id, accept: false }, 'Отклонено');
    case 'cancel-trade': return act(el, 'cancelTrade', { id }, 'Предложение отозвано');
    case 'vote-yes': return act(el, 'voteTrade', { id, approve: true }, 'Голос учтён');
    case 'vote-no': return act(el, 'voteTrade', { id, approve: false }, 'Голос учтён');
    case 'veto': {
      const reason = await promptSheet('Отменить обмен', { label: 'Причина', okLabel: 'Отменить обмен' });
      if (reason != null) act(el, 'vetoTrade', { id, reason }, 'Обмен отменён');
      return;
    }
    case 'to': bst.to = id; bst.give = []; bst.get = []; location.hash = `#/trade/${id}`; return;
    case 'propose': {
      const ok = await act(el, 'proposeTrade', { to: bst.to, give: bst.give, get: bst.get, message: bst.msg }, 'Предложение отправлено');
      if (ok) { bst.give = []; bst.get = []; bst.msg = ''; location.hash = '#/transactions'; }
    }
  }
}
export function onChange(el) {
  if (el.dataset.side) {
    const arr = el.dataset.side === 'give' ? bst.give : bst.get;
    const i = arr.indexOf(el.value);
    if (el.checked && i < 0) arr.push(el.value);
    if (!el.checked && i >= 0) arr.splice(i, 1);
    rerender();
  }
}
export function onInput(el) { if (el.id === 't-msg') bst.msg = el.value; }
