// Тур: мой матч, все матчи тура, сравнение составов, матчи пяти чемпионатов, лента лиги.
import { S, team, player, club, gwScores, gwFixtures, teamLineup, focusGameweek } from '../store.js';
import { esc, teamName, pos, fmtPts, left, when, empty } from '../ui.js';
import { STAGE_LABEL, median } from '../../domain/schedule.js';
import { COMPETITIONS } from '../../domain/settings.js';
import { rerender } from '../main.js';

const STATUS = { open: 'до дедлайна', live: 'идёт', scoring: 'итоги', closed: 'закрыт' };
const lineups = new Map();

export function render(r) {
  if (!S.gameweeks.length) return `<div class="page"><h1>Тур</h1>${empty('Сезон начнётся после драфта.', '<a class="btn" href="#/draft">К драфту</a>')}</div>`;
  const gw = S.gameweeks.find(g => g.n === Number(r.rest[0])) || focusGameweek();
  if (r.rest[1] === 'm') return matchView(gw, r.rest[2]);
  const matchups = S.schedule.filter(m => m.gw === gw.n);
  const mine = matchups.find(m => m.a === S.myTeam?.id || m.b === S.myTeam?.id);
  const scored = gw.status !== 'open';
  const prev = S.gameweeks.find(g => g.n === gw.n - 1), next = S.gameweeks.find(g => g.n === gw.n + 1);
  const champion = S.league.status === 'finished' && S.league.champion;
  return `<div class="page">
    <header class="top"><div><p class="eyebrow">${esc(S.league.name)}</p><h1>Тур ${gw.n}</h1></div><span class="tag ${gw.status === 'live' ? 'live' : ''}">${gw.playoff ? 'плей-офф · ' : ''}${STATUS[gw.status]}</span></header>
    <div class="row between gwnav">${prev ? `<a class="btn ghost small" href="#/tour/${prev.n}">← ${prev.n}</a>` : '<span></span>'}
      <span class="muted small">${gw.status === 'open' ? `Дедлайн ${when(gw.deadlineMs)} · <b id="dl">${left(gw.deadlineMs)}</b>` : `${when(gw.deadlineMs, true)} — ${when(gw.endMs, true)}`}</span>
      ${next ? `<a class="btn ghost small" href="#/tour/${next.n}">${next.n} →</a>` : '<span></span>'}</div>
    ${champion ? `<section class="card hero"><p class="eyebrow">Сезон завершён</p><h2>🏆 ${teamName(champion)}</h2></section>` : ''}
    ${mine ? matchCard(mine, gw, true) : S.myTeam && !S.isGuest ? `<section class="card muted">${gw.playoff ? 'Ваша команда не играет в этом раунде плей-офф.' : 'Пары тура появятся позже.'}</section>` : ''}
    ${S.myTeam && gw.status === 'open' && !S.isGuest ? `<a class="btn wide" href="#/team?gw=${gw.n}">Выставить состав</a>` : ''}
    <section><h2>Матчи тура</h2><div class="stack">${matchups.filter(m => m !== mine).map(m => matchCard(m, gw)).join('') || '<p class="muted">Пар пока нет</p>'}</div>
      ${matchups.some(m => !m.b) && scored ? `<p class="muted small">Медиана тура: ${fmtPts(median(Object.values(gw.teamScores || {})))}</p>` : ''}</section>
    ${fixturesView(gw)}
    ${feedView()}
  </div>`;
}

function matchCard(m, gw, big = false) {
  const scored = gw.status !== 'open';
  const win = m.done ? (m.sa > m.sb ? 'a' : m.sb > m.sa ? 'b' : 'd') : '';
  return `<a class="card match ${big ? 'hero' : ''}" href="#/tour/${gw.n}/m/${m.id}">
    ${m.stage !== 'regular' ? `<p class="eyebrow">${STAGE_LABEL[m.stage]}</p>` : big ? '<p class="eyebrow">Ваш матч</p>' : ''}
    <div class="vs"><span class="side ${win === 'a' ? 'win' : ''}">${teamName(m.a)}</span>
      <b class="score">${scored ? `${fmtPts(m.sa)} : ${fmtPts(m.sb)}` : 'vs'}</b>
      <span class="side right ${win === 'b' ? 'win' : ''}">${m.b ? teamName(m.b) : '<span class="muted">Медиана тура</span>'}</span></div>
  </a>`;
}

