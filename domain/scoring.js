const EMPTY_STAT = {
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
  rating: null
};
function scoreMatch(stat, position, t) {
  const items = [];
  const add = (key, label, count, points2) => {
    if (count !== 0 && points2 !== 0) items.push({ key, label, count, points: points2 });
  };
  if (stat.minutes <= 0) return { points: 0, breakdown: [] };
  if (stat.minutes >= 60) add("app60", "\u0421\u044B\u0433\u0440\u0430\u043B 60+ \u043C\u0438\u043D", 1, t.appearance60);
  else add("app", "\u0412\u044B\u0445\u043E\u0434 \u043D\u0430 \u043F\u043E\u043B\u0435", 1, t.appearance);
  add("goal", "\u0413\u043E\u043B", stat.goals, stat.goals * t.goal[position]);
  add("assist", "\u041F\u0435\u0440\u0435\u0434\u0430\u0447\u0430", stat.assists, stat.assists * t.assist);
  if (stat.minutes >= 60 && stat.conceded === 0) add("cs", "\u0421\u0443\u0445\u043E\u0439 \u043C\u0430\u0442\u0447", 1, t.cleanSheet[position]);
  const concededBlocks = Math.floor(stat.conceded / t.goalsConcededPer);
  add("conceded", `\u041F\u0440\u043E\u043F\u0443\u0449\u0435\u043D\u043E (\u0437\u0430 \u043A\u0430\u0436\u0434\u044B\u0435 ${t.goalsConcededPer})`, concededBlocks, concededBlocks * t.goalsConcededPenalty[position]);
  if (position === "GK") {
    const saveBlocks = Math.floor(stat.saves / t.savesPer);
    add("saves", `\u0421\u0435\u0439\u0432\u044B (\u0437\u0430 \u043A\u0430\u0436\u0434\u044B\u0435 ${t.savesPer})`, saveBlocks, saveBlocks * t.savesPoints);
  }
  add("pensave", "\u041E\u0442\u0431\u0438\u0442\u044B\u0439 \u043F\u0435\u043D\u0430\u043B\u044C\u0442\u0438", stat.penaltySaved, stat.penaltySaved * t.penaltySaved);
  add("penmiss", "\u041D\u0435\u0437\u0430\u0431\u0438\u0442\u044B\u0439 \u043F\u0435\u043D\u0430\u043B\u044C\u0442\u0438", stat.penaltyMissed, stat.penaltyMissed * t.penaltyMissed);
  add("yc", "\u0416\u041A", stat.yellow, stat.yellow * t.yellowCard);
  add("rc", "\u041A\u041A", stat.red, stat.red * t.redCard);
  add("og", "\u0410\u0432\u0442\u043E\u0433\u043E\u043B", stat.ownGoals, stat.ownGoals * t.ownGoal);
  if (stat.rating != null) {
    const sorted = [...t.ratingBonus].sort((a, b) => b.min - a.min);
    const row = sorted.find((r) => stat.rating >= r.min);
    if (row) add("rating", `\u041E\u0446\u0435\u043D\u043A\u0430 ${stat.rating.toFixed(1)}`, 1, row.points);
    else if (stat.rating < t.lowRating.below) add("rating", `\u041E\u0446\u0435\u043D\u043A\u0430 ${stat.rating.toFixed(1)}`, 1, t.lowRating.points);
  }
  const points = items.reduce((s, x) => s + x.points, 0);
  return { points, breakdown: items };
}
function scoreGameweek(stats, position, t) {
  let points = 0;
  let minutes = 0;
  const breakdown = [];
  stats.forEach((s, i) => {
    const r = scoreMatch(s, position, t);
    points += r.points;
    minutes += s.minutes;
    for (const b of r.breakdown) breakdown.push({ ...b, match: i });
  });
  return { points, minutes, breakdown };
}
export {
  EMPTY_STAT,
  scoreGameweek,
  scoreMatch
};
