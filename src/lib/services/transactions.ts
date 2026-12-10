import "server-only";
import { admin } from "@/lib/supabase/admin";
import { parseSettings } from "@/lib/domain/settings";
import { nextWeekly } from "@/lib/domain/time";
import { rosterViolation, type RosterPlayer } from "@/lib/domain/draft";
import { processWaivers as runWaivers, tradeVetoed, validateTrade, transactionMode } from "@/lib/domain/transactions";
import { currentAndNext, getGameweeks, getLeagueRosters, getOwnership, getPlayersByIds, getStandings, type PlayerWithClub } from "@/lib/data";
import { getTeams } from "@/lib/context";
import { audit, feed } from "@/lib/log";
import { notifyLeagueChat, notifyTeam, notifyTeams, tg } from "@/lib/telegram";
import type { Gameweek, League, Trade, WaiverClaim } from "@/lib/types";
import { repairFutureLineups } from "./season";

export class RuleError extends Error {}

const rp = (p: PlayerWithClub): RosterPlayer => ({ id: p.id, position: p.position, clubId: p.club_id });

export type TxState = {
  mode: "claims" | "free" | "closed";
  current: Gameweek | null;
  next: Gameweek | null;
  waiverRunAt: Date | null;
  tradesOpen: boolean;
};

/** Какие транзакции доступны сейчас. */
export async function transactionState(league: League): Promise<TxState> {
  const settings = parseSettings(league.settings);
  const gws = await getGameweeks(league.id);
  const { current, next } = currentAndNext(gws);
  if (!["season", "playoffs"].includes(league.status) || !gws.length) {
    return { mode: "closed", current, next, waiverRunAt: null, tradesOpen: false };
  }
  const mode = transactionMode(!!current, !!current?.waivers_processed_at);
  const waiverRunAt = current && !current.waivers_processed_at ? nextWeekly(new Date(current.deadline), settings.waivers.weekday, settings.waivers.time, league.timezone) : null;
  const tdl = gws.find((g) => g.number === settings.tradeDeadlineGameweek);
  const tradesOpen = league.status === "season" && !(tdl && new Date(tdl.deadline) <= new Date());
  return { mode, current, next, waiverRunAt, tradesOpen };
}

async function rosterOf(league: League, teamId: string) {
  return ((await getLeagueRosters(league.id)).get(teamId) ?? []).map(rp);
}

async function checkSwap(league: League, teamId: string, addId: string, dropId: string) {
  const settings = parseSettings(league.settings);
  const [owned, roster, players] = await Promise.all([getOwnership(league.id), rosterOf(league, teamId), getPlayersByIds([addId])]);
  const add = players.get(addId);
  if (!add || add.status === "left") throw new RuleError("Игрок недоступен");
  if (owned.has(addId)) throw new RuleError("Игрок уже в команде");
  if (!roster.some((p) => p.id === dropId)) throw new RuleError("Отчисляемый игрок не в вашем составе");
  const v = rosterViolation([...roster.filter((p) => p.id !== dropId), rp(add)], settings);
  if (v) throw new RuleError(v);
  return add;
}

// ───────────────────────── Заявки ─────────────────────────

export async function submitClaim(league: League, teamId: string, userId: string, addId: string, dropId: string) {
  const state = await transactionState(league);
  if (state.mode !== "claims") throw new RuleError("Сейчас идёт период свободных агентов — игрока можно взять сразу");
  await checkSwap(league, teamId, addId, dropId);
  const { data: existing } = await admin().from("waiver_claims").select("priority").eq("team_id", teamId).eq("status", "pending");
  const priority = Math.max(0, ...(existing ?? []).map((c) => c.priority as number)) + 1;
  const { error } = await admin().from("waiver_claims").insert({ league_id: league.id, team_id: teamId, add_player_id: addId, drop_player_id: dropId, priority });
  if (error) throw error;
  await audit(league.id, userId, "waiver.claim", { addId, dropId });
}

export async function cancelClaim(teamId: string, claimId: string) {
  await admin().from("waiver_claims").update({ status: "cancelled" }).eq("id", claimId).eq("team_id", teamId).eq("status", "pending");
}

/** Новый порядок приоритета своих заявок. */
export async function reorderClaims(teamId: string, ids: string[]) {
  for (const [i, id] of ids.entries()) {
    await admin().from("waiver_claims").update({ priority: i + 1 }).eq("id", id).eq("team_id", teamId).eq("status", "pending");
  }
}

