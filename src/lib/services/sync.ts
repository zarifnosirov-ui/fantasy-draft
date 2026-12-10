import "server-only";
import { admin } from "@/lib/supabase/admin";
import { COMPETITIONS } from "@/lib/domain/settings";
import { getProvider, ApiLimitError } from "@/lib/stats";
import { MAX_IDS_PER_REQUEST, type ProviderFixture } from "@/lib/stats/provider";
import { getGameweeks, selectAll } from "@/lib/data";
import type { Fixture, League } from "@/lib/types";
import { recomputeGameweek } from "./season";

const COMP_BY_API = new Map<number, string>(COMPETITIONS.map((c) => [c.apiId, c.code]));
const day = (d: Date) => d.toISOString().slice(0, 10);

async function lastRun(job: string): Promise<Date | null> {
  const { data } = await admin().from("job_runs").select("last_run_at").eq("job", job).maybeSingle();
  return data ? new Date(data.last_run_at) : null;
}
async function markRun(job: string, info: Record<string, unknown> = {}) {
  await admin().from("job_runs").upsert({ job, last_run_at: new Date().toISOString(), info });
}
/** Запуск задачи не чаще, чем раз в hours часов. */
async function due(job: string, hours: number) {
  const t = await lastRun(job);
  return !t || Date.now() - t.getTime() >= hours * 3600_000 - 60_000;
}

async function clubMap(): Promise<Map<number, string>> {
  const rows = await selectAll<{ id: string; external_id: number }>((a, b) => admin().from("clubs").select("id, external_id").range(a, b));
  return new Map(rows.map((r) => [r.external_id, r.id]));
}

/**
 * Пул игроков: клубы пяти чемпионатов и их составы. Составы обновляются по частям
 * (maxSquads за запуск), чтобы растянуть ~100 запросов на несколько дней.
 */
export async function syncPlayerPool(season: number, maxSquads = 45) {
  const provider = getProvider();
  const db = admin();
  let squads = 0;
  if (await due("clubs", 24 * 7)) {
    for (const comp of COMPETITIONS) {
      const clubs = await provider.getClubs(comp.apiId, season);
      if (clubs.length) {
        await db.from("clubs").upsert(
          clubs.map((c) => ({ external_id: c.externalId, name: c.name, short_name: c.shortName, logo_url: c.logo, competition: comp.code })),
          { onConflict: "external_id" },
        );
      }
    }
    await markRun("clubs");
  }
  const weekAgo = new Date(Date.now() - 6 * 86400_000).toISOString();
  const { data: stale } = await db
    .from("clubs")
    .select("id, external_id, squad_synced_at")
    .or(`squad_synced_at.is.null,squad_synced_at.lt.${weekAgo}`)
    .order("squad_synced_at", { ascending: true, nullsFirst: true })
    .limit(maxSquads);
  for (const club of stale ?? []) {
    const players = await provider.getSquad(club.external_id);
    squads++;
    if (players.length) {
      await db.from("players").upsert(
        players.map((p) => ({ external_id: p.externalId, name: p.name, photo_url: p.photo, position: p.position, club_id: club.id, updated_at: new Date().toISOString() })),
        { onConflict: "external_id" },
      );
      // кто пропал из заявки клуба и не появился в другом клубе топ-5 — «ушёл»
      const ids = players.map((p) => p.externalId);
      await db.from("players").update({ status: "left" }).eq("club_id", club.id).not("external_id", "in", `(${ids.join(",")})`);
      await db.from("players").update({ status: "active" }).eq("club_id", club.id).eq("status", "left").in("external_id", ids);
    }
    await db.from("clubs").update({ squad_synced_at: new Date().toISOString() }).eq("id", club.id);
  }
  return { squads };
}

