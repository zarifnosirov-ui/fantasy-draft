"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { admin } from "@/lib/supabase/admin";
import { actionContext, ActionError, run } from "@/lib/context";
import { audit, feed } from "@/lib/log";
import { currentAndNext, getGameweeks } from "@/lib/data";
import { publishGameweek, recomputeGameweek, repairFutureLineups, shiftGameweeks as shift } from "@/lib/services/season";
import { statsJob, syncFixtures, syncPlayerPool } from "@/lib/services/sync";
import { tick } from "@/lib/services/jobs";
import { processWaivers, transactionState } from "@/lib/services/transactions";

const STAT_FIELDS = ["minutes", "goals", "assists", "conceded", "saves", "penalty_saved", "penalty_missed", "yellow", "red", "own_goals", "rating"] as const;

/** Ручная правка статистики с причиной и пересчётом тура (ФТ-17). */
export async function editStat(playerId: string, fixtureId: string, values: Record<string, number | null>, reason: string) {
  return run(async () => {
    const ctx = await actionContext({ commissioner: true });
    if (!reason.trim()) throw new ActionError("Укажите причину правки");
    const db = admin();
    const { data: row } = await db.from("player_match_stats").select("*").eq("player_id", playerId).eq("fixture_id", fixtureId).maybeSingle();
    const override: Record<string, number | null> = { ...((row?.override as Record<string, number | null>) ?? {}) };
    for (const f of STAT_FIELDS) {
      if (!(f in values)) continue;
      const v = values[f];
      if (v === null || (typeof v === "number" && Number.isFinite(v))) override[f] = v;
    }
    if (row) await db.from("player_match_stats").update({ override }).eq("player_id", playerId).eq("fixture_id", fixtureId);
    else await db.from("player_match_stats").insert({ player_id: playerId, fixture_id: fixtureId, override });
    await audit(ctx.league.id, ctx.userId, "stats.edit", { playerId, fixtureId, before: row, override, reason });
    const { data: fx } = await db.from("fixtures").select("kickoff").eq("id", fixtureId).single();
    for (const gw of await getGameweeks(ctx.league.id)) {
      if (fx && fx.kickoff >= gw.deadline && fx.kickoff < gw.ends_at && gw.status !== "open") {
        await recomputeGameweek(ctx.league, gw, !!gw.published_at);
      }
    }
    revalidatePath("/", "layout");
  }, "Статистика исправлена, тур пересчитан");
}

export async function recalcGameweek(gameweekId: string) {
  return run(async () => {
    const ctx = await actionContext({ commissioner: true });
    const gw = (await getGameweeks(ctx.league.id)).find((g) => g.id === gameweekId);
    if (!gw) throw new ActionError("Тур не найден");
    await recomputeGameweek(ctx.league, gw, !!gw.published_at);
    await audit(ctx.league.id, ctx.userId, "gameweek.recalc", { number: gw.number });
    revalidatePath("/", "layout");
  }, "Тур пересчитан");
}

/** Досрочная публикация итогов (если провайдер не прислал статус какого-то матча). */
export async function publishNow(gameweekId: string) {
  return run(async () => {
    const ctx = await actionContext({ commissioner: true });
    const gw = (await getGameweeks(ctx.league.id)).find((g) => g.id === gameweekId);
    if (!gw || gw.status !== "live") throw new ActionError("Публиковать можно только идущий тур");
    await publishGameweek(ctx.league, gw);
    await audit(ctx.league.id, ctx.userId, "gameweek.publish", { number: gw.number });
    revalidatePath("/", "layout");
  }, "Итоги опубликованы");
}

/** Перевод игрока между командами или в свободные агенты (ФТ-30). */
export async function transferPlayer(playerId: string, toTeam: string | null, reason: string) {
  return run(async () => {
    const ctx = await actionContext({ commissioner: true });
    const { data: slot } = await admin().from("roster_slots").select("team_id").eq("league_id", ctx.league.id).eq("player_id", playerId).is("released_at", null).maybeSingle();
    const gws = await getGameweeks(ctx.league.id);
    const { current } = currentAndNext(gws);
    const { error } = await admin().rpc("transfer_player", { p_league_id: ctx.league.id, p_player_id: playerId, p_to_team: toTeam, p_gameweek: current?.number ?? 0 });
    if (error) throw error;
    for (const t of [slot?.team_id, toTeam]) if (t) await repairFutureLineups(ctx.league, t);
    const name = (id: string | null | undefined) => (id ? ctx.teams.find((t) => t.id === id)?.name : "свободные агенты");
    const { data: p } = await admin().from("players").select("name").eq("id", playerId).single();
    await feed(ctx.league.id, "commissioner", `Комиссар: ${p?.name} → ${name(toTeam)} (из ${name(slot?.team_id)})${reason ? `. ${reason}` : ""}`);
    await audit(ctx.league.id, ctx.userId, "roster.transfer", { playerId, from: slot?.team_id ?? null, to: toTeam, reason });
    revalidatePath("/", "layout");
  }, "Игрок переведён");
}

export async function shiftGameweeks(fromNumber: number, days: number) {
  return run(async () => {
    const ctx = await actionContext({ commissioner: true });
    await shift(ctx.league.id, z.number().int().min(1).parse(fromNumber), z.number().int().min(-14).max(28).parse(days));
    await audit(ctx.league.id, ctx.userId, "gameweek.shift", { fromNumber, days });
    revalidatePath("/", "layout");
  }, "Календарь сдвинут");
}

/** Загрузка пула игроков и расписания сейчас (первичная настройка). */
export async function syncPoolNow() {
  return run(async () => {
    const ctx = await actionContext({ commissioner: true });
    const pool = await syncPlayerPool(ctx.league.season, 50);
    const fixtures = await syncFixtures(ctx.league.season, true);
    await audit(ctx.league.id, ctx.userId, "sync.pool", { ...pool, ...fixtures });
    revalidatePath("/", "layout");
    return { ...pool, ...fixtures };
  });
}

export async function runJobsNow() {
  return run(async () => {
    const ctx = await actionContext({ commissioner: true });
    const stats = await statsJob(ctx.league);
    const t = await tick();
    revalidatePath("/", "layout");
    return { stats, tick: t };
  });
}

export async function processWaiversNow() {
  return run(async () => {
    const ctx = await actionContext({ commissioner: true });
    const state = await transactionState(ctx.league);
    if (!state.current || state.mode !== "claims") throw new ActionError("Сейчас нет периода заявок");
    await processWaivers(ctx.league, state.current);
    await audit(ctx.league.id, ctx.userId, "waiver.process_manual");
    revalidatePath("/", "layout");
  }, "Заявки разобраны");
}

/** Импорт рейтинга для драфта: строки «external_id,место» (например, из ADP-таблицы). */
export async function importRanks(text: string) {
  return run(async () => {
    const ctx = await actionContext({ commissioner: true });
    const rows = text
      .split(/\r?\n/)
      .map((l) => l.split(/[,;\t]/).map((x) => x.trim()))
      .filter((r) => r.length >= 2 && /^\d+$/.test(r[0]) && /^\d+$/.test(r[1]));
    if (!rows.length) throw new ActionError("Не найдено строк вида external_id,место");
    for (const [ext, rank] of rows) await admin().from("players").update({ rank: Number(rank) }).eq("external_id", Number(ext));
    await audit(ctx.league.id, ctx.userId, "players.import_ranks", { count: rows.length });
    revalidatePath("/", "layout");
    return { count: rows.length };
  }, "Рейтинг загружен");
}
