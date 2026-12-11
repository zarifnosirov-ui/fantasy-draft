const DEFAULT_TZ = "Asia/Dushanbe";
const dtfCache = /* @__PURE__ */ new Map();
function dtf(tz) {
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
      weekday: "short"
    });
    dtfCache.set(tz, f);
  }
  return f;
}
const WD = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
function zonedParts(date, tz) {
  const p = {};
  for (const x of dtf(tz).formatToParts(date)) p[x.type] = x.value;
  return {
    year: +p.year,
    month: +p.month,
    day: +p.day,
    hour: +p.hour,
    minute: +p.minute,
    second: +p.second,
    weekday: WD[p.weekday]
  };
}
function offsetMinutes(date, tz) {
  const p = zonedParts(date, tz);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUtc - Math.floor(date.getTime() / 1e3) * 1e3) / 6e4);
}
function zonedToUtc(year, month, day, hour, minute, tz) {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  let off = offsetMinutes(new Date(guess), tz);
  let result = guess - off * 6e4;
  const off2 = offsetMinutes(new Date(result), tz);
  if (off2 !== off) {
    off = off2;
    result = guess - off * 6e4;
  }
  return new Date(result);
}
function parseClock(hhmm) {
  const [h, m] = hhmm.split(":").map(Number);
  return [h, m];
}
function nextWeekly(after, weekday, hhmm, tz) {
  const [h, m] = parseClock(hhmm);
  const p = zonedParts(after, tz);
  for (let add = 0; add <= 7; add++) {
    const base2 = new Date(Date.UTC(p.year, p.month - 1, p.day + add));
    const wd = base2.getUTCDay();
    if (wd !== weekday) continue;
    const cand = zonedToUtc(base2.getUTCFullYear(), base2.getUTCMonth() + 1, base2.getUTCDate(), h, m, tz);
    if (cand.getTime() > after.getTime()) return cand;
  }
  const base = new Date(Date.UTC(p.year, p.month - 1, p.day + 7));
  return zonedToUtc(base.getUTCFullYear(), base.getUTCMonth() + 1, base.getUTCDate(), h, m, tz);
}
function nextDaily(after, hhmm, tz) {
  const [h, m] = parseClock(hhmm);
  const p = zonedParts(after, tz);
  for (let add = 0; add <= 2; add++) {
    const base = new Date(Date.UTC(p.year, p.month - 1, p.day + add));
    const cand = zonedToUtc(base.getUTCFullYear(), base.getUTCMonth() + 1, base.getUTCDate(), h, m, tz);
    if (cand.getTime() > after.getTime()) return cand;
  }
  throw new Error("unreachable");
}
function minutesOfDay(hhmm) {
  const [h, m] = parseClock(hhmm);
  return h * 60 + m;
}
function inNightPause(date, start, end, tz) {
  const p = zonedParts(date, tz);
  const t = p.hour * 60 + p.minute;
  const s = minutesOfDay(start);
  const e = minutesOfDay(end);
  if (s === e) return false;
  return s < e ? t >= s && t < e : t >= s || t < e;
}
function pickDeadline(from, seconds, pause, tz) {
  if (!pause || !pause.enabled || pause.start === pause.end) return new Date(from.getTime() + seconds * 1e3);
  let t = from;
  let remaining = seconds * 1e3;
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
function formatLeagueTime(iso, tz, withDate = true) {
  if (!iso) return "\u2014";
  const d = typeof iso === "string" ? new Date(iso) : iso;
  return new Intl.DateTimeFormat("ru-RU", {
    timeZone: tz,
    ...withDate ? { day: "numeric", month: "short", weekday: "short" } : {},
    hour: "2-digit",
    minute: "2-digit"
  }).format(d);
}
export {
  DEFAULT_TZ,
  formatLeagueTime,
  inNightPause,
  nextDaily,
  nextWeekly,
  pickDeadline,
  zonedParts,
  zonedToUtc
};