function fixtureRow(f: ProviderFixture, clubs: Map<number, string>) {
  return {
    external_id: f.externalId,
    competition: COMP_BY_API.get(f.competitionApiId) ?? String(f.competitionApiId),
    home_club_id: clubs.get(f.homeClubId) ?? null,
    away_club_id: clubs.get(f.awayClubId) ?? null,
    kickoff: f.kickoff,
    status: f.status,
    home_goals: f.homeGoals,
    away_goals: f.awayGoals,
  };
}

/** Расписание: 5 запросов в день, по одному на чемпионат. */
export async function syncFixtures(season: number, force = false, range?: { from: string; to: string }) {
  if (!force && !(await due("fixtures", 20))) return { fixtures: 0 };
  const provider = getProvider();
  const clubs = await clubMap();
  const from = range?.from ?? day(new Date(Date.now() - 3 * 86400_000));
  const to = range?.to ?? day(new Date(Date.now() + 10 * 86400_000));
  let n = 0;
  for (const comp of COMPETITIONS) {
    const fixtures = await provider.getFixtures(comp.apiId, season, from, to);
    const rows = fixtures.map((f) => fixtureRow(f, clubs)).filter((r) => r.home_club_id && r.away_club_id);
    if (rows.length) await admin().from("fixtures").upsert(rows, { onConflict: "external_id" });
    n += rows.length;
  }
  await markRun("fixtures", { count: n });
  return { fixtures: n };
}

/**
 * Статистика игроков: через 2 часа после начала матча и повторно через сутки
 * (чтобы подтянуть правки провайдера). До 20 матчей за один запрос.
 */
export async function syncStats() {
  const provider = getProvider();
  const db = admin();
  const now = Date.now();
  const firstDue = new Date(now - 2 * 3600_000).toISOString();
  const refreshDue = new Date(now - 24 * 3600_000).toISOString();
  const pending = await selectAll<Fixture>((a, b) =>
    db.from("fixtures").select("*").is("stats_loaded_at", null).lte("kickoff", firstDue).not("status", "in", "(postponed,cancelled)").gte("kickoff", new Date(now - 10 * 86400_000).toISOString()).range(a, b),
  );
  const refresh = await selectAll<Fixture>((a, b) =>
    db.from("fixtures").select("*").not("stats_loaded_at", "is", null).is("stats_refreshed_at", null).lte("kickoff", refreshDue).range(a, b),
  );
  const all = [...pending, ...refresh];
  if (!all.length) return { fixtures: 0, players: 0 };

  const clubs = await clubMap();
  const touched: Fixture[] = [];
  let playersSaved = 0;
  for (let i = 0; i < all.length; i += MAX_IDS_PER_REQUEST) {
    const chunk = all.slice(i, i + MAX_IDS_PER_REQUEST);
    const details = await provider.getFixtureDetails(chunk.map((f) => f.external_id));
    for (const d of details) {
      const fx = chunk.find((f) => f.external_id === d.externalId)!;
      const isRefresh = !!fx.stats_loaded_at;
      const patch: Record<string, unknown> = { status: d.status, home_goals: d.homeGoals, away_goals: d.awayGoals, kickoff: d.kickoff };
      if (d.status === "finished" && d.players.length) {
        const ext = d.players.map((p) => p.playerExternalId);
        const known = new Map<number, string>();
        for (let j = 0; j < ext.length; j += 300) {
          const { data } = await db.from("players").select("id, external_id").in("external_id", ext.slice(j, j + 300));
          for (const p of data ?? []) known.set(p.external_id, p.id);
        }
        // новички (дозаявленные) добавляются в пул
        const missing = d.players.filter((p) => !known.has(p.playerExternalId) && clubs.has(p.clubExternalId));
        if (missing.length) {
          const { data } = await db
            .from("players")
            .upsert(
              missing.map((p) => ({ external_id: p.playerExternalId, name: p.name, club_id: clubs.get(p.clubExternalId), position: p.position ?? "MID" })),
              { onConflict: "external_id" },
            )
            .select("id, external_id");
          for (const p of data ?? []) known.set(p.external_id, p.id);
        }
        const rows = d.players
          .filter((p) => known.has(p.playerExternalId))
          .map((p) => ({
            player_id: known.get(p.playerExternalId),
            fixture_id: fx.id,
            minutes: p.minutes,
            goals: p.goals,
            assists: p.assists,
            conceded: p.conceded,
            saves: p.saves,
            penalty_saved: p.penaltySaved,
            penalty_missed: p.penaltyMissed,
            yellow: p.yellow,
            red: p.red,
            own_goals: p.ownGoals,
            rating: p.rating,
            updated_at: new Date().toISOString(),
          }));
        // upsert не трогает колонку override — правки комиссара сохраняются
        if (rows.length) {
          const { error } = await db.from("player_match_stats").upsert(rows, { onConflict: "player_id,fixture_id" });
          if (error) throw error;
        }
        playersSaved += rows.length;
        patch[isRefresh ? "stats_refreshed_at" : "stats_loaded_at"] = new Date().toISOString();
      } else if (d.status === "finished" && isRefresh) {
        patch.stats_refreshed_at = new Date().toISOString();
      }
      await db.from("fixtures").update(patch).eq("id", fx.id);
      touched.push({ ...fx, kickoff: d.kickoff });
    }
  }
  return { fixtures: touched.length, players: playersSaved, touched };
}

