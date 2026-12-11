// Лига: таблица, календарь, плей-офф, команды. Таблица считается на телефоне по тем же правилам,
// что и на сервере (domain/schedule.js): 3/1/0, затем сумма очков, затем личные встречи.
import { S, team, player, club, pts } from '../store.js';
import { esc, pos, emblem, teamName, clubShort, statusTag, fmtPts, empty, download } from '../ui.js';
import { POSITIONS, POSITION_NAME } from '../../domain/settings.js';
import { computeStandings, STAGE_LABEL, playoffWinner } from '../../domain/schedule.js';

export function standings() {
  const reg = S.schedule.filter(m => m.stage === 'regular' && m.done);
  return computeStandings(S.teams.map(t => t.id), reg.map(m => ({ a: m.a, b: m.b, scoreA: m.sa, scoreB: m.sb })));
}

const TABS = [['table', 'Таблица'], ['calendar', 'Календарь'], ['playoffs', 'Плей-офф'], ['teams', 'Команды']];

export function render(r) {
  if (r.rest[0] === 'team') return teamPage(r.rest[1]);
  const tab = TABS.some(([k]) => k === r.rest[0]) ? r.rest[0] : 'table';
  return `<div class="page">
    <header class="top"><div><p class="eyebrow">${esc(S.league.name)}</p><h1>Лига</h1></div></header>
    <div class="tabs">${TABS.map(([k, l]) => `<a href="#/league/${k}" class="${k === tab ? 'on' : ''}">${l}</a>`).join('')}</div>
    ${tab === 'table' ? table() : tab === 'calendar' ? calendar() : tab === 'playoffs' ? playoffs() : teamsList()}
  </div>`;
}

function table() {
  if (!S.schedule.length) return empty('Таблица появится после драфта.');
  const rows = standings();
  const po = S.settings.playoffTeams;
  return `<div class="table-wrap"><table class="standings"><thead><tr><th>#</th><th class="l">Команда</th><th>И</th><th>В</th><th>Н</th><th>П</th><th>Сумма</th><th>О</th></tr></thead>
    <tbody>${rows.map((x, i) => `<tr class="${x.teamId === S.myTeam?.id ? 'me' : ''} ${i === po - 1 ? 'cut' : ''}"><td>${i + 1}</td><td class="l"><a href="#/league/team/${x.teamId}">${teamName(x.teamId)}</a></td>
      <td>${x.played}</td><td>${x.won}</td><td>${x.drawn}</td><td>${x.lost}</td><td>${fmtPts(x.fantasyPoints)}</td><td><b>${x.points}</b></td></tr>`).join('')}</tbody></table></div>
    <p class="muted small">Победа 3, ничья 1. При равенстве — сумма очков, затем личные встречи. Выше черты — плей-офф (${po} команды).</p>
    <button class="btn ghost small" data-act="csv-table">Скачать таблицу (CSV)</button>`;
}

function calendar() {
  if (!S.gameweeks.length) return empty('Календарь появится после драфта.');
  return S.gameweeks.map(g => {
    const ms = S.schedule.filter(m => m.gw === g.n);
    return `<section><h3 class="sub"><a href="#/tour/${g.n}">Тур ${g.n}</a>${g.playoff ? ' · плей-офф' : ''}</h3>
      <ul class="mini">${ms.map(m => `<li><span>${teamName(m.a)} — ${m.b ? teamName(m.b) : 'медиана'}</span><b>${g.status !== 'open' ? `${fmtPts(m.sa)}:${fmtPts(m.sb)}` : ''}</b></li>`).join('') || '<li class="muted">пары определятся позже</li>'}</ul></section>`;
  }).join('');
}

