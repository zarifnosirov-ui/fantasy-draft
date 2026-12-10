/** Календарь H2H, турнирная таблица и плей-офф. */

export type Pairing = { a: string; b: string | null }; // b = null → матч против медианы тура

/** Круговая система (метод «круга»), `cycles` кругов. При нечётном числе команд — матч с медианой. */
export function roundRobin(teamIds: string[], cycles: number): Pairing[][] {
  const ids: (string | null)[] = [...teamIds];
  if (ids.length % 2 === 1) ids.push(null);
  const n = ids.length;
  const base: Pairing[][] = [];
  let arr = [...ids];
  for (let r = 0; r < n - 1; r++) {
    const round: Pairing[] = [];
    for (let i = 0; i < n / 2; i++) {
      const x = arr[i];
      const y = arr[n - 1 - i];
      if (x === null && y === null) continue;
      if (x === null) round.push({ a: y!, b: null });
      else if (y === null) round.push({ a: x, b: null });
      else round.push(r % 2 === 0 ? { a: x, b: y } : { a: y, b: x });
    }
    base.push(round);
    arr = [arr[0], arr[n - 1], ...arr.slice(1, n - 1)];
  }
  const out: Pairing[][] = [];
  for (let c = 0; c < cycles; c++) {
    for (const round of base) out.push(round.map((p) => (c % 2 === 1 && p.b ? { a: p.b, b: p.a } : p)));
  }
  return out;
}

export function median(values: number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export type MatchResult = { a: string; b: string | null; scoreA: number; scoreB: number };

export type StandingRow = {
  teamId: string;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  points: number;
  fantasyPoints: number;
};

function outcome(x: number, y: number): "W" | "D" | "L" {
  return x > y ? "W" : x < y ? "L" : "D";
}

/** Таблица: 3/1/0, при равенстве — сумма фэнтези-очков, затем личные встречи. */
export function computeStandings(teamIds: string[], results: MatchResult[]): StandingRow[] {
  const rows = new Map<string, StandingRow>(
    teamIds.map((id) => [id, { teamId: id, played: 0, won: 0, drawn: 0, lost: 0, points: 0, fantasyPoints: 0 }]),
  );
  const apply = (id: string, mine: number, theirs: number) => {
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

  const h2hPoints = (group: Set<string>) => {
    const pts = new Map<string, number>([...group].map((id) => [id, 0]));
    for (const m of results) {
      if (!m.b || !group.has(m.a) || !group.has(m.b)) continue;
      const o = outcome(m.scoreA, m.scoreB);
      if (o === "W") pts.set(m.a, pts.get(m.a)! + 3);
      else if (o === "L") pts.set(m.b, pts.get(m.b)! + 3);
      else {
        pts.set(m.a, pts.get(m.a)! + 1);
        pts.set(m.b, pts.get(m.b)! + 1);
      }
    }
    return pts;
  };

  list.sort((x, y) => y.points - x.points || y.fantasyPoints - x.fantasyPoints);
  // личные встречи внутри групп с полным равенством
  const out: StandingRow[] = [];
  for (let i = 0; i < list.length; ) {
    let j = i + 1;
    while (j < list.length && list[j].points === list[i].points && list[j].fantasyPoints === list[i].fantasyPoints) j++;
    const group = list.slice(i, j);
    if (group.length > 1) {
      const pts = h2hPoints(new Set(group.map((g) => g.teamId)));
      group.sort((x, y) => pts.get(y.teamId)! - pts.get(x.teamId)!);
    }
    out.push(...group);
    i = j;
  }
  return out;
}

export type PlayoffStage = "semifinal" | "final" | "third_place" | "consolation";
export type PlayoffPairing = { stage: PlayoffStage; a: string; b: string; seedA: number; seedB: number };

export function playoffRoundsCount(playoffTeams: number): number {
  return playoffTeams === 4 ? 2 : 1;
}

/** Первый раунд плей-офф по итоговой таблице (seeds — id команд в порядке мест). */
export function playoffRound1(seeds: string[], playoffTeams: number): PlayoffPairing[] {
  const p: PlayoffPairing[] = [];
  const s = (i: number) => seeds[i];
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

export type PlayedPairing = PlayoffPairing & { scoreA: number; scoreB: number };

/** Победитель пары плей-офф; при равенстве проходит команда с более высоким посевом. */
export function playoffWinner(m: PlayedPairing): { winner: string; loser: string; winnerSeed: number; loserSeed: number } {
  const aWins = m.scoreA > m.scoreB || (m.scoreA === m.scoreB && m.seedA < m.seedB);
  return aWins
    ? { winner: m.a, loser: m.b, winnerSeed: m.seedA, loserSeed: m.seedB }
    : { winner: m.b, loser: m.a, winnerSeed: m.seedB, loserSeed: m.seedA };
}

/** Второй раунд: финал, матч за 3-е место и второй матч утешительного кубка (по сумме двух туров). */
export function playoffRound2(round1: PlayedPairing[]): PlayoffPairing[] {
  const semis = round1.filter((m) => m.stage === "semifinal").map(playoffWinner);
  const out: PlayoffPairing[] = [];
  if (semis.length === 2) {
    const [x, y] = semis;
    out.push({ stage: "final", a: x.winner, b: y.winner, seedA: x.winnerSeed, seedB: y.winnerSeed });
    out.push({ stage: "third_place", a: x.loser, b: y.loser, seedA: x.loserSeed, seedB: y.loserSeed });
  }
  const cons = round1.find((m) => m.stage === "consolation");
  if (cons) out.push({ stage: "consolation", a: cons.a, b: cons.b, seedA: cons.seedA, seedB: cons.seedB });
  return out;
}

export const STAGE_LABEL: Record<string, string> = {
  regular: "Регулярка",
  semifinal: "Полуфинал",
  final: "Финал",
  third_place: "За 3-е место",
  consolation: "Утешительный кубок",
};
