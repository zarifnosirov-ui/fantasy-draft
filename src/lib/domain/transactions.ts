import type { LeagueSettings } from "./settings";
import { rosterViolation, type RosterPlayer } from "./draft";

export type Claim = { id: string; teamId: string; addId: string; dropId: string; priority: number };
export type ClaimOutcome = { id: string; status: "won" | "failed"; reason?: string };

/**
 * Разбор заявок. teamOrder — порядок приоритета (обратный порядок таблицы).
 * Проходы по кругу: в каждом проходе команда получает свою лучшую выполнимую заявку.
 */
export function processWaivers(
  teamOrder: string[],
  claims: Claim[],
  rosters: Map<string, RosterPlayer[]>,
  pool: Map<string, RosterPlayer>,
  owned: Set<string>,
  settings: LeagueSettings,
): { outcomes: ClaimOutcome[]; executed: Claim[] } {
  const pending = new Map<string, Claim[]>();
  for (const t of teamOrder) pending.set(t, claims.filter((c) => c.teamId === t).sort((a, b) => a.priority - b.priority));
  const outcomes: ClaimOutcome[] = [];
  const executed: Claim[] = [];
  const ownedNow = new Set(owned);
  const rostersNow = new Map([...rosters].map(([k, v]) => [k, [...v]]));

  let progress = true;
  while (progress) {
    progress = false;
    for (const teamId of teamOrder) {
      const list = pending.get(teamId)!;
      while (list.length) {
        const c = list.shift()!;
        const roster = rostersNow.get(teamId) ?? [];
        const add = pool.get(c.addId);
        let reason: string | null = null;
        if (!add) reason = "Игрок не найден";
        else if (ownedNow.has(c.addId)) reason = "Игрок уже в другой команде";
        else if (!roster.some((p) => p.id === c.dropId)) reason = "Отчисляемого игрока уже нет в составе";
        else reason = rosterViolation([...roster.filter((p) => p.id !== c.dropId), add], settings);
        if (reason) {
          outcomes.push({ id: c.id, status: "failed", reason });
          continue;
        }
        rostersNow.set(teamId, [...roster.filter((p) => p.id !== c.dropId), add!]);
        ownedNow.delete(c.dropId);
        ownedNow.add(c.addId);
        outcomes.push({ id: c.id, status: "won" });
        executed.push(c);
        progress = true;
        break;
      }
    }
  }
  return { outcomes, executed };
}

/** Проверка обмена: оба состава после обмена должны соответствовать настройкам. */
export function validateTrade(
  rosterA: RosterPlayer[],
  rosterB: RosterPlayer[],
  giveA: string[],
  giveB: string[],
  settings: LeagueSettings,
): string | null {
  if (!giveA.length || !giveB.length) return "С каждой стороны должен быть хотя бы один игрок";
  if (!giveA.every((id) => rosterA.some((p) => p.id === id))) return "Игрока предлагающей стороны уже нет в составе";
  if (!giveB.every((id) => rosterB.some((p) => p.id === id))) return "Игрока второй стороны уже нет в составе";
  const outA = rosterA.filter((p) => giveA.includes(p.id));
  const outB = rosterB.filter((p) => giveB.includes(p.id));
  const newA = [...rosterA.filter((p) => !giveA.includes(p.id)), ...outB];
  const newB = [...rosterB.filter((p) => !giveB.includes(p.id)), ...outA];
  const va = rosterViolation(newA, settings);
  if (va) return `Ваша команда: ${va}`;
  const vb = rosterViolation(newB, settings);
  if (vb) return `Команда партнёра: ${vb}`;
  return null;
}

/** Итог голосования: обмен отменяется, если против большинство незаинтересованных менеджеров. */
export function tradeVetoed(againstVotes: number, uninterestedManagers: number): boolean {
  return againstVotes > uninterestedManagers / 2;
}

/**
 * Режим транзакций по времени:
 * - после дедлайна тура и до разбора заявок — только заявки;
 * - после разбора и до следующего дедлайна — свободные агенты сразу, кто первый.
 */
export function transactionMode(lastDeadlinePassed: boolean, waiversProcessedForCurrent: boolean): "claims" | "free" {
  if (!lastDeadlinePassed) return "free";
  return waiversProcessedForCurrent ? "free" : "claims";
}
