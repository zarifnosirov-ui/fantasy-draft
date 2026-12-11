// Настройки лиги: все числа правил живут здесь, а не в коде.
// Этот файл и остальные в domain/ — чистые правила без базы данных.
// Они общие для сайта и облачных функций (functions/ получает копию при развёртывании).

export const POSITIONS = ['GK', 'DEF', 'MID', 'FWD'];
export const POSITION_LABEL = { GK: 'ВРТ', DEF: 'ЗАЩ', MID: 'ПЗ', FWD: 'НАП' };
export const POSITION_NAME = { GK: 'Вратари', DEF: 'Защитники', MID: 'Полузащитники', FWD: 'Нападающие' };

/** Пять чемпионатов и их id в API-Football. */
export const COMPETITIONS = [
  { code: 'EPL', name: 'Англия', apiId: 39 },
  { code: 'LALIGA', name: 'Испания', apiId: 140 },
  { code: 'SERIEA', name: 'Италия', apiId: 135 },
  { code: 'BUNDES', name: 'Германия', apiId: 78 },
  { code: 'LIGUE1', name: 'Франция', apiId: 61 },
];

export const DEFAULT_SCORING = {
  appearance: 1, // вышел на поле, меньше 60 минут
  appearance60: 2, // 60 минут и больше
  goal: { GK: 6, DEF: 6, MID: 5, FWD: 4 },
  assist: 3,
  cleanSheet: { GK: 4, DEF: 4, MID: 1, FWD: 0 }, // сухой матч при 60+ минутах
  goalsConcededPer: 2, // штраф за каждые N пропущенных
  goalsConcededPenalty: { GK: -1, DEF: -1, MID: 0, FWD: 0 },
  savesPer: 3, // бонус вратарю за каждые N сейвов
  savesPoints: 1,
  penaltySaved: 5,
  penaltyMissed: -2,
  yellowCard: -1,
  redCard: -3,
  ownGoal: -2,
  ratingBonus: [{ min: 8.5, points: 3 }, { min: 7.5, points: 2 }, { min: 7.0, points: 1 }],
  lowRating: { below: 6.0, points: -1 },
  captainMultiplier: 2,
};

export const DEFAULT_SETTINGS = {
  squad: { GK: 2, DEF: 6, MID: 6, FWD: 4 },
  startersCount: 11,
  formations: ['3-4-3', '3-5-2', '4-3-3', '4-4-2', '4-5-1', '5-3-2', '5-4-1'],
  clubLimit: 3,
  scoring: DEFAULT_SCORING,
  deadline: { weekday: 5, time: '21:00' }, // 0 = вс … 6 = сб, по часовому поясу лиги
  roundRobinCycles: 3,
  playoffTeams: 4,
  waivers: { type: 'reverse_standings', weekday: 3, time: '20:00' },
  draft: {
    mode: 'live',
    liveSeconds: 120,
    slowSeconds: 3 * 3600,
    nightPause: { enabled: true, start: '00:00', end: '09:00' },
    scheduledAt: null,
  },
  tradeDeadlineGameweek: 13,
  tradeVoteHours: 24,
  closeAfterHours: 24,
  reminderHoursBeforeDeadline: 2,
  guestAccess: false,
};

const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
const num = v => typeof v === 'number' && Number.isFinite(v);
const int = v => Number.isInteger(v);
const clock = v => typeof v === 'string' && /^\d{2}:\d{2}$/.test(v);
const perPos = v => isObj(v) && POSITIONS.every(p => num(v[p]));

