// Первый запуск: создание лиги (комиссар) или вход по ссылке-приглашению.
import { call } from '../fb.js';
import { esc } from '../ui.js';

const EMOJI = ['⚽', '🦁', '🐺', '🦅', '🐉', '🔥', '⚡', '👑', '🚀', '🛡', '🐯', '🦈'];
const COLORS = ['#2e7d32', '#1565c0', '#c62828', '#6a1b9a', '#ef6c00', '#00838f', '#ad1457', '#37474f'];

export const notConfigured = () => `<div class="page narrow">
  <div class="logo-big">⚽</div>
  <h1>Драфт-лига</h1>
  <p class="muted">Приложение ещё не подключено к Firebase. Заполните <b>config.js</b> по инструкции SETUP.md (шаг 4) и опубликуйте сайт.</p>
</div>`;

const teamFields = () => `
  <label class="field">Название команды<input id="f-team" maxlength="30" required placeholder="Например, «Красные дьяволы»"></label>
  <div class="field">Эмблема<div class="choices" id="f-emoji">${EMOJI.map((e, i) => `<button type="button" class="choice${i ? '' : ' on'}" data-v="${e}">${e}</button>`).join('')}</div></div>
  <div class="field">Цвет<div class="choices" id="f-color">${COLORS.map((c, i) => `<button type="button" class="choice swatch${i ? '' : ' on'}" data-v="${c}" style="--c:${c}" aria-label="${c}"></button>`).join('')}</div></div>`;

const installHint = `<details class="hint"><summary>Как поставить на главный экран</summary>
  <p><b>iPhone:</b> откройте в Safari → «Поделиться» ⎙ → «На экран Домой». Дальше открывайте только с этого значка.</p>
  <p><b>Android:</b> Chrome → ⋮ → «Установить приложение».</p></details>`;

export async function show($app, { status, code }) {
  if (code) {
    $app.innerHTML = '<div class="page narrow"><p class="muted">Проверяем приглашение…</p></div>';
    let info;
    try { info = await call('inviteInfo', { code }); }
    catch (e) {
      $app.innerHTML = `<div class="page narrow"><div class="logo-big">⚽</div><h1>Ссылка не работает</h1><p class="muted">${esc(e.message)}</p><p>Попросите у комиссара новую ссылку.</p></div>`;
      return;
    }
    const title = info.kind === 'team' ? 'Создайте свою команду' : info.kind === 'device' ? `Подключение к команде «${esc(info.team)}»` : 'Гостевой просмотр';
    const sub = info.kind === 'device' ? 'Этот телефон будет управлять командой вместе с остальными её устройствами.' : info.kind === 'guest' ? 'Таблица, результаты и составы — только просмотр.' : `Вас пригласили в «${esc(info.league)}».`;
    $app.innerHTML = `<form class="page narrow" id="f">
      <div class="logo-big">⚽</div><h1>${title}</h1><p class="muted">${sub}</p>
      <label class="field">Ваше имя<input id="f-name" maxlength="30" required placeholder="Как вас называть в лиге"></label>
      ${info.kind === 'team' ? teamFields() : ''}
      <button class="btn big" id="f-go">Войти в лигу</button>${installHint}</form>`;
    bind($app, async () => call('join', { code, name: val('f-name'), team: teamVal() }));
    return;
  }
  if (!status.exists) {
    $app.innerHTML = `<form class="page narrow" id="f">
      <div class="logo-big">⚽</div><h1>Новая лига</h1>
      <p class="muted">Вы станете комиссаром: пригласите друзей, проведёте жребий и драфт.</p>
      <label class="field">Название лиги<input id="f-league" maxlength="60" value="Драфт-лига «Топ-5 Европы»"></label>
      <label class="field">Сезон (год начала)<input id="f-season" type="number" value="2026" min="2020" max="2100"></label>
      <label class="field">Ваше имя<input id="f-name" maxlength="30" required></label>
      ${teamFields()}
      <button class="btn big" id="f-go">Создать лигу</button>${installHint}</form>`;
    bind($app, async () => call('createLeague', { leagueName: val('f-league'), season: Number(val('f-season')), name: val('f-name'), team: teamVal() }));
    return;
  }
  $app.innerHTML = `<div class="page narrow">
    <div class="logo-big">⚽</div><h1>${esc(status.name || 'Драфт-лига')}</h1>
    <p>Вы ещё не в лиге. Попросите у комиссара <b>ссылку-приглашение</b> и откройте её на этом телефоне.</p>
    <p class="muted">Новый телефон или переустановили приложение? Комиссар может прислать ссылку на вашу команду: «Ещё → Админка → Подключить телефон».</p>
    ${installHint}</div>`;
}

const val = id => document.getElementById(id)?.value.trim() || '';
function teamVal() {
  if (!document.getElementById('f-team')) return undefined;
  return {
    name: val('f-team'),
    emoji: document.querySelector('#f-emoji .on')?.dataset.v,
    color: document.querySelector('#f-color .on')?.dataset.v,
  };
}

function bind($app, submit) {
  $app.addEventListener('click', e => {
    const c = e.target.closest('.choice');
    if (!c) return;
    c.parentElement.querySelectorAll('.choice').forEach(x => x.classList.toggle('on', x === c));
  });
  const form = $app.querySelector('#f');
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const btn = form.querySelector('#f-go');
    btn.disabled = true;
    btn.textContent = 'Секунду…';
    try {
      await submit();
      location.replace(location.pathname + '#/');
      location.reload();
    } catch (err) {
      btn.disabled = false;
      btn.textContent = 'Попробовать ещё раз';
      let el = form.querySelector('.error');
      if (!el) { el = document.createElement('p'); el.className = 'error'; btn.before(el); }
      el.textContent = err.message;
    }
  });
}
