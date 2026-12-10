import type { LeagueSettings, Position } from "./settings";

export type Lineup = {
  formation: string;
  starters: string[];
  bench: string[];
  captainId: string | null;
  viceId: string | null;
};

export type Formation = { DEF: number; MID: number; FWD: number };

export function parseFormation(f: string): Formation {
  const [DEF, MID, FWD] = f.split("-").map(Number);
  return { DEF, MID, FWD };
}

export function formationOf(starterPositions: Position[]): string {
  const c = { DEF: 0, MID: 0, FWD: 0 };
  for (const p of starterPositions) if (p !== "GK") c[p]++;
  return `${c.DEF}-${c.MID}-${c.FWD}`;
}

/** Проверка состава на тур. Возвращает null или текст ошибки. */
export function validateLineup(
  lineup: Lineup,
  roster: Map<string, Position>,
  settings: LeagueSettings,
): string | null {
  if (!settings.formations.includes(lineup.formation)) return `Схема ${lineup.formation} не разрешена`;
  const all = [...lineup.starters, ...lineup.bench];
  if (new Set(all).size !== all.length) return "Игрок указан дважды";
  if (lineup.starters.length !== settings.startersCount) return `В старте должно быть ${settings.startersCount} игроков`;
  for (const id of all) if (!roster.has(id)) return "В составе есть игрок не из вашей команды";
  if (all.length !== roster.size) return "Все игроки команды должны быть в старте или на скамейке";
  const pos = lineup.starters.map((id) => roster.get(id)!);
  const gk = pos.filter((p) => p === "GK").length;
  if (gk !== 1) return "В старте должен быть ровно 1 вратарь";
  if (formationOf(pos) !== lineup.formation) return `Стартовый состав не соответствует схеме ${lineup.formation}`;
  if (!lineup.captainId || !lineup.starters.includes(lineup.captainId)) return "Выберите капитана из стартового состава";
  if (!lineup.viceId || !lineup.starters.includes(lineup.viceId)) return "Выберите вице-капитана из стартового состава";
  if (lineup.captainId === lineup.viceId) return "Капитан и вице-капитан должны быть разными";
  return null;
}

/**
 * Состав по умолчанию: первая подходящая схема из списка (с приоритетом 4-4-2 / 4-3-3),
 * игроки в порядке рейтинга. Скамейка: сначала запасной вратарь, потом остальные по рейтингу.
 */
export function defaultLineup(
  roster: { id: string; position: Position; rank: number }[],
  settings: LeagueSettings,
): Lineup | null {
  const byPos = (p: Position) => roster.filter((x) => x.position === p).sort((a, b) => a.rank - b.rank);
  const prefer = ["4-4-2", "4-3-3", ...settings.formations];
  for (const f of prefer) {
    if (!settings.formations.includes(f)) continue;
    const fm = parseFormation(f);
    const gks = byPos("GK");
    const defs = byPos("DEF");
    const mids = byPos("MID");
    const fwds = byPos("FWD");
    if (gks.length < 1 || defs.length < fm.DEF || mids.length < fm.MID || fwds.length < fm.FWD) continue;
    const starters = [gks[0], ...defs.slice(0, fm.DEF), ...mids.slice(0, fm.MID), ...fwds.slice(0, fm.FWD)];
    const startSet = new Set(starters.map((x) => x.id));
    const rest = roster.filter((x) => !startSet.has(x.id));
    const bench = [
      ...rest.filter((x) => x.position === "GK"),
      ...rest.filter((x) => x.position !== "GK").sort((a, b) => a.rank - b.rank),
    ];
    const outfield = starters.filter((x) => x.position !== "GK").sort((a, b) => a.rank - b.rank);
    return {
      formation: f,
      starters: starters.map((x) => x.id),
      bench: bench.map((x) => x.id),
      captainId: outfield[0]?.id ?? null,
      viceId: outfield[1]?.id ?? null,
    };
  }
  return null;
}

/**
 * Чинит состав после изменения ростера (заявка, обмен): новые игроки встают
 * на место ушедших той же позиции; если это невозможно — строится состав по умолчанию.
 */
