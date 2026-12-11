// Админка комиссара: участники и телефоны, гостевой доступ, настройки, загрузка данных,
// действия с турами, импорт рейтинга, резервная копия, журнал действий.
import { S, team, focusGameweek } from '../store.js';
import { F, col, call } from '../fb.js';
import { esc, emblem, act, toast, share, appUrl, inviteSheet, when, confirmSheet, download, empty } from '../ui.js';
import { rerender } from '../main.js';

const st = { audit: null, settingsText: null, gw: null, ranks: '' };

export function render() {
  if (!S.isCommissioner) return `<div class="page">${empty('Только для комиссара.')}</div>`;
  const L = S.league;
  const gw = S.gameweeks.find(g => g.n === st.gw) || focusGameweek();
  if (st.settingsText == null) st.settingsText = JSON.stringify(S.settings, null, 2);
  const guestUrl = appUrl(`#/join/${L.guestCode}`);
  return `<div class="page">
    <header class="top"><div><p class="eyebrow">${esc(L.name)} · сезон ${L.season}/${String(L.season + 1).slice(2)}</p><h1>Админка</h1></div><a class="btn ghost small" href="#/more">Назад</a></header>

    <section><h2>Участники</h2>
      <ul class="list">${S.teams.map(t => `<li class="item col"><div class="row gap">${emblem(t)}<b class="grow">${esc(t.name)}</b>
        <button class="btn ghost small" data-act="device" data-id="${t.id}">Подключить телефон</button></div>
        <div class="row gap wrap small">${(t.managers || []).map(u => `<span class="tag">${esc(S.members.find(m => m.uid === u)?.name || u.slice(0, 6))}${u === L.commissioner ? ' · комиссар' : ` <button class="link" data-act="unlink" data-team="${t.id}" data-uid="${u}">отвязать</button>`}</span>`).join('') || '<span class="warn">нет телефонов — пришлите ссылку</span>'}
        ${L.status === 'setup' && !(t.managers || []).includes(L.commissioner) ? `<button class="link danger" data-act="remove-team" data-id="${t.id}">удалить команду</button>` : ''}</div></li>`).join('')}</ul>
      ${L.status === 'setup' && S.teams.length < 6 ? '<button class="btn" data-act="invite">＋ Пригласить новую команду</button>' : ''}
      <p class="muted small">Ссылки одноразовые. «Подключить телефон» — для нового телефона менеджера или если он переустановил приложение.</p>
    </section>

    <section><h2>Гостевой доступ</h2>
      <label class="switch"><input type="checkbox" id="a-guest" ${S.settings.guestAccess ? 'checked' : ''}> Гости видят таблицу, результаты и составы</label>
      ${S.settings.guestAccess ? `<div class="row gap wrap"><button class="btn ghost small" data-act="guest-share" data-url="${esc(guestUrl)}">Поделиться гостевой ссылкой</button><button class="btn ghost small" data-act="guest-reset">Сменить ссылку</button></div>` : ''}
    </section>

    <section><h2>Данные из API-Football</h2>
      <div class="row gap wrap">
        <button class="btn ghost small" data-act="sync-pool">Загрузить игроков и расписание</button>
        <button class="btn ghost small" data-act="run-stats">Загрузить статистику</button>
        <button class="btn ghost small" data-act="run-jobs">Запустить плановые задачи</button>
      </div>
      <p class="muted small">Игроков в пуле: ${S.pool.size}, клубов: ${Object.keys(S.clubs).length}. Составы клубов грузятся частями (до 45 за раз), чтобы уложиться в дневной лимит API, — нажмите ещё раз завтра, если пул неполный. Дальше всё обновляется само каждые 30 минут.</p>
    </section>

    ${S.gameweeks.length ? `<section><h2>Тур</h2>
      <div class="row gap"><select id="a-gw">${S.gameweeks.map(g => `<option value="${g.n}" ${g.n === gw?.n ? 'selected' : ''}>Тур ${g.n} · ${g.status}</option>`).join('')}</select></div>
      <p class="muted small">Дедлайн ${when(gw.deadlineMs)} · окно до ${when(gw.endMs)}${gw.publishedMs ? ` · опубликован ${when(gw.publishedMs)}` : ''}</p>
      <div class="row gap wrap">
        <button class="btn ghost small" data-act="recalc">Пересчитать очки</button>
        <button class="btn ghost small" data-act="publish" ${gw.status === 'live' ? '' : 'disabled'}>Опубликовать сейчас</button>
        <button class="btn ghost small" data-act="shift">Сдвинуть с этого тура на +7 дней</button>
        <button class="btn ghost small" data-act="waivers">Разобрать заявки сейчас</button>
      </div>
      <p class="muted small">Состав за неактивного менеджера: Лига → Команды → команда → «Состав на тур». Правка статистики и перевод игрока — в карточке игрока.</p>
    </section>` : ''}

    <section><h2>Настройки лиги</h2>
      <p class="muted small">${L.settingsLocked ? 'Драфт начался: изменения уйдут на голосование и применятся, когда согласятся все менеджеры.' : 'До старта драфта настройки меняются сразу.'}</p>
      <textarea id="a-settings" rows="14" spellcheck="false" class="code">${esc(st.settingsText)}</textarea>
      <div class="row gap"><button class="btn small" data-act="save-settings">${L.settingsLocked ? 'Отправить на голосование' : 'Сохранить'}</button><button class="btn ghost small" data-act="reset-settings">Сбросить правки</button></div>
    </section>

    <section><h2>Рейтинг для драфта</h2>
      <p class="muted small">У API-Football нет рейтинга драфта. Вставьте строки «id игрока API, место» (например, из таблицы ADP). Во время сезона рейтинг сам пересчитывается по очкам.</p>
      <textarea id="a-ranks" rows="4" placeholder="276,1&#10;1100,2" class="code">${esc(st.ranks)}</textarea>
      <button class="btn ghost small" data-act="ranks">Загрузить рейтинг</button>
    </section>

    <section><h2>Резервная копия</h2>
      <p class="muted small">Копия всей лиги сохраняется автоматически раз в сутки (Cloud Storage, 30 дней). Можно скачать вручную:</p>
      <button class="btn ghost small" data-act="backup">Скачать копию (JSON)</button>
    </section>

    <section><h2>Журнал действий</h2>${auditView()}</section>
  </div>`;
}

