function roundRobin(teamIds, cycles) {
  const ids = [...teamIds];
  if (ids.length % 2 === 1) ids.push(null);
  const n = ids.length;
  const base = [];
  let arr = [...ids];
  for (let r = 0; r < n - 1; r++) {
    const round = [];
    for (let i = 0; i < n / 2; i++) {
      const x = arr[i];
      const y = arr[n - 1 - i];
      if (x === null && y === null) continue;
      if (x === null) round.push({ a: y, b: null });
      else if (y === null) round.push({ a: x, b: null });
      else round.push(r % 2 === 0 ? { a: x, b: y } : { a: y, b: x });
    }
    base.push(round);
    arr = [arr[0], arr[n - 1], ...arr.slice(1, n - 1)];
  }
  const out = [];
  for (let c = 0; c < cycles; c++) {
    for (const round of base) out.push(round.map((p) => c % 2 === 1 && p.b ? { a: p.b, b: p.a } : p));
  }
  return out;
}
function median(values) {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
function outcome(x, y) {
  return x > y ? "W" : x < y ? "L" : "D";
}
function computeStandings(teamIds, results) {
  const rows = new Map(
    teamIds.map((id) => [id, { teamId: id, played: 0, won: 0, drawn: 0, lost: 0, points: 0, fantasyPoints: 0 }])
  );
  const apply = (id, mine, theirs) => {
    const r = rows.get(id);
    if (!r) return;
    r.played++;
    r.fantasyPoints += mine;
    const o = outcome(mine, theirs);
    if (o === "W") {
      r.won++;
      r.points += 3;
    } else if (o === "D") {
      r.drawn++;
      r.points += 1;
    } else r.lost++;
  };
  for (const m of results) {
    apply(m.a, m.scoreA, m.scoreB);
    if (m.b) apply(m.b, m.scoreB, m.scoreA);
  }
  const list = [...rows.values()];
  for (const r of list) r.fantasyPoints = Math.round(r.fantasyPoints * 10) / 10;
  const h2hPoints = (group) => {
    const pts = new Map([...group].map((id) => [id, 0]));
    for (const m of results) {
      if (!m.b || !group.has(m.a) || !group.has(m.b)) continue;
      const o = outcome(m.scoreA, m.scoreB);
      if (o === "W") pts.set(m.a, pts.get(m.a) + 3);
      else if (o === "L") pts.set(m.b, pts.get(m.b) + 3);
      else {
        pts.set(m.a, pts.get(m.a) + 1);
        pts.set(m.b, pts.get(m.b) + 1);
      }
    }
    return pts;
  };
  list.sort((x, y) => y.points - x.points || y.fantasyPoints - x.fantasyPoints);
  const out = [];
  for (let i = 0; i < list.length; ) {
    let j = i + 1;
    while (j < list.length && list[j].points === list[i].points && list[j].fantasyPoints === list[i].fantasyPoints) j++;
    const group = list.slice(i, j);
    if (group.length > 1) {
      const pts = h2hPoints(new Set(group.map((g) => g.teamId)));
      group.sort((x, y) => pts.get(y.teamId) - pts.get(x.teamId));
    }
    out.push(...group);
    i = j;
  }
  return out;
}
function playoffRoundsCount(playoffTeams) {
  return playoffTeams === 4 ? 2 : 1;
}
function playoffRound1(seeds, playoffTeams) {
  const p = [];
  const s = (i) => seeds[i];
  if (playoffTeams === 4 && seeds.length >= 4) {
    p.push({ stage: "semifinal", a: s(0), b: s(3), seedA: 1, seedB: 4 });
    p.push({ stage: "semifinal", a: s(1), b: s(2), seedA: 2, seedB: 3 });
  } else {
    p.push({ stage: "final", a: s(0), b: s(1), seedA: 1, seedB: 2 });
    if (seeds.length >= 4) p.push({ stage: "third_place", a: s(2), b: s(3), seedA: 3, seedB: 4 });
  }
  if (seeds.length >= 6) p.push({ stage: "consolation", a: s(4), b: s(5), seedA: 5, seedB: 6 });
  return p;
}
function playoffWinner(m) {
  const aWins = m.scoreA > m.scoreB || m.scoreA === m.scoreB && m.seedA < m.seedB;
  return aWins ? { winner: m.a, loser: m.b, winnerSeed: m.seedA, loserSeed: m.seedB } : { winner: m.b, loser: m.a, winnerSeed: m.seedB, loserSeed: m.seedA };
}
function playoffRound2(round1) {
  const semis = round1.filter((m) => m.stage === "semifinal").map(playoffWinner);
  const out = [];
  if (semis.length === 2) {
    const [x, y] = semis;
    out.push({ stage: "final", a: x.winner, b: y.winner, seedA: x.winnerSeed, seedB: y.winnerSeed });
    out.push({ stage: "third_place", a: x.loser, b: y.loser, seedA: x.loserSeed, seedB: y.loserSeed });
  }
  const cons = round1.find((m) => m.stage === "consolation");
  if (cons) out.push({ stage: "consolation", a: cons.a, b: cons.b, seedA: cons.seedA, seedB: cons.seedB });
  return out;
}
const STAGE_LABEL = {
  regular: "\u0420\u0435\u0433\u0443\u043B\u044F\u0440\u043A\u0430",
  semifinal: "\u041F\u043E\u043B\u0443\u0444\u0438\u043D\u0430\u043B",
  final: "\u0424\u0438\u043D\u0430\u043B",
  third_place: "\u0417\u0430 3-\u0435 \u043C\u0435\u0441\u0442\u043E",
  consolation: "\u0423\u0442\u0435\u0448\u0438\u0442\u0435\u043B\u044C\u043D\u044B\u0439 \u043A\u0443\u0431\u043E\u043A"
};
export {
  STAGE_LABEL,
  computeStandings,
  median,
  playoffRound1,
  playoffRound2,
  playoffRoundsCount,
  playoffWinner,
  roundRobin
};
