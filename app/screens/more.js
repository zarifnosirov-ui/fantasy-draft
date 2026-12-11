// Ещё: профиль и команда, уведомления, сделки, голосования по настройкам, правила, админка.
import { S, team } from '../store.js';
import * as fb from '../fb.js';
import { esc, emblem, act, toast, sheet, closeSheet, promptSheet, inviteSheet } from '../ui.js';
import { POSITIONS, POSITION_LABEL } from '../../domain/settings.js';
import { rerender } from '../main.js';

const EMOJI = ['⚽', '🦁', '🐺', '🦅', '🐉', '🔥', '⚡', '👑', '🚀', '🛡', '🐯', '🦈'];
const COLORS = ['#2e7d32', '#1565c0', '#c62828', '#6a1b9a', '#ef6c00', '#00838f', '#ad1457', '#37474f'];
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const WD = ['воскресенье', 'понедельник', 'вторник', 'среду', 'четверг', 'пятницу', 'субботу'];

export function render() {
  const t = S.myTeam;
  const pending = S.trades.filter(x => (x.status === 'proposed' && x.to === t?.id) || (x.status === 'voting' && t && x.from !== t.id && x.to !== t.id && !(t.id in (x.votes || {})))).length;
  const open = S.proposals.filter(p => p.status === 'open');
  const push = fb.pushEnabled();
  return `<div class="page">
    <header class="top"><div><p class="eyebrow">${esc(S.member?.name || '')}${S.isCommissioner ? ' · комиссар' : S.isGuest ? ' · гость' : ''}</p><h1>Ещё</h1></div></header>
    ${t ? `<section class="card row gap">${emblem(t, 'lg')}<div class="grow"><b>${esc(t.name)}</b><span class="muted small">Ваша команда</span></div><button class="btn ghost small" data-act="edit-team">Изменить</button></section>` : ''}
    <ul class="list nav-list">
      ${!S.isGuest ? `<li><a class="item" href="#/transactions"><span class="grow">Сделки: заявки и обмены</span>${pending ? `<i class="dot">${pending}</i>` : ''}<span>›</span></a></li>` : ''}
      ${S.isCommissioner ? '<li><a class="item" href="#/admin"><span class="grow">Админка комиссара</span><span>›</span></a></li>' : ''}
      <li><a class="item" href="#/draft"><span class="grow">Драфт: доска и составы</span><span>›</span></a></li>
    </ul>
    ${open.length ? `<section><h2>Голосование по настройкам</h2>${open.map(p => proposalCard(p)).join('')}</section>` : ''}
    <section><h2>Уведомления</h2>
      <p class="muted small">Ваш ход в драфте, напоминание о составе за ${S.settings.reminderHoursBeforeDeadline} ч до дедлайна, итоги тура, обмены, итоги заявок.</p>
      ${push ? '<button class="btn ghost" data-act="push-off">🔕 Выключить на этом телефоне</button>' : `<button class="btn" data-act="push-on">🔔 Включить уведомления</button>`}
      ${!standalone() && /iPhone|iPad/.test(navigator.userAgent) ? '<p class="warn small">На iPhone уведомления работают только в приложении с главного экрана.</p>' : ''}
    </section>
    ${!standalone() ? `<section class="card"><h3>Поставить на главный экран</h3>
      <p class="small"><b>iPhone:</b> Safari → «Поделиться» ⎙ → «На экран Домой».<br><b>Android:</b> Chrome → ⋮ → «Установить приложение».</p></section>` : ''}
    <section><h2>Правила лиги</h2>${rules()}
      ${S.league.settingsLocked && t && !S.isGuest ? '<button class="btn ghost small" data-act="propose">Предложить изменение правил</button>' : ''}</section>
    ${t && !S.isGuest ? `<section><h2>Другое устройство</h2>
      <p class="muted small">Новый телефон или приложение с главного экрана на iPhone (у него свой вход, отдельный от Safari)? Получите код и введите его там.${S.isCommissioner ? ' Права комиссара перейдут на новое устройство.' : ''}</p>
      <button class="btn ghost" data-act="transfer">📲 Перенести на другое устройство</button></section>` : ''}
    ${!S.isGuest ? `<section><h2>Имя</h2><button class="btn ghost small" data-act="rename">${esc(S.member?.name)} — изменить</button></section>` : ''}
    <p class="muted small center">Вход привязан к этому приложению на этом устройстве. Для другого устройства — «Перенести на другое устройство».</p>
  </div>`;
}

function rules() {
  const s = S.settings, t = s.scoring;
  const per = o => POSITIONS.map(p => `${POSITION_LABEL[p]} ${o[p] > 0 ? '+' : ''}${o[p]}`).join(', ');
  const rows = [
    ['Состав', `${POSITIONS.map(p => s.squad[p]).join('/')} (ВРТ/ЗАЩ/ПЗ/НАП), в старте ${s.startersCount}`],
    ['Схемы', s.formations.join(', ')],
    ['Из одного клуба', `не больше ${s.clubLimit}`],
    ['Дедлайн тура', `${WD[s.deadline.weekday]}, ${s.deadline.time} (Душанбе)`],
    ['Заявки', `разбор в ${WD[s.waivers.weekday]}, ${s.waivers.time}, по обратному порядку таблицы`],
    ['Обмены', `до ${s.tradeDeadlineGameweek}-го тура, голосование ${s.tradeVoteHours} ч`],
    ['Календарь', `${s.roundRobinCycles} круга, плей-офф — ${s.playoffTeams} команды`],
  ];
  const sc = [
    ['Выход / 60+ мин', `+${t.appearance} / +${t.appearance60}`],
    ['Гол', per(t.goal)], ['Передача', `+${t.assist}`], ['Сухой матч (60+ мин)', per(t.cleanSheet)],
    [`Каждые ${t.goalsConcededPer} пропущенных`, per(t.goalsConcededPenalty)], [`Каждые ${t.savesPer} сейва (ВРТ)`, `+${t.savesPoints}`],
    ['Отбитый / незабитый пенальти', `+${t.penaltySaved} / ${t.penaltyMissed}`], ['ЖК / КК / автогол', `${t.yellowCard} / ${t.redCard} / ${t.ownGoal}`],
    ['Оценка', [...t.ratingBonus].sort((a, b) => b.min - a.min).map(r => `≥${r.min}: +${r.points}`).join(', ') + `; <${t.lowRating.below}: ${t.lowRating.points}`],
    ['Капитан', `×${t.captainMultiplier} (не сыграл — вице-капитан)`],
  ];
  const tbl = list => `<table class="kv">${list.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}</table>`;
  return `${tbl(rows)}<h3 class="sub">Очки</h3>${tbl(sc)}`;
}