function auditView() {
  if (!st.audit) return '<p class="muted">Загрузка…</p>';
  if (!st.audit.length) return '<p class="muted">Пусто</p>';
  return `<ul class="feed">${st.audit.map(x => `<li><small class="muted">${x.at ? when(x.at.toMillis()) : ''} · ${esc(S.members.find(m => m.uid === x.uid)?.name || (x.uid ? x.uid.slice(0, 6) : 'система'))}</small>
    <p><b>${esc(x.action)}</b> ${x.details && Object.keys(x.details).length ? `<code>${esc(JSON.stringify(x.details).slice(0, 160))}</code>` : ''}</p></li>`).join('')}</ul>
    <button class="btn ghost small" data-act="audit-more">Обновить</button>`;
}

async function loadAudit() {
  try {
    const snap = await F.getDocs(F.query(col('leagues/main/audit'), F.orderBy('at', 'desc'), F.limit(60)));
    st.audit = snap.docs.map(d => d.data());
  } catch (e) { st.audit = []; toast(e.message, 'bad'); }
  rerender();
}

export function mounted() { st.settingsText = null; loadAudit(); }

export async function onAct(a, el) {
  const gwN = () => Number(document.getElementById('a-gw')?.value);
  switch (a) {
    case 'invite': {
      const r = await act(el, 'createInvite', {});
      if (r?.code) inviteSheet(r.code, `Приглашение в драфт-лигу «${S.league.name}»`, 'Код одноразовый: отправьте его одному другу.');
      return;
    }
    case 'device': {
      const r = await act(el, 'createInvite', { teamId: el.dataset.id });
      if (r?.code) inviteSheet(r.code, `Подключение устройства к команде «${team(el.dataset.id)?.name}»`, 'Код одноразовый.');
      return;
    }
    case 'unlink':
      if (await confirmSheet('Отвязать телефон?', 'Этот человек потеряет доступ к команде. Новый телефон можно подключить ссылкой.', 'Отвязать')) act(el, 'removeManager', { teamId: el.dataset.team, memberUid: el.dataset.uid }, 'Отвязано');
      return;
    case 'remove-team':
      if (await confirmSheet('Удалить команду?', 'Команда и её участники будут удалены из лиги.', 'Удалить')) act(el, 'removeManager', { teamId: el.dataset.id }, 'Команда удалена');
      return;
    case 'guest-share': return share(el.dataset.url, `Гостевой просмотр драфт-лиги «${S.league.name}»`);
    case 'guest-reset': if (await confirmSheet('Сменить гостевую ссылку?', 'Старая перестанет работать, гости потеряют доступ.')) act(el, 'resetGuestLink', {}, 'Ссылка обновлена'); return;
    case 'sync-pool': return act(el, 'syncPool', {}, r => `Клубов обновлено: ${r.squads}, матчей: ${r.fixtures}`);
    case 'run-stats': return act(el, 'runStats', {}, r => r.limit ? r.limit : `Матчей: ${r.stats?.fixtures ?? 0}, запросов к API сегодня: ${r.requestsToday}`);
    case 'run-jobs': return act(el, 'runJobs', {}, r => (r.done?.length ? `Сделано: ${r.done.join(', ')}` : 'Делать нечего'));
    case 'recalc': return act(el, 'recalc', { gw: gwN() }, 'Пересчитано');
    case 'publish': if (await confirmSheet('Опубликовать итоги тура?', 'Автозамены и результаты матчей будут зафиксированы.')) act(el, 'publishNow', { gw: gwN() }, 'Опубликовано'); return;
    case 'shift': if (await confirmSheet(`Сдвинуть тур ${gwN()} и следующие на неделю?`, 'Например, перерыв на сборные.')) act(el, 'shiftGameweeks', { from: gwN(), days: 7 }, 'Туры сдвинуты'); return;
    case 'waivers': return act(el, 'processWaiversNow', {}, 'Заявки разобраны');
    case 'save-settings': {
      let settings;
      try { settings = JSON.parse(document.getElementById('a-settings').value); } catch { return toast('Неверный JSON', 'bad'); }
      if (S.league.settingsLocked) return act(el, 'proposeSettings', { settings, note: 'Предложение комиссара' }, 'Отправлено на голосование');
      const ok = await act(el, 'updateSettings', { settings }, 'Настройки сохранены');
      if (ok) { st.settingsText = null; rerender(); }
      return;
    }
    case 'reset-settings': st.settingsText = null; return rerender();
    case 'ranks': return act(el, 'importRanks', { csv: document.getElementById('a-ranks').value }, r => `Обновлено игроков: ${r.updated}`);
    case 'backup': {
      el.disabled = true;
      try {
        const data = await call('exportLeague');
        download(`draft-league-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data, null, 1), 'application/json');
      } catch (e) { toast(e.message, 'bad'); }
      el.disabled = false;
      return;
    }
    case 'audit-more': return loadAudit();
  }
}

export function onInput(el) {
  if (el.id === 'a-settings') st.settingsText = el.value;
  if (el.id === 'a-ranks') st.ranks = el.value;
}
export function onChange(el) {
  if (el.id === 'a-gw') { st.gw = Number(el.value); rerender(); }
  if (el.id === 'a-guest') act(null, 'setGuestAccess', { enabled: el.checked }, el.checked ? 'Гостевой доступ включён' : 'Гостевой доступ выключен');
}