/** Свободный агент сразу, кто первый (ФТ-24). */
export async function freeAgentSwap(league: League, teamId: string, userId: string, addId: string, dropId: string) {
  const state = await transactionState(league);
  if (state.mode !== "free") throw new RuleError("Сейчас период заявок — подайте заявку, она будет разобрана в среду");
  const add = await checkSwap(league, teamId, addId, dropId);
  const { error } = await admin().rpc("swap_roster", {
    p_league_id: league.id,
    p_team_id: teamId,
    p_add: addId,
    p_drop: dropId,
    p_source: "free_agent",
    p_gameweek: state.current?.number ?? 0,
  });
  if (error) throw error;
  await repairFutureLineups(league, teamId);
  const drop = (await getPlayersByIds([dropId])).get(dropId);
  const team = (await getTeams(league.id)).find((t) => t.id === teamId);
  const text = `${team?.name}: +${add.name}, −${drop?.name}`;
  await feed(league.id, "free_agent", text, { teamId, addId, dropId });
  await notifyLeagueChat(league.id, `🔁 ${tg.escape(text)}`);
  await audit(league.id, userId, "free_agent.swap", { addId, dropId });
}

/** Разбор заявок по обратному порядку таблицы (ФТ-23). */
export async function processWaivers(league: League, gw: Gameweek) {
  const settings = parseSettings(league.settings);
  const teams = await getTeams(league.id);
  const standings = await getStandings(league.id, teams.map((t) => t.id));
  const hasResults = standings.some((s) => s.played > 0);
  const order = hasResults
    ? [...standings].reverse().map((s) => s.teamId)
    : [...teams].sort((a, b) => (a.waiver_priority ?? 99) - (b.waiver_priority ?? 99)).map((t) => t.id);

  const { data } = await admin().from("waiver_claims").select("*").eq("league_id", league.id).eq("status", "pending");
  const claims = (data ?? []) as WaiverClaim[];
  const rosters = await getLeagueRosters(league.id);
  const owned = await getOwnership(league.id);
  const pool = await getPlayersByIds([...new Set(claims.flatMap((c) => [c.add_player_id, c.drop_player_id]))]);
  const res = runWaivers(
    order,
    claims.map((c) => ({ id: c.id, teamId: c.team_id, addId: c.add_player_id, dropId: c.drop_player_id, priority: c.priority })),
    new Map([...rosters].map(([k, v]) => [k, v.map(rp)])),
    new Map([...pool].map(([k, v]) => [k, rp(v)])),
    new Set(owned.keys()),
    settings,
  );

  const lines: string[] = [];
  const now = new Date().toISOString();
  const execFailed = new Set<string>();
  for (const c of res.executed) {
    const { error } = await admin().rpc("swap_roster", {
      p_league_id: league.id,
      p_team_id: c.teamId,
      p_add: c.addId,
      p_drop: c.dropId,
      p_source: "waiver",
      p_gameweek: gw.number,
    });
    if (error) {
      execFailed.add(c.id);
      continue;
    }
    await repairFutureLineups(league, c.teamId);
    lines.push(`${teams.find((t) => t.id === c.teamId)?.name}: +${pool.get(c.addId)?.name}, −${pool.get(c.dropId)?.name}`);
  }
  for (const o of res.outcomes) {
    const failed = execFailed.has(o.id);
    if (failed) {
      o.status = "failed";
      o.reason = "Ошибка при исполнении";
    }
    await admin()
      .from("waiver_claims")
      .update({ status: o.status, reason: o.reason ?? null, processed_at: now })
      .eq("id", o.id)
      .eq("status", "pending");
  }
  await admin().from("gameweeks").update({ waivers_processed_at: now }).eq("id", gw.id);

  const text = lines.length ? `Разбор заявок:\n${lines.join("\n")}` : "Разбор заявок: удовлетворённых заявок нет";
  await feed(league.id, "waivers", text, { gameweek: gw.number });
  await notifyLeagueChat(league.id, `📋 ${tg.escape(text)}\nСвободные агенты открыты до дедлайна.`);
  // личные итоги
  const byTeam = new Map<string, string[]>();
  for (const o of res.outcomes) {
    const c = claims.find((x) => x.id === o.id)!;
    const line = `${o.status === "won" ? "✅" : "❌"} ${pool.get(c.add_player_id)?.name}${o.reason ? ` — ${o.reason}` : ""}`;
    byTeam.set(c.team_id, [...(byTeam.get(c.team_id) ?? []), line]);
  }
  for (const [teamId, l] of byTeam) await notifyTeam(teamId, `📋 Ваши заявки:\n${tg.escape(l.join("\n"))}`);
  await audit(league.id, null, "waiver.process", { executed: res.executed.length, total: claims.length });
}