function diff(a, b, path = '') {
  const out = [];
  for (const k of new Set([...Object.keys(a || {}), ...Object.keys(b || {})])) {
    const x = a?.[k], y = b?.[k], p = path ? `${path}.${k}` : k;
    if (x && y && typeof x === 'object' && typeof y === 'object' && !Array.isArray(x)) out.push(...diff(x, y, p));
    else if (JSON.stringify(x) !== JSON.stringify(y)) out.push(`${p}: ${JSON.stringify(x)} → ${JSON.stringify(y)}`);
  }
  return out;
}

function proposalCard(p) {
  const changes = diff(S.settings, p.settings);
  const voted = S.myTeam && p.approvals?.[S.myTeam.id];
  const yes = Object.values(p.approvals || {}).filter(Boolean).length;
  return `<div class="card">
    ${p.note ? `<p>${esc(p.note)}</p>` : ''}
    <ul class="mini">${changes.map(c => `<li><span>${esc(c)}</span></li>`).join('') || '<li class="muted">без изменений</li>'}</ul>
    <p class="muted small">Согласны ${yes} из ${S.teams.length}. Применится, когда согласятся все.</p>
    ${S.myTeam && !S.isGuest && voted == null ? `<div class="row gap"><button class="btn small" data-act="p-yes" data-id="${p.id}">Согласен</button><button class="btn ghost small" data-act="p-no" data-id="${p.id}">Против</button></div>` : voted ? '<span class="tag good">вы согласны</span>' : ''}
  </div>`;
}

function teamSheet() {
  const t = S.myTeam;
  sheet(`<h3>Команда</h3>
    <label class="field">Название<input id="ts-name" maxlength="30" value="${esc(t.name)}"></label>
    <div class="field">Эмблема<div class="choices" id="ts-emoji">${EMOJI.map(e => `<button type="button" class="choice ${e === t.emoji ? 'on' : ''}" data-sa="emoji" data-v="${e}">${e}</button>`).join('')}</div></div>
    <div class="field">Цвет<div class="choices" id="ts-color">${COLORS.map(c => `<button type="button" class="choice swatch ${c === t.color ? 'on' : ''}" data-sa="color" data-v="${c}" style="--c:${c}"></button>`).join('')}</div></div>
    <button class="btn wide" data-sa="save">Сохранить</button>`, {
    onAction: async (a, b, root) => {
      if (a === 'emoji' || a === 'color') { b.parentElement.querySelectorAll('.choice').forEach(x => x.classList.toggle('on', x === b)); return; }
      if (a === 'save') {
        const data = { name: root.querySelector('#ts-name').value, emoji: root.querySelector('#ts-emoji .on')?.dataset.v, color: root.querySelector('#ts-color .on')?.dataset.v };
        if (await act(b, 'updateTeam', data, 'Сохранено')) closeSheet();
      }
    },
  });
}

export async function onAct(a, el) {
  switch (a) {
    case 'edit-team': return teamSheet();
    case 'transfer': {
      const r = await act(el, 'transferInvite', {});
      if (r?.code) inviteSheet(r.code, 'Код переноса команды', `Действует 24 часа, один раз. Откройте приложение на новом устройстве и введите код на первом экране.${r.commissioner ? ' Права комиссара перейдут туда, а здесь останется доступ к команде.' : ''}`);
      return;
    }
    case 'rename': {
      const v = await promptSheet('Ваше имя', { value: S.member?.name });
      if (v) act(null, 'updateMyName', { name: v }, 'Сохранено');
      return;
    }
    case 'push-on':
      try { await fb.enablePush(); toast('Уведомления включены', 'ok'); } catch (e) { toast(e.message, 'bad'); }
      return rerender();
    case 'push-off':
      try { await fb.disablePush(); toast('Уведомления выключены'); } catch (e) { toast(e.message, 'bad'); }
      return rerender();
    case 'p-yes': return act(el, 'voteSettings', { id: el.dataset.id, approve: true }, 'Голос учтён');
    case 'p-no': return act(el, 'voteSettings', { id: el.dataset.id, approve: false }, 'Голос учтён');
    case 'propose': {
      const json = await promptSheet('Новые правила (JSON)', { value: JSON.stringify(S.settings, null, 2), multiline: true, okLabel: 'Далее' });
      if (json == null) return;
      let settings;
      try { settings = JSON.parse(json); } catch { return toast('Неверный JSON', 'bad'); }
      const note = await promptSheet('Что и зачем меняем?', { okLabel: 'Отправить на голосование' });
      if (note == null) return;
      act(null, 'proposeSettings', { settings, note }, 'Отправлено на голосование');
    }
  }
}