/** Травмы и дисквалификации на сегодня: 5 запросов в день. */
export async function syncInjuries(season: number) {
  if (!(await due("injuries", 20))) return { injuries: 0 };
  const provider = getProvider();
  const db = admin();
  const all: { ext: number; kind: string; note: string }[] = [];
  for (const comp of COMPETITIONS) {
    const list = await provider.getInjuries(comp.apiId, season, day(new Date()));
    all.push(...list.map((x) => ({ ext: x.playerExternalId, kind: x.kind, note: x.note })));
  }
  await db.from("players").update({ status: "active", status_note: null }).in("status", ["injured", "suspended"]);
  for (const x of all) await db.from("players").update({ status: x.kind, status_note: x.note }).eq("external_id", x.ext).neq("status", "left");
  await markRun("injuries", { count: all.length });
  return { injuries: all.length };
}

/** Рейтинг для автовыбора и сортировки: очки за сезон в этой лиге. */
export async function updateRanks(league: League) {
  if (!(await due("ranks", 20))) return;
  const { error } = await admin().rpc("update_player_ranks", { p_league_id: league.id });
  if (error) throw error;
  await markRun("ranks");
}

/** Пересчёт туров, в окна которых попали обновлённые матчи. */
export async function recomputeTouched(league: League, touched: Pick<Fixture, "kickoff">[]) {
  if (!touched.length) return;
  const gws = await getGameweeks(league.id);
  for (const gw of gws) {
    if (gw.status === "open" || gw.status === "closed") continue;
    const hit = touched.some((f) => f.kickoff >= gw.deadline && f.kickoff < gw.ends_at);
    if (hit) await recomputeGameweek(league, gw, gw.status === "scoring");
  }
}

/** Основная задача синхронизации (крон каждые 30 минут, ФТ-15). */
export async function statsJob(league: League | null) {
  const season = league?.season ?? 2026;
  const report: Record<string, unknown> = {};
  try {
    report.pool = await syncPlayerPool(season, 45);
    report.fixtures = await syncFixtures(season);
    const stats = await syncStats();
    report.stats = { fixtures: stats.fixtures, players: stats.players };
    report.injuries = await syncInjuries(season);
    if (league && stats.touched) await recomputeTouched(league, stats.touched);
    if (league) await updateRanks(league);
  } catch (e) {
    if (e instanceof ApiLimitError) report.limit = e.message;
    else throw e;
  }
  const { data } = await admin().from("api_usage").select("requests").eq("day", day(new Date())).maybeSingle();
  report.requestsToday = data?.requests ?? 0;
  return report;
}
