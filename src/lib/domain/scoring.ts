import type { Position, ScoringTable } from "./settings";

export type MatchStat = {
  minutes: number;
  goals: number;
  assists: number;
  /** Пропущено командой за матч. */
  conceded: number;
  saves: number;
  penaltySaved: number;
  penaltyMissed: number;
  yellow: number;
  red: number;
  ownGoals: number;
  rating: number | null;
};

export type BreakdownItem = { key: string; label: string; count: number; points: number };
export type ScoreResult = { points: number; breakdown: BreakdownItem[] };

export const EMPTY_STAT: MatchStat = {
  minutes: 0,
  goals: 0,
  assists: 0,
  conceded: 0,
  saves: 0,
  penaltySaved: 0,
  penaltyMissed: 0,
  yellow: 0,
  red: 0,
  ownGoals: 0,
  rating: null,
};

/** Очки игрока за один матч с расшифровкой по событиям. */
export function scoreMatch(stat: MatchStat, position: Position, t: ScoringTable): ScoreResult {
  const items: BreakdownItem[] = [];
  const add = (key: string, label: string, count: number, points: number) => {
    if (count !== 0 && points !== 0) items.push({ key, label, count, points });
  };
  if (stat.minutes <= 0) return { points: 0, breakdown: [] };

  if (stat.minutes >= 60) add("app60", "Сыграл 60+ мин", 1, t.appearance60);
  else add("app", "Выход на поле", 1, t.appearance);

  add("goal", "Гол", stat.goals, stat.goals * t.goal[position]);
  add("assist", "Передача", stat.assists, stat.assists * t.assist);

  if (stat.minutes >= 60 && stat.conceded === 0) add("cs", "Сухой матч", 1, t.cleanSheet[position]);
  const concededBlocks = Math.floor(stat.conceded / t.goalsConcededPer);
  add("conceded", `Пропущено (за каждые ${t.goalsConcededPer})`, concededBlocks, concededBlocks * t.goalsConcededPenalty[position]);

  if (position === "GK") {
    const saveBlocks = Math.floor(stat.saves / t.savesPer);
    add("saves", `Сейвы (за каждые ${t.savesPer})`, saveBlocks, saveBlocks * t.savesPoints);
  }
  add("pensave", "Отбитый пенальти", stat.penaltySaved, stat.penaltySaved * t.penaltySaved);
  add("penmiss", "Незабитый пенальти", stat.penaltyMissed, stat.penaltyMissed * t.penaltyMissed);
  add("yc", "ЖК", stat.yellow, stat.yellow * t.yellowCard);
  add("rc", "КК", stat.red, stat.red * t.redCard);
  add("og", "Автогол", stat.ownGoals, stat.ownGoals * t.ownGoal);

  if (stat.rating != null) {
    const sorted = [...t.ratingBonus].sort((a, b) => b.min - a.min);
    const row = sorted.find((r) => stat.rating! >= r.min);
    if (row) add("rating", `Оценка ${stat.rating.toFixed(1)}`, 1, row.points);
    else if (stat.rating < t.lowRating.below) add("rating", `Оценка ${stat.rating.toFixed(1)}`, 1, t.lowRating.points);
  }

  const points = items.reduce((s, x) => s + x.points, 0);
  return { points, breakdown: items };
}

/** Очки игрока за тур: сумма по всем матчам тура (двойной тур — два матча). */
export function scoreGameweek(stats: MatchStat[], position: Position, t: ScoringTable) {
  let points = 0;
  let minutes = 0;
  const breakdown: (BreakdownItem & { match: number })[] = [];
  stats.forEach((s, i) => {
    const r = scoreMatch(s, position, t);
    points += r.points;
    minutes += s.minutes;
    for (const b of r.breakdown) breakdown.push({ ...b, match: i });
  });
  return { points, minutes, breakdown };
}
