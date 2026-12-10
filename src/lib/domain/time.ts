/**
 * Работа со временем лиги. В базе всё хранится в UTC,
 * а дедлайны и ночная пауза задаются по часовому поясу лиги.
 */

export const DEFAULT_TZ = "Asia/Dushanbe";

type Parts = { year: number; month: number; day: number; hour: number; minute: number; second: number; weekday: number };

const dtfCache = new Map<string, Intl.DateTimeFormat>();
function dtf(tz: string) {
  let f = dtfCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      weekday: "short",
    });
    dtfCache.set(tz, f);
  }
  return f;
}

const WD: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function zonedParts(date: Date, tz: string): Parts {
  const p: Record<string, string> = {};
  for (const x of dtf(tz).formatToParts(date)) p[x.type] = x.value;
  return {
    year: +p.year,
    month: +p.month,
    day: +p.day,
    hour: +p.hour,
    minute: +p.minute,
    second: +p.second,
    weekday: WD[p.weekday],
  };
}

/** Смещение пояса относительно UTC в минутах для момента date. */
function offsetMinutes(date: Date, tz: string): number {
  const p = zonedParts(date, tz);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUtc - Math.floor(date.getTime() / 1000) * 1000) / 60000);
}

/** Локальное время в поясе tz → момент UTC. */
export function zonedToUtc(year: number, month: number, day: number, hour: number, minute: number, tz: string): Date {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  let off = offsetMinutes(new Date(guess), tz);
  let result = guess - off * 60000;
  const off2 = offsetMinutes(new Date(result), tz);
  if (off2 !== off) {
    off = off2;
    result = guess - off * 60000;
  }
  return new Date(result);
}

function parseClock(hhmm: string): [number, number] {
  const [h, m] = hhmm.split(":").map(Number);
  return [h, m];
}

/** Ближайший момент строго после `after`, когда в поясе tz наступает weekday + hh:mm. */
export function nextWeekly(after: Date, weekday: number, hhmm: string, tz: string): Date {
  const [h, m] = parseClock(hhmm);
  const p = zonedParts(after, tz);
  for (let add = 0; add <= 7; add++) {
    const base = new Date(Date.UTC(p.year, p.month - 1, p.day + add));
    const wd = base.getUTCDay();
    if (wd !== weekday) continue;
    const cand = zonedToUtc(base.getUTCFullYear(), base.getUTCMonth() + 1, base.getUTCDate(), h, m, tz);
    if (cand.getTime() > after.getTime()) return cand;
  }
  // на случай, если в тот же день время уже прошло
  const base = new Date(Date.UTC(p.year, p.month - 1, p.day + 7));
  return zonedToUtc(base.getUTCFullYear(), base.getUTCMonth() + 1, base.getUTCDate(), h, m, tz);
}

/** Ближайший момент строго после `after`, когда наступает hh:mm по поясу tz. */
export function nextDaily(after: Date, hhmm: string, tz: string): Date {
  const [h, m] = parseClock(hhmm);
  const p = zonedParts(after, tz);
  for (let add = 0; add <= 2; add++) {
    const base = new Date(Date.UTC(p.year, p.month - 1, p.day + add));
    const cand = zonedToUtc(base.getUTCFullYear(), base.getUTCMonth() + 1, base.getUTCDate(), h, m, tz);
    if (cand.getTime() > after.getTime()) return cand;
  }
  throw new Error("unreachable");
}

function minutesOfDay(hhmm: string) {
  const [h, m] = parseClock(hhmm);
  return h * 60 + m;
}

/** Попадает ли момент в ночную паузу [start, end) по поясу tz (пауза может переходить через полночь). */
export function inNightPause(date: Date, start: string, end: string, tz: string): boolean {
  const p = zonedParts(date, tz);
  const t = p.hour * 60 + p.minute;
  const s = minutesOfDay(start);
  const e = minutesOfDay(end);
  if (s === e) return false;
  return s < e ? t >= s && t < e : t >= s || t < e;
}

/**
 * Дедлайн хода драфта: `seconds` «рабочего» времени, начиная с `from`.
 * Если включена ночная пауза, таймер во время паузы не идёт.
 */
export function pickDeadline(
  from: Date,
  seconds: number,
  pause: { enabled: boolean; start: string; end: string } | null,
  tz: string,
): Date {
  if (!pause || !pause.enabled || pause.start === pause.end) return new Date(from.getTime() + seconds * 1000);
  let t = from;
  let remaining = seconds * 1000;
  for (let guard = 0; guard < 400; guard++) {
    if (inNightPause(t, pause.start, pause.end, tz)) {
      t = nextDaily(t, pause.end, tz);
    }
    const pauseStart = nextDaily(t, pause.start, tz);
    const room = pauseStart.getTime() - t.getTime();
    if (remaining <= room) return new Date(t.getTime() + remaining);
    remaining -= room;
    t = pauseStart;
  }
  throw new Error("pickDeadline: too many iterations");
}

export function formatLeagueTime(iso: string | Date | null | undefined, tz: string, withDate = true): string {
  if (!iso) return "—";
  const d = typeof iso === "string" ? new Date(iso) : iso;
  return new Intl.DateTimeFormat("ru-RU", {
    timeZone: tz,
    ...(withDate ? { day: "numeric", month: "short", weekday: "short" } : {}),
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}