function playoffs() {
  const po = S.schedule.filter(m => m.stage !== 'regular');
  if (!po.length) return empty(`Плей-офф начнётся после регулярного сезона: ${S.settings.playoffTeams} лучших команд, места 5–6 — утешительный кубок по сумме двух туров.`);
  const block = (stage, title) => {
    const list = po.filter(m => m.stage === stage);
    if (!list.length) return '';
    return `<section><h3 class="sub">${title}</h3><div class="stack">${list.map(m => {
      const w = m.done && m.b ? playoffWinner({ ...m, scoreA: m.sa, scoreB: m.sb }).winner : null;
      return `<div class="card match"><p class="eyebrow">Тур ${m.gw}${m.seedA ? ` · посев ${m.seedA} — ${m.seedB}` : ''}</p><div class="vs">
        <span class="side ${w === m.a ? 'win' : ''}">${teamName(m.a)}</span><b class="score">${m.done || S.gameweeks.find(g => g.n === m.gw)?.status !== 'open' ? `${fmtPts(m.sa)} : ${fmtPts(m.sb)}` : 'vs'}</b><span class="side right ${w === m.b ? 'win' : ''}">${teamName(m.b)}</span></div></div>`;
    }).join('')}</div></section>`;
  };
  const cons = po.filter(m => m.stage === 'consolation');
  let consText = '';
  if (cons.length) {
    const first = cons[0];
    const total = { [first.a]: 0, [first.b]: 0 };
    cons.forEach(m => { total[m.a] += m.sa; total[m.b] += m.sb; });
    consText = `<p class="muted small">Сумма двух туров: ${esc(team(first.a)?.name)} ${fmtPts(total[first.a])} — ${fmtPts(total[first.b])} ${esc(team(first.b)?.name)}</p>`;
  }
  const champ = S.league.champion ? `<section class="card hero"><p class="eyebrow">Чемпион</p><h2>🏆 ${teamName(S.league.champion)}</h2></section>` : '';
  return champ + block('semifinal', 'Полуфиналы') + block('final', STAGE_LABEL.final) + block('third_place', STAGE_LABEL.third_place) + block('consolation', STAGE_LABEL.consolation) + consText;
}

function teamsList() {
  return `<ul class="list">${S.teams.map(t => `<li><a class="item" href="#/league/team/${t.id}">${emblem(t)}<div class="grow"><b>${esc(t.name)}</b><span class="muted small">${esc((t.managers || []).map(u => S.members.find(m => m.uid === u)?.name).filter(Boolean).join(', '))}</span></div>
    <b class="pts">${fmtPts((t.roster || []).reduce((s, id) => s + pts(id), 0))}</b></a></li>`).join('')}</ul>
    <p class="muted small">Справа — сумма очков игроков нынешнего состава за сезон.</p>
    <button class="btn ghost small" data-act="csv-rosters">Скачать составы (CSV)</button>`;
}

function teamPage(id) {
  const t = team(id);
  if (!t) return `<div class="page">${empty('Команда не найдена')}</div>`;
  const roster = (t.roster || []).map(player).filter(Boolean);
  const row = standings().findIndex(x => x.teamId === id);
  return `<div class="page">
    <header class="top"><div><p class="eyebrow">${row >= 0 ? `${row + 1}-е место` : ''}</p><h1>${emblem(t)} ${esc(t.name)}</h1></div><a class="btn ghost small" href="#/league/teams">Назад</a></header>
    ${t.id !== S.myTeam?.id && S.myTeam && !S.isGuest ? `<a class="btn ghost small" href="#/trade/${t.id}">Предложить обмен</a>` : ''}
    ${S.isCommissioner ? ` <a class="btn ghost small" href="#/team/${t.id}">Состав на тур (комиссар)</a>` : ''}
    ${POSITIONS.map(ps => `<h3 class="sub">${POSITION_NAME[ps]}</h3><ul class="list">${roster.filter(p => p.pos === ps).map(p => `<li><a class="item player" href="#/player/${p.id}"><div class="grow"><b>${esc(p.name)}</b> ${statusTag(p)}<span class="muted small">${pos(p.pos)} ${clubShort(p.club)}</span></div><b class="pts">${fmtPts(pts(p.id))}</b></a></li>`).join('')}</ul>`).join('')}
  </div>`;
}

const csvRow = cells => cells.map(c => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',');
export function onAct(a) {
  if (a === 'csv-table') {
    const rows = standings().map((x, i) => csvRow([i + 1, team(x.teamId)?.name, x.played, x.won, x.drawn, x.lost, x.fantasyPoints, x.points]));
    download('standings.csv', [csvRow(['Место', 'Команда', 'И', 'В', 'Н', 'П', 'Сумма очков', 'Очки']), ...rows].join('\n'));
  }
  if (a === 'csv-rosters') {
    const rows = S.teams.flatMap(t => (t.roster || []).map(player).filter(Boolean).map(p => csvRow([t.name, p.name, p.pos, club(p.club).n, pts(p.id)])));
    download('rosters.csv', [csvRow(['Команда', 'Игрок', 'Позиция', 'Клуб', 'Очки за сезон']), ...rows].join('\n'));
  }
}