export function repairLineup(
  lineup: Lineup | null,
  roster: { id: string; position: Position; rank: number }[],
  settings: LeagueSettings,
): Lineup | null {
  if (!lineup) return defaultLineup(roster, settings);
  const posMap = new Map(roster.map((r) => [r.id, r.position]));
  if (!validateLineup(lineup, posMap, settings)) return lineup;
  const present = new Set(roster.map((r) => r.id));
  const known = new Set([...lineup.starters, ...lineup.bench]);
  const newcomers = roster.filter((r) => !known.has(r.id));
  // ушедших заменяем новичками по очереди; если схема сломается — строим состав по умолчанию
  const replace = (ids: string[]) =>
    ids.map((id) => {
      if (present.has(id)) return id;
      const n = newcomers.shift();
      return n ? n.id : id;
    });
  const fixed: Lineup = {
    ...lineup,
    starters: replace(lineup.starters),
    bench: [...replace(lineup.bench), ...newcomers.map((n) => n.id)],
  };
  if (fixed.starters.every((id) => posMap.has(id))) fixed.formation = formationOf(fixed.starters.map((id) => posMap.get(id)!));
  if (!fixed.captainId || !present.has(fixed.captainId)) fixed.captainId = null;
  if (!fixed.viceId || !present.has(fixed.viceId)) fixed.viceId = null;
  const starterOutfield = fixed.starters.filter((id) => posMap.get(id) !== "GK");
  if (!fixed.captainId) fixed.captainId = starterOutfield.find((id) => id !== fixed.viceId) ?? null;
  if (!fixed.viceId) fixed.viceId = starterOutfield.find((id) => id !== fixed.captainId) ?? null;
  if (!validateLineup(fixed, posMap, settings)) return fixed;
  return defaultLineup(roster, settings);
}

export type AutoSubResult = { starters: string[]; subs: { out: string; in: string }[] };

/**
 * Автозамены после окончания всех матчей тура: стартовый игрок без минут заменяется
 * первым игравшим со скамейки (по порядку), если итоговая схема остаётся разрешённой.
 * Вратаря меняет только вратарь.
 */
export function applyAutoSubs(
  lineup: Lineup,
  positions: Map<string, Position>,
  minutes: Map<string, number>,
  settings: LeagueSettings,
): AutoSubResult {
  const starters = [...lineup.starters];
  const used = new Set<string>();
  const subs: { out: string; in: string }[] = [];
  const played = (id: string) => (minutes.get(id) ?? 0) > 0;

  for (let i = 0; i < starters.length; i++) {
    const out = starters[i];
    if (played(out)) continue;
    const outPos = positions.get(out)!;
    for (const cand of lineup.bench) {
      if (used.has(cand) || !played(cand)) continue;
      const candPos = positions.get(cand)!;
      if ((outPos === "GK") !== (candPos === "GK")) continue;
      const trial = [...starters];
      trial[i] = cand;
      if (outPos !== "GK" && !settings.formations.includes(formationOf(trial.map((id) => positions.get(id)!)))) continue;
      starters[i] = cand;
      used.add(cand);
      subs.push({ out, in: cand });
      break;
    }
  }
  return { starters, subs };
}

/** Очки команды за тур: стартовый XI (после автозамен) + множитель капитана. */
export function teamTotal(
  starters: string[],
  points: Map<string, number>,
  minutes: Map<string, number>,
  captainId: string | null,
  viceId: string | null,
  multiplier: number,
): { total: number; captainApplied: string | null } {
  let total = 0;
  for (const id of starters) total += points.get(id) ?? 0;
  let captainApplied: string | null = null;
  if (captainId && starters.includes(captainId) && (minutes.get(captainId) ?? 0) > 0) captainApplied = captainId;
  else if (viceId && starters.includes(viceId) && (minutes.get(viceId) ?? 0) > 0) captainApplied = viceId;
  if (captainApplied) total += (points.get(captainApplied) ?? 0) * (multiplier - 1);
  return { total, captainApplied };
}
