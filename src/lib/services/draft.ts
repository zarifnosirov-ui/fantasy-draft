import "server-only";
import crypto from "node:crypto";
import { admin } from "@/lib/supabase/admin";
import { parseSettings, squadSize, type LeagueSettings } from "@/lib/domain/settings";
import { chooseAutopick, shuffle, snakeTeamIndex } from "@/lib/domain/draft";
import { pickDeadline } from "@/lib/domain/time";
import { getAllPlayers, getDraft, getLeagueRosters, getOwnership } from "@/lib/data";
import { getLeague, getTeams } from "@/lib/context";
import { audit, feed } from "@/lib/log";
import { notifyLeagueChat, notifyTeam, tg } from "@/lib/telegram";
import type { Draft, League } from "@/lib/types";
import { generateSeason } from "./season";

function timerSeconds(s: LeagueSettings) {
  return s.draft.mode === "live" ? s.draft.liveSeconds : s.draft.slowSeconds;
}

export function nextPickDeadline(league: League, from = new Date()): Date {
  const s = parseSettings(league.settings);
  const pause = s.draft.mode === "slow" ? s.draft.nightPause : null;
  return pickDeadline(from, timerSeconds(s), pause, league.timezone);
}

export async function ensureDraft(league: League): Promise<Draft> {
  const existing = await getDraft(league.id);
  if (existing) return existing;
  const { data, error } = await admin().from("drafts").insert({ league_id: league.id }).select("*").single();
  if (error) throw error;
  return data as Draft;
}