function matchView(gw, id) {
  const m = S.schedule.find(x => x.id === id);
  if (!m) return `<div class="page">${empty('Матч не найден')}</div>`;
  const scores = gw.status !== 'open' ? gwScores(gw.n) : null;
  const sides = [m.a, m.b].filter(Boolean).map(tid => {
    const key = `${gw.n}_${tid}`;
    if (!lineups.has(key)) { lineups.set(key, null); teamLineup(tid, gw.n).then(doc => { lineups.set(key, doc || false); rerender(); }); }
    return { tid, doc: lineups.get(key) };
  });
  const col = ({ tid, doc }) => {
    if (doc === null) return '<p class="muted">Загрузка…</p>';
    if (!doc) return `<p class="muted small">${gw.deadlineMs > Date.now() ? 'Состав соперника откроется после дедлайна' : 'Состав не найден'}</p>`;
    const starters = doc.final?.applied ? doc.final.starters : doc.starters;
    const cap = doc.final?.captain || null;
    const line = id => {
      const p = player(id); const sc = scores?.[id];
      return `<li><span>${p ? pos(p.pos) : ''} ${esc(p?.name || id)}${id === (cap || doc.captain) ? ' <i class="cap">C</i>' : ''}</span><b>${scores ? fmtPts((sc?.p || 0) * (id === cap ? S.settings.scoring.captainMultiplier : 1)) : esc(club(p?.club).s)}</b></li>`;
    };
    return `<ul class="mini">${starters.map(line).join('')}</ul><p class="muted small">Скамейка</p><ul class="mini dim">${doc.bench.filter(id => !starters.includes(id)).map(line).join('')}</ul>`;
  };
  return `<div class="page">
    <header class="top"><div><p class="eyebrow">Тур ${gw.n} · ${STAGE_LABEL[m.stage]}</p><h1>${fmtPts(m.sa)} : ${fmtPts(m.sb)}</h1></div><a class="btn ghost small" href="#/tour/${gw.n}">Назад</a></header>
    <div class="two">${sides.map(s => `<section><h3>${teamName(s.tid)}</h3>${col(s)}</section>`).join('')}
      ${m.b ? '' : `<section><h3>Медиана тура</h3><p class="muted small">Средний результат всех команд тура: ${fmtPts(m.sb)}</p></section>`}</div>
  </div>`;
}

function fixturesView(gw) {
  const list = gwFixtures(gw);
  if (!list.length) return '';
  const byComp = COMPETITIONS.map(c => ({ c, items: list.filter(f => f.comp === c.code) })).filter(x => x.items.length);
  return `<section><h2>Матчи чемпионатов</h2>${byComp.map(({ c, items }) => `<details class="fx"><summary>${c.name} <span class="muted">${items.length}</span></summary>
    <ul class="mini">${items.map(f => `<li><span>${esc(club(f.home).n)} — ${esc(club(f.away).n)}</span><b>${f.status === 'finished' || f.status === 'live' ? `${f.hg ?? '-'}:${f.ag ?? '-'}` : f.status === 'postponed' ? 'перенесён' : when(f.kickoff)}</b></li>`).join('')}</ul></details>`).join('')}</section>`;
}

function feedView() {
  if (!S.feed.length) return '';
  return `<section><h2>Лента лиги</h2><ul class="feed">${S.feed.slice(0, 12).map(f => `<li><small class="muted">${f.at ? when(f.at.toMillis ? f.at.toMillis() : f.at) : ''}</small><p>${esc(f.text).replace(/\n/g, '<br>')}</p></li>`).join('')}</ul></section>`;
}

export function everySecond() {
  const el = document.getElementById('dl');
  const gw = focusGameweek();
  if (el && gw) el.textContent = left(gw.deadlineMs);
}
export function mounted() { lineups.clear(); }