// ───────────────────────── Обмены ─────────────────────────

async function tradeCheck(league: League, t: Pick<Trade, "from_team" | "to_team" | "give_players" | "get_players">) {
  const settings = parseSettings(league.settings);
  const rosters = await getLeagueRosters(league.id);
  return validateTrade(
    (rosters.get(t.from_team) ?? []).map(rp),
    (rosters.get(t.to_team) ?? []).map(rp),
    t.give_players,
    t.get_players,
    settings,
  );
}

export async function proposeTrade(league: League, fromTeam: string, userId: string, toTeam: string, give: string[], get: string[], message: string | null) {
  const state = await transactionState(league);
  if (!state.tradesOpen) throw new RuleError("Окно обменов закрыто");
  if (fromTeam === toTeam) throw new RuleError("Нельзя меняться с самим собой");
  const err = await tradeCheck(league, { from_team: fromTeam, to_team: toTeam, give_players: give, get_players: get });
  if (err) throw new RuleError(err);
  const { data, error } = await admin()
    .from("trades")
    .insert({ league_id: league.id, from_team: fromTeam, to_team: toTeam, give_players: give, get_players: get, message })
    .select("id")
    .single();
  if (error) throw error;
  const teams = await getTeams(league.id);
  await notifyTeam(toTeam, `🤝 ${tg.escape(teams.find((t) => t.id === fromTeam)?.name ?? "")} предлагает обмен. ${tg.link("/transactions", "Посмотреть")}`);
  await audit(league.id, userId, "trade.propose", { tradeId: data.id, toTeam, give, get });
}

async function loadTrade(league: League, id: string): Promise<Trade> {
  const { data } = await admin().from("trades").select("*").eq("id", id).eq("league_id", league.id).maybeSingle();
  if (!data) throw new RuleError("Обмен не найден");
  return data as Trade;
}

export async function respondTrade(league: League, teamId: string, userId: string, tradeId: string, accept: boolean) {
  const t = await loadTrade(league, tradeId);
  if (t.to_team !== teamId) throw new RuleError("Это предложение не вам");
  if (t.status !== "proposed") throw new RuleError("Предложение уже неактуально");
  if (!accept) {
    await admin().from("trades").update({ status: "rejected" }).eq("id", t.id);
    await notifyTeam(t.from_team, "🙅 Ваше предложение обмена отклонено");
    await audit(league.id, userId, "trade.reject", { tradeId });
    return;
  }
  const state = await transactionState(league);
  if (!state.tradesOpen) throw new RuleError("Окно обменов закрыто");
  const err = await tradeCheck(league, t);
  if (err) throw new RuleError(err);
  const settings = parseSettings(league.settings);
  const voteEnds = new Date(Date.now() + settings.tradeVoteHours * 3600_000);
  await admin().from("trades").update({ status: "voting", vote_ends_at: voteEnds.toISOString() }).eq("id", t.id);
  const teams = await getTeams(league.id);
  const players = await getPlayersByIds([...t.give_players, ...t.get_players]);
  const n = (ids: string[]) => ids.map((id) => players.get(id)?.name).join(", ");
  const name = (id: string) => teams.find((x) => x.id === id)?.name;
  const text = `${name(t.from_team)} ⇄ ${name(t.to_team)}: ${n(t.give_players)} ↔ ${n(t.get_players)}`;
  await feed(league.id, "trade_vote", `На голосовании обмен: ${text}`, { tradeId: t.id });
  const voters = teams.filter((x) => x.id !== t.from_team && x.id !== t.to_team).map((x) => x.id);
  await notifyTeams(voters, `🗳 Голосование по обмену: ${tg.escape(text)}. ${settings.tradeVoteHours} ч. ${tg.link("/transactions", "Голосовать")}`);
  await notifyTeam(t.from_team, `🤝 Обмен принят второй стороной, идёт голосование лиги`);
  await audit(league.id, userId, "trade.accept", { tradeId });
}