/** Жребий порядка драфта (ФТ-4). */
export async function drawOrder(league: League, userId: string | null) {
  const draft = await ensureDraft(league);
  if (draft.status !== "scheduled") throw new Error("Жребий можно провести только до старта драфта");
  const teams = await getTeams(league.id);
  const order = shuffle(
    teams.map((t) => t.id),
    () => crypto.randomInt(0, 1_000_000) / 1_000_000,
  );
  await admin().from("drafts").update({ draft_order: order, order_drawn_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq("id", draft.id);
  const names = order.map((id, i) => `${i + 1}. ${teams.find((t) => t.id === id)?.name}`).join("\n");
  await feed(league.id, "draft", `Жребий драфта:\n${names}`);
  await audit(league.id, userId, "draft.draw_order", { order });
}

export async function startDraft(league: League, userId: string | null) {
  const draft = await ensureDraft(league);
  const teams = await getTeams(league.id);
  if (teams.length < 4) throw new Error("Для драфта нужно минимум 4 команды");
  if (draft.status !== "scheduled") throw new Error("Драфт уже запущен");
  // если кто-то присоединился после жребия — перетянуть жребий
  const order = draft.draft_order.length === teams.length && teams.every((t) => draft.draft_order.includes(t.id)) ? draft.draft_order : null;
  if (!order) throw new Error("Сначала проведите жребий порядка (состав команд изменился)");
  const settings = parseSettings(league.settings);
  const now = new Date();
  await admin().from("leagues").update({ status: "draft", settings_locked: true }).eq("id", league.id);
  await admin()
    .from("drafts")
    .update({
      status: "live",
      started_at: now.toISOString(),
      current_pick: 1,
      total_picks: squadSize(settings) * teams.length,
      pick_deadline: nextPickDeadline(league, now).toISOString(),
      updated_at: now.toISOString(),
    })
    .eq("id", draft.id);
  await audit(league.id, userId, "draft.start");
  await feed(league.id, "draft", "Драфт начался!");
  await notifyLeagueChat(league.id, `🟢 Драфт начался! ${tg.link("/draft", "В драфт-комнату")}`);
  if (settings.draft.mode === "slow") await notifyTeam(order[0], `⏰ Ваш ход в драфте! ${tg.link("/draft", "Выбрать игрока")}`);
}

export async function pauseDraft(league: League, userId: string | null) {
  const draft = await getDraft(league.id);
  if (!draft || draft.status !== "live") throw new Error("Драфт не идёт");
  const remaining = draft.pick_deadline ? Math.max(0, Math.round((new Date(draft.pick_deadline).getTime() - Date.now()) / 1000)) : null;
  await admin().from("drafts").update({ status: "paused", paused_remaining_seconds: remaining, pick_deadline: null, updated_at: new Date().toISOString() }).eq("id", draft.id);
  await audit(league.id, userId, "draft.pause");
}

export async function resumeDraft(league: League, userId: string | null) {
  const draft = await getDraft(league.id);
  if (!draft || draft.status !== "paused") throw new Error("Драфт не на паузе");
  const deadline = draft.paused_remaining_seconds && draft.paused_remaining_seconds > 10
    ? new Date(Date.now() + draft.paused_remaining_seconds * 1000)
    : nextPickDeadline(league);
  await admin().from("drafts").update({ status: "live", pick_deadline: deadline.toISOString(), paused_remaining_seconds: null, updated_at: new Date().toISOString() }).eq("id", draft.id);
  await audit(league.id, userId, "draft.resume");
}

export async function undoLastPick(league: League, userId: string | null) {
  const draft = await getDraft(league.id);
  if (!draft || draft.status === "scheduled") throw new Error("Драфт ещё не начался");
  if (league.status !== "draft") throw new Error("Сезон уже начался — используйте ручной перевод игроков");
  const { data, error } = await admin().rpc("undo_last_pick", { p_draft_id: draft.id });
  if (error) throw error;
  await audit(league.id, userId, "draft.undo", { pick: data });
}

/** Пик менеджера или автопик. Вся проверка правил — в транзакции make_pick. */
export async function makePick(league: League, teamId: string, playerId: string, opts: { auto: boolean; userId: string | null; pickNo?: number }) {
  const draft = await getDraft(league.id);
  if (!draft || draft.status !== "live") throw new Error("DRAFT_NOT_LIVE");
  const pickNo = opts.pickNo ?? draft.current_pick;
  const { error } = await admin().rpc("make_pick", {
    p_draft_id: draft.id,
    p_team_id: teamId,
    p_player_id: playerId,
    p_pick_no: pickNo,
    p_is_auto: opts.auto,
    p_next_deadline: nextPickDeadline(league).toISOString(),
  });
  if (error) throw error;
  await audit(league.id, opts.userId, opts.auto ? "draft.autopick" : "draft.pick", { pickNo, teamId, playerId });
  await afterPick(league, pickNo + 1);
}

async function afterPick(league: League, nextPickNo: number) {
  const draft = await getDraft(league.id);
  if (!draft) return;
  if (draft.status === "completed") {
    await completeDraft(league, draft);
    return;
  }
  const settings = parseSettings(league.settings);
  if (settings.draft.mode === "slow") {
    const next = draft.draft_order[snakeTeamIndex(nextPickNo, draft.draft_order.length)];
    await notifyTeam(next, `⏰ Ваш ход в драфте (пик ${nextPickNo}). ${tg.link("/draft", "Выбрать игрока")}`);
  }
}

async function completeDraft(league: League, draft: Draft) {
  const fresh = (await getLeague()) ?? league;
  await generateSeason(fresh, draft.draft_order);
  // приоритет заявок до первых результатов — обратный порядок драфта
  const reversed = [...draft.draft_order].reverse();
  for (const [i, teamId] of reversed.entries()) await admin().from("teams").update({ waiver_priority: i + 1 }).eq("id", teamId);
  await admin().from("leagues").update({ status: "season" }).eq("id", league.id);
  await feed(league.id, "draft", "Драфт завершён! Календарь сезона сформирован.");
  await notifyLeagueChat(league.id, `✅ Драфт завершён! ${tg.link("/team", "Выставить состав")}`);
}

/** Автовыбор, если время хода вышло (ФТ-8). Вызывается кроном и клиентом по окончании таймера. */
export async function autopickIfExpired(league: League): Promise<boolean> {
  const draft = await getDraft(league.id);
  if (!draft || draft.status !== "live" || !draft.pick_deadline) return false;
  if (new Date(draft.pick_deadline).getTime() > Date.now()) return false;
  const settings = parseSettings(league.settings);
  const teamId = draft.draft_order[snakeTeamIndex(draft.current_pick, draft.draft_order.length)];
  const [players, owned, rosters, wl] = await Promise.all([
    getAllPlayers(),
    getOwnership(league.id),
    getLeagueRosters(league.id),
    admin().from("wishlists").select("player_id, position").eq("team_id", teamId).order("position"),
  ]);
  const available = players
    .filter((p) => !owned.has(p.id) && p.club_id)
    .map((p) => ({ id: p.id, position: p.position, clubId: p.club_id, rank: p.rank }));
  const roster = (rosters.get(teamId) ?? []).map((p) => ({ id: p.id, position: p.position, clubId: p.club_id }));
  const choice = chooseAutopick((wl.data ?? []).map((w) => w.player_id as string), available, roster, settings);
  if (!choice) {
    await pauseDraft(league, null);
    await feed(league.id, "draft", "Автовыбор не нашёл подходящего игрока — драфт на паузе");
    return false;
  }
  try {
    await makePick(league, teamId, choice.id, { auto: true, userId: null, pickNo: draft.current_pick });
    return true;
  } catch (e) {
    // пик уже сделан параллельно — это нормально
    if (String((e as { message?: string }).message).includes("STALE_PICK")) return false;
    throw e;
  }
}

/** Автостарт драфта в назначенное время, если жребий проведён. */
export async function autoStartIfScheduled(league: League) {
  const draft = await getDraft(league.id);
  const s = parseSettings(league.settings);
  if (!draft || draft.status !== "scheduled" || !s.draft.scheduledAt || !draft.order_drawn_at) return;
  if (new Date(s.draft.scheduledAt) > new Date()) return;
  try {
    await startDraft(league, null);
  } catch (e) {
    console.warn("auto start failed", e);
  }
}
