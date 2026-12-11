// Общие кусочки интерфейса: экранирование, форматирование, тосты, нижние листы, значки.
import { POSITION_LABEL } from '../domain/settings.js';
import { formatLeagueTime } from '../domain/time.js';
import { S, club, team } from './store.js';
import { call } from './fb.js';

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const plural = (n, a, b, c) => {
  const m = Math.abs(n) % 100, m1 = m % 10;
  if (m > 10 && m < 20) return c;
  if (m1 > 1 && m1 < 5) return b;
  if (m1 === 1) return a;
  return c;
};
export const fmtPts = n => (Math.round((n || 0) * 10) / 10).toLocaleString('ru-RU');
export const when = (msValue, withDate = true) => (msValue ? formatLeagueTime(new Date(msValue), S.tz, withDate) : '—');

/** «2 д 4 ч», «35 мин», «1:42». */
export function left(msValue, now = Date.now()) {
  let s = Math.max(0, Math.round((msValue - now) / 1000));
  const d = Math.floor(s / 86400); s -= d * 86400;
  const h = Math.floor(s / 3600); s -= h * 3600;
  const m = Math.floor(s / 60); s -= m * 60;
  if (d) return `${d} д ${h} ч`;
  if (h) return `${h} ч ${m} мин`;
  if (m >= 10) return `${m} мин`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export const pos = p => `<span class="pos pos-${p}">${POSITION_LABEL[p] || p}</span>`;
export const emblem = (t, size = '') => (t ? `<span class="emblem ${size}" style="--c:${esc(t.color || '#2e7d32')}">${esc(t.emoji || '⚽')}</span>` : '<span class="emblem empty">·</span>');
export const teamName = id => {
  const t = team(id);
  return t ? `${emblem(t, 'sm')} ${esc(t.name)}` : 'Медиана';
};
export const clubShort = id => esc(club(id).s);
export const statusTag = p => {
  if (!p) return '';
  if (p.status === 'injured') return `<span class="tag bad" title="${esc(p.note || '')}">травма</span>`;
  if (p.status === 'suspended') return `<span class="tag bad" title="${esc(p.note || '')}">дискв.</span>`;
  if (p.status === 'left') return '<span class="tag">ушёл</span>';
  return '';
};

// ---------- поиск ----------
// Имена из API-Football — латиницей и с акцентами («Mbappé»). Ищем без акцентов, а русский ввод
// («Мбаппе», «Холанд», «Салах») сравниваем по «скелету» согласных: mbp, lnd, sl.
const CYR = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'j', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'z', ч: 'ch', ш: 'sh', щ: 'sh', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'u', я: 'a' };
const plain = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ø/g, 'o').replace(/ß/g, 'ss').replace(/ł/g, 'l').toLowerCase();
const skeleton = t => plain(t).replace(/[а-яё]/g, c => CYR[c] ?? '')
  .replace(/dzh|dj/g, 'j').replace(/ph/g, 'f').replace(/th/g, 't').replace(/kh/g, 'h').replace(/c(?=[eiy])/g, 's').replace(/ck|q|c(?!h)/g, 'k').replace(/tz|ts/g, 'z').replace(/w/g, 'v').replace(/x/g, 'ks')
  .replace(/[^a-z]/g, '').replace(/[aeiouyh]/g, '').replace(/(.)\1+/g, '$1');
/** Функция «подходит ли текст под запрос»: по буквам без акцентов, а для кириллицы — по скелету согласных. */
export function matcher(q) {
  const ql = plain(q).trim();
  if (!ql) return () => true;
  const cyr = /[а-яё]/.test(ql);
  const sk = cyr ? skeleton(ql) : '';
  return (...texts) => texts.some(t => {
    const pt = plain(t);
    if (pt.includes(ql)) return true;
    return cyr && sk.length >= 2 && pt.split(/[\s-]+/).some(w => skeleton(w).startsWith(sk) || (sk.length >= 4 && skeleton(pt).includes(sk)));
  });
}

// ---------- тосты ----------
export function toast(msg, kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.classList.add('out'), 2600);
  setTimeout(() => el.remove(), 3000);
}

/** Выполняет действие на сервере с индикацией на кнопке и тостом. */
export async function act(btn, op, args, okMsg) {
  if (btn) { btn.disabled = true; btn.classList.add('busy'); }
  try {
    const res = await call(op, args);
    const msg = typeof okMsg === 'function' ? okMsg(res) : okMsg || res?.message;
    if (msg) toast(msg, 'ok');
    return res ?? true;
  } catch (e) {
    toast(e.message, 'bad');
    return null;
  } finally {
    if (btn && btn.isConnected) { btn.disabled = false; btn.classList.remove('busy'); }
  }
}

