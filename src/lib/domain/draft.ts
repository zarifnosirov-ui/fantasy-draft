import type { LeagueSettings, Position } from "./settings";
import { POSITION_LABEL, POSITIONS, squadSize } from "./settings";

export type RosterPlayer = { id: string; position: Position; clubId: string };
export type RankedPlayer = RosterPlayer & { rank: number }; // меньше rank — выше в рейтинге

/** Номер пика (1..) → индекс команды в порядке драфта (змейка). */
export function snakeTeamIndex(pickNo: number, teamsCount: number): number {
  const round = Math.ceil(pickNo / teamsCount);
  const idx = (pickNo - 1) % teamsCount;
  return round % 2 === 1 ? idx : teamsCount - 1 - idx;
}

export function pickRound(pickNo: number, teamsCount: number): number {
  return Math.ceil(pickNo / teamsCount);
}

export function totalPicks(settings: LeagueSettings, teamsCount: number): number {
  return squadSize(settings) * teamsCount;
}

/** Полная сетка: для каждого пика — id команды. */
export function snakeBoard(order: string[], rounds: number): { pickNo: number; round: number; teamId: string }[] {
  const n = order.length;
  const out = [];
  for (let p = 1; p <= rounds * n; p++) {
    out.push({ pickNo: p, round: pickRound(p, n), teamId: order[snakeTeamIndex(p, n)] });
  }
  return out;
}

export function positionCounts(roster: Pick<RosterPlayer, "position">[]): Record<Position, number> {
  const c: Record<Position, number> = { GK: 0, DEF: 0, MID: 0, FWD: 0 };
  for (const p of roster) c[p.position]++;
  return c;
}

/**
 * Можно ли добавить игрока в состав. Возвращает null или текст причины.
 * Используется и в драфте, и в заявках (после отчисления).
 */
export function addBlockReason(
  roster: RosterPlayer[],
  candidate: RosterPlayer,
  settings: LeagueSettings,
): string | null {
  if (roster.some((p) => p.id === candidate.id)) return "Игрок уже в составе";
  const counts = positionCounts(roster);
  if (counts[candidate.position] >= settings.squad[candidate.position]) {
    return `Позиция ${POSITION_LABEL[candidate.position]} заполнена (${settings.squad[candidate.position]})`;
  }
  const fromClub = roster.filter((p) => p.clubId === candidate.clubId).length;
  if (fromClub >= settings.clubLimit) return `Лимит ${settings.clubLimit} игрока из одного клуба`;
  return null;
}

/** Проверка, что состав полностью соответствует настройкам (после обмена или заявки). */
export function rosterViolation(roster: RosterPlayer[], settings: LeagueSettings): string | null {
  const counts = positionCounts(roster);
  for (const pos of POSITIONS) {
    if (counts[pos] !== settings.squad[pos]) {
      return `В составе должно быть ${settings.squad[pos]} ${POSITION_LABEL[pos]}, получится ${counts[pos]}`;
    }
  }
  const byClub = new Map<string, number>();
  for (const p of roster) byClub.set(p.clubId, (byClub.get(p.clubId) ?? 0) + 1);
  for (const n of byClub.values()) {
    if (n > settings.clubLimit) return `Больше ${settings.clubLimit} игроков из одного клуба`;
  }
  return null;
}

/**
 * Автовыбор: первый доступный из списка пожеланий, иначе лучший по рейтингу
 * игрок на позицию, которой больше всего не хватает.
 */
export function chooseAutopick(
  wishlist: string[],
  available: RankedPlayer[],
  roster: RosterPlayer[],
  settings: LeagueSettings,
): RankedPlayer | null {
  const byId = new Map(available.map((p) => [p.id, p]));
  for (const id of wishlist) {
    const p = byId.get(id);
    if (p && !addBlockReason(roster, p, settings)) return p;
  }
  const counts = positionCounts(roster);
  const needs = POSITIONS.map((pos) => ({
    pos,
    missing: settings.squad[pos] - counts[pos],
    ratio: (settings.squad[pos] - counts[pos]) / settings.squad[pos],
  }))
    .filter((x) => x.missing > 0)
    .sort((a, b) => b.ratio - a.ratio || b.missing - a.missing);
  const sorted = [...available].sort((a, b) => a.rank - b.rank);
  for (const need of needs) {
    const p = sorted.find((x) => x.position === need.pos && !addBlockReason(roster, x, settings));
    if (p) return p;
  }
  return null;
}

/** Честный жребий порядка драфта (Фишер — Йетс). */
export function shuffle<T>(items: T[], random: () => number = Math.random): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