/** Проверка настроек. Возвращает null или текст ошибки. */
export function settingsError(s) {
  if (!perPos(s.squad) || !POSITIONS.every(p => int(s.squad[p]) && s.squad[p] >= 0)) return 'squad: нужны целые числа GK/DEF/MID/FWD';
  if (!int(s.startersCount) || s.startersCount < 1) return 'startersCount: целое число';
  if (!Array.isArray(s.formations) || !s.formations.length || !s.formations.every(f => /^\d-\d-\d$/.test(f))) return 'formations: список вида "4-4-2"';
  if (s.formations.some(f => f.split('-').reduce((a, b) => a + +b, 1) !== s.startersCount)) return 'formations: сумма схемы + вратарь должна равняться startersCount';
  if (!int(s.clubLimit) || s.clubLimit < 1) return 'clubLimit: целое число > 0';
  const t = s.scoring;
  if (!isObj(t)) return 'scoring: объект';
  for (const k of ['appearance', 'appearance60', 'assist', 'savesPoints', 'penaltySaved', 'penaltyMissed', 'yellowCard', 'redCard', 'ownGoal', 'captainMultiplier']) {
    if (!num(t[k])) return `scoring.${k}: число`;
  }
  for (const k of ['goal', 'cleanSheet', 'goalsConcededPenalty']) if (!perPos(t[k])) return `scoring.${k}: числа GK/DEF/MID/FWD`;
  if (!int(t.goalsConcededPer) || t.goalsConcededPer < 1) return 'scoring.goalsConcededPer: целое > 0';
  if (!int(t.savesPer) || t.savesPer < 1) return 'scoring.savesPer: целое > 0';
  if (!Array.isArray(t.ratingBonus) || !t.ratingBonus.every(r => isObj(r) && num(r.min) && num(r.points))) return 'scoring.ratingBonus: список {min, points}';
  if (!isObj(t.lowRating) || !num(t.lowRating.below) || !num(t.lowRating.points)) return 'scoring.lowRating: {below, points}';
  if (!isObj(s.deadline) || !int(s.deadline.weekday) || s.deadline.weekday < 0 || s.deadline.weekday > 6 || !clock(s.deadline.time)) return 'deadline: {weekday 0–6, time "ЧЧ:ММ"}';
  if (!int(s.roundRobinCycles) || s.roundRobinCycles < 1) return 'roundRobinCycles: целое > 0';
  if (s.playoffTeams !== 2 && s.playoffTeams !== 4) return 'playoffTeams: 2 или 4';
  const w = s.waivers;
  if (!isObj(w) || w.type !== 'reverse_standings' || !int(w.weekday) || w.weekday < 0 || w.weekday > 6 || !clock(w.time)) return 'waivers: {weekday 0–6, time "ЧЧ:ММ"}';
  const d = s.draft;
  if (!isObj(d) || !['live', 'slow'].includes(d.mode)) return 'draft.mode: live или slow';
  if (!int(d.liveSeconds) || d.liveSeconds < 10 || !int(d.slowSeconds) || d.slowSeconds < 60) return 'draft: liveSeconds ≥ 10, slowSeconds ≥ 60';
  if (!isObj(d.nightPause) || typeof d.nightPause.enabled !== 'boolean' || !clock(d.nightPause.start) || !clock(d.nightPause.end)) return 'draft.nightPause: {enabled, start, end}';
  if (d.scheduledAt != null && Number.isNaN(Date.parse(d.scheduledAt))) return 'draft.scheduledAt: дата или null';
  if (!int(s.tradeDeadlineGameweek) || s.tradeDeadlineGameweek < 1) return 'tradeDeadlineGameweek: целое > 0';
  for (const k of ['tradeVoteHours', 'closeAfterHours', 'reminderHoursBeforeDeadline']) if (!num(s[k]) || s[k] <= 0) return `${k}: число > 0`;
  if (typeof s.guestAccess !== 'boolean') return 'guestAccess: true или false';
  return null;
}

/** Сливает сохранённые настройки с умолчаниями (на случай новых ключей) и проверяет их. */
export function parseSettings(raw) {
  const obj = isObj(raw) ? raw : {};
  const merged = {
    ...DEFAULT_SETTINGS,
    ...obj,
    scoring: { ...DEFAULT_SCORING, ...(obj.scoring || {}) },
    draft: { ...DEFAULT_SETTINGS.draft, ...(obj.draft || {}) },
    waivers: { ...DEFAULT_SETTINGS.waivers, ...(obj.waivers || {}) },
  };
  delete merged.telegramChatId;
  const err = settingsError(merged);
  if (err) throw new Error('Настройки: ' + err);
  return merged;
}

export function squadSize(s) {
  return s.squad.GK + s.squad.DEF + s.squad.MID + s.squad.FWD;
}