// ---------- нижний лист (модальное окно) ----------
let sheetEl = null;
export function sheet(html, { onAction, onClose } = {}) {
  closeSheet();
  sheetEl = document.createElement('div');
  sheetEl.className = 'sheet-wrap';
  sheetEl.innerHTML = `<div class="sheet" role="dialog" aria-modal="true"><div class="grab"></div>${html}</div>`;
  document.body.appendChild(sheetEl);
  requestAnimationFrame(() => sheetEl?.classList.add('open'));
  sheetEl.addEventListener('click', e => {
    if (e.target === sheetEl) return closeSheet(onClose);
    const b = e.target.closest('[data-sa]');
    if (b) onAction?.(b.dataset.sa, b, sheetEl);
  });
  return sheetEl;
}
export function closeSheet(cb) {
  if (!sheetEl) return;
  const el = sheetEl;
  sheetEl = null;
  el.classList.remove('open');
  setTimeout(() => el.remove(), 200);
  cb?.();
}

export function confirmSheet(title, text, okLabel = 'Да') {
  return new Promise(resolve => {
    sheet(`<h3>${esc(title)}</h3>${text ? `<p class="muted">${esc(text)}</p>` : ''}
      <div class="row gap"><button class="btn ghost grow" data-sa="no">Отмена</button><button class="btn grow" data-sa="yes">${esc(okLabel)}</button></div>`, {
      onAction: a => { closeSheet(); resolve(a === 'yes'); },
      onClose: () => resolve(false),
    });
  });
}

export function promptSheet(title, { label = '', value = '', placeholder = '', okLabel = 'Готово', multiline = false } = {}) {
  return new Promise(resolve => {
    const input = multiline
      ? `<textarea id="ps-input" rows="5" placeholder="${esc(placeholder)}">${esc(value)}</textarea>`
      : `<input id="ps-input" value="${esc(value)}" placeholder="${esc(placeholder)}">`;
    const el = sheet(`<h3>${esc(title)}</h3><label class="field">${esc(label)}${input}</label>
      <div class="row gap"><button class="btn ghost grow" data-sa="no">Отмена</button><button class="btn grow" data-sa="yes">${esc(okLabel)}</button></div>`, {
      onAction: (a, b, root) => { const v = root.querySelector('#ps-input').value; closeSheet(); resolve(a === 'yes' ? v : null); },
      onClose: () => resolve(null),
    });
    setTimeout(() => el.querySelector('#ps-input')?.focus(), 250);
  });
}

/** Поделиться ссылкой (на телефоне — системное меню, иначе — копирование). */
export async function share(url, text) {
  try {
    if (navigator.share) { await navigator.share({ title: 'Драфт-лига', text, url }); return; }
  } catch (e) { if (e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(url); toast('Ссылка скопирована', 'ok'); }
  catch { await promptSheet('Скопируйте ссылку', { value: url }); }
}

/** Лист с кодом приглашения/переноса: код крупно, «Поделиться» и «Скопировать код». */
export function inviteSheet(codeValue, title, note = '') {
  const url = appUrl(`#/join/${codeValue}`);
  const text = `${title}\nКод: ${codeValue}\nСсылка: ${url}\nНа iPhone: откройте ссылку в Safari → «Поделиться» → «На экран Домой», откройте приложение со значка и введите код.`;
  sheet(`<h3>${esc(title)}</h3>
    <div class="code" style="font-size:28px;letter-spacing:.18em;text-align:center;padding:14px">${esc(codeValue)}</div>
    ${note ? `<p class="muted small">${note}</p>` : ''}
    <div class="two"><button class="btn" data-sa="share">Поделиться</button><button class="btn ghost" data-sa="copy">Скопировать код</button></div>
    <button class="btn ghost wide" data-sa="close">Готово</button>`, {
    onAction: async a => {
      if (a === 'close') return closeSheet();
      if (a === 'copy') {
        try { await navigator.clipboard.writeText(codeValue); toast('Код скопирован', 'ok'); } catch { toast('Не удалось скопировать — перепишите код', 'bad'); }
      }
      if (a === 'share') {
        try { if (navigator.share) { await navigator.share({ title: 'Драфт-лига', text }); return; } } catch (e) { if (e.name === 'AbortError') return; }
        try { await navigator.clipboard.writeText(text); toast('Приглашение скопировано', 'ok'); } catch { toast('Не удалось скопировать', 'bad'); }
      }
    },
  });
}

export const appUrl = hash => `${location.origin}${location.pathname}${hash}`;

/** Пустое состояние. */
export const empty = (text, extra = '') => `<div class="empty"><p>${text}</p>${extra}</div>`;

/** Короткий звук (свой ход в драфте). */
let audioCtx = null;
export function beep(freq = 880, msLen = 160) {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.2, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + msLen / 1000);
    o.connect(g).connect(audioCtx.destination);
    o.start(); o.stop(audioCtx.currentTime + msLen / 1000);
  } catch {}
}
export const buzz = p => { try { navigator.vibrate?.(p); } catch {} };

/** Скачать файл, собранный на телефоне (CSV, JSON). */
export function download(name, text, type = 'text/csv;charset=utf-8') {
  const blob = new Blob([type.startsWith('text/csv') ? '﻿' + text : text], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