export async function cancelTrade(league: League, teamId: string, userId: string, tradeId: string) {
  const t = await loadTrade(league, tradeId);
  if (t.from_team !== teamId) throw new RuleError("Отменить может только автор предложения");
  if (t.status !== "proposed") throw new RuleError("Предложение уже принято или закрыто");
  await admin().from("trades").update({ status: "cancelled" }).eq("id", t.id);
  await audit(league.id, userId, "trade.cancel", { tradeId });
}

export async function voteTrade(league: League, teamId: string, userId: string, tradeId: string, approve: boolean) {
  const t = await loadTrade(league, tradeId);
  if (t.status !== "voting") throw new RuleError("Голосование закрыто");
  if (t.from_team === teamId || t.to_team === teamId) throw new RuleError("Участники обмена не голосуют");
  await admin().from("trade_votes").upsert({ trade_id: t.id, team_id: teamId, approve }, { onConflict: "trade_id,team_id" });
  await audit(league.id, userId, "trade.vote", { tradeId, approve });
}

/** Комиссар отменяет обмен. */
export async function vetoTrade(league: League, userId: string, tradeId: string, reason: string) {
  const t = await loadTrade(league, tradeId);
  if (!["proposed", "voting"].includes(t.status)) throw new RuleError("Обмен уже закрыт");
  await admin().from("trades").update({ status: "vetoed", reason: reason || "Решение комиссара" }).eq("id", t.id);
  await feed(league.id, "trade", `Комиссар отменил обмен${reason ? `: ${reason}` : ""}`, { tradeId });
  await notifyTeams([t.from_team, t.to_team], `⛔ Комиссар отменил обмен${reason ? `: ${tg.escape(reason)}` : ""}`);
  await audit(league.id, userId, "trade.veto", { tradeId, reason });
}

/** Итоги голосований: исполнение или отмена (ФТ-25). */
export async function finalizeTrades(league: League) {
  const { data } = await admin().from("trades").select("*").eq("league_id", league.id).eq("status", "voting").lte("vote_ends_at", new Date().toISOString());
  const teams = await getTeams(league.id);
  const gws = await getGameweeks(league.id);
  const { current } = currentAndNext(gws);
  for (const t of (data ?? []) as Trade[]) {
    const { data: votes } = await admin().from("trade_votes").select("approve").eq("trade_id", t.id);
    const against = (votes ?? []).filter((v) => !v.approve).length;
    const uninterested = teams.filter((x) => x.id !== t.from_team && x.id !== t.to_team).length;
    const name = (id: string) => teams.find((x) => x.id === id)?.name;
    if (tradeVetoed(against, uninterested)) {
      await admin().from("trades").update({ status: "vetoed", reason: `Против ${against} из ${uninterested}` }).eq("id", t.id);
      await feed(league.id, "trade", `Лига отклонила обмен ${name(t.from_team)} ⇄ ${name(t.to_team)} (против ${against} из ${uninterested})`);
      await notifyTeams([t.from_team, t.to_team], `⛔ Лига отклонила обмен (против ${against} из ${uninterested})`);
      continue;
    }
    const err = await tradeCheck(league, t);
    if (err) {
      await admin().from("trades").update({ status: "failed", reason: err }).eq("id", t.id);
      await notifyTeams([t.from_team, t.to_team], `⚠️ Обмен не исполнен: ${tg.escape(err)}`);
      continue;
    }
    const { error } = await admin().rpc("execute_trade", { p_trade_id: t.id, p_gameweek: current?.number ?? 0 });
    if (error) {
      await admin().from("trades").update({ status: "failed", reason: "Состав изменился" }).eq("id", t.id);
      continue;
    }
    await repairFutureLineups(league, t.from_team);
    await repairFutureLineups(league, t.to_team);
    const players = await getPlayersByIds([...t.give_players, ...t.get_players]);
    const n = (ids: string[]) => ids.map((id) => players.get(id)?.name).join(", ");
    const text = `Обмен: ${name(t.from_team)} получает ${n(t.get_players)}, ${name(t.to_team)} получает ${n(t.give_players)}`;
    await feed(league.id, "trade", text, { tradeId: t.id });
    await notifyLeagueChat(league.id, `🤝 ${tg.escape(text)}`);
    await notifyTeams([t.from_team, t.to_team], `✅ ${tg.escape(text)}`);
    await audit(league.id, null, "trade.execute", { tradeId: t.id });
  }
}
