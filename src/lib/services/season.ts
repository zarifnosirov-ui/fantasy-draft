import "server-only";
import { admin } from "@/lib/supabase/admin";
import { parseSettings, type LeagueSettings, type Position } from "@/lib/domain/settings";
import { nextWeekly } from "@/lib/domain/time";
import { applyAutoSubs, defaultLineup, repairLineup, teamTotal, validateLineup, type Lineup } from "@/lib/domain/lineup";
import { scoreGameweek, type MatchStat } from "@/lib/domain/scoring";
import {
  median,
  playoffRound1,
  playoffRound2,
  playoffRoundsCount,
  playoffWinner,
  roundRobin,
  type PlayedPairing,
} from "@/lib/domain/schedule";
import {
  getFixturesInWindow,
  getGameweeks,
  getLeagueRosters,
  getMatchups,
  getStandings,
  selectAll,
  type PlayerWithClub,
} from "@/lib/data";
import type { Gameweek, League, LineupRow, Matchup, StatRow, Team } from "@/lib/types";
import { feed } from "@/lib/log";
import { notifyLeagueChat, notifyTeams, tg } from "@/lib/telegram";
import { getTeams } from "@/lib/context";

// ───────────────────────── Генерация сезона ─────────────────────────

/** Календарь после драфта: туры по неделям, круговая система H2H, места под плей-офф. */
export async function generateSeason(league: League, teamOrder: string[], now = new Date()) {
  const settings = parseSettings(league.settings);
  const db = admin();
  const { count } = await db.from("gameweeks").select("id", { count: "exact", head: true }).eq("league_id", league.id);
  if (count) return; // уже создан

  const rounds = roundRobin(teamOrder, settings.roundRobinCycles);
  const playoffs = teamOrder.length >= settings.playoffTeams ? playoffRoundsCount(settings.playoffTeams) : 0;
  const total = rounds.length + playoffs;
  const deadlines: Date[] = [];
  let t = now;
  for (let i = 0; i <= total; i++) {
    t = nextWeekly(t, settings.deadline.weekday, settings.deadline.time, league.timezone);
    deadlines.push(t);
  }
  const gwRows = Array.from({ length: total }, (_, i) => ({
    league_id: league.id,
    number: i + 1,
    deadline: deadlines[i].toISOString(),
    ends_at: deadlines[i + 1].toISOString(),
    is_playoff: i >= rounds.length,
  }));
  const { data: gws, error } = await db.from("gameweeks").insert(gwRows).select("id, number");
  if (error) throw error;
  const gwByNumber = new Map(gws!.map((g) => [g.number as number, g.id as string]));
  const matchups = rounds.flatMap((round, i) =>
    round.map((p) => ({ league_id: league.id, gameweek_id: gwByNumber.get(i + 1)!, team_a: p.a, team_b: p.b, stage: "regular" })),
  );
  const { error: mErr } = await db.from("matchups").insert(matchups);
  if (mErr) throw mErr;
}

/** Сдвиг тура и всех следующих на неделю (перерыв на сборные). */
export async function shiftGameweeks(leagueId: string, fromNumber: number, days: number) {
  const gws = await getGameweeks(leagueId);
  const ms = days * 86400000;
  for (const g of gws.filter((x) => x.number >= fromNumber).reverse()) {
    if (new Date(g.deadline) <= new Date()) continue;
    await admin()
      .from("gameweeks")
      .update({ deadline: new Date(new Date(g.deadline).getTime() + ms).toISOString(), ends_at: new Date(new Date(g.ends_at).getTime() + ms).toISOString() })
      .eq("id", g.id);
  }
  // окно предыдущего тура заканчивается дедлайном сдвинутого
  const prev = gws.find((x) => x.number === fromNumber - 1);
  const moved = (await getGameweeks(leagueId)).find((x) => x.number === fromNumber);
  if (prev && moved) await admin().from("gameweeks").update({ ends_at: moved.deadline }).eq("id", prev.id);
}

// ───────────────────────── Составы ─────────────────────────

type RosterEntry = { id: string; position: Position; rank: number };

function toLineup(row: Pick<LineupRow, "formation" | "starters" | "bench" | "captain_id" | "vice_id">): Lineup {
  return { formation: row.formation, starters: row.starters, bench: row.bench, captainId: row.captain_id, viceId: row.vice_id };
}

/**
 * Состав команды на тур: сохранённый; если его нет — перенос прошлого (ФТ-13),
 * подправленный под текущий ростер; если прошлых нет — состав по умолчанию.
 */
export async function effectiveLineup(
  teamId: string,
  gw: Gameweek,
  roster: RosterEntry[],
  settings: LeagueSettings,
): Promise<{ lineup: Lineup | null; saved: boolean; locked: boolean }> {
  const db = admin();
  const { data: own } = await db.from("lineups").select("*").eq("team_id", teamId).eq("gameweek_id", gw.id).maybeSingle();
  if (own) {
    const row = own as LineupRow;
    if (row.locked) return { lineup: toLineup(row), saved: true, locked: true };
    return { lineup: repairLineup(toLineup(row), roster, settings), saved: true, locked: false };
  }
  const { data: prevGws } = await db.from("gameweeks").select("id, number").eq("league_id", gw.league_id).lt("number", gw.number);
  let base: Lineup | null = null;
  if (prevGws?.length) {
    const { data: prev } = await db.from("lineups").select("*").eq("team_id", teamId).in("gameweek_id", prevGws.map((g) => g.id));
    const num = new Map(prevGws.map((g) => [g.id as string, g.number as number]));
    const latest = ((prev ?? []) as LineupRow[]).sort((a, b) => num.get(b.gameweek_id)! - num.get(a.gameweek_id)!)[0];
    if (latest) base = toLineup(latest);
  }
  return { lineup: repairLineup(base, roster, settings), saved: false, locked: false };
}

export async function saveLineup(teamId: string, gw: Gameweek, lineup: Lineup, roster: RosterEntry[], settings: LeagueSettings, force = false) {
  if (!force && new Date(gw.deadline) <= new Date()) throw new Error("DEADLINE_PASSED");
  const err = validateLineup(lineup, new Map(roster.map((r) => [r.id, r.position])), settings);
  if (err) throw new Error(err);
  const { error } = await admin()
    .from("lineups")
    .upsert(
      {
        team_id: teamId,
        gameweek_id: gw.id,
        formation: lineup.formation,
        starters: lineup.starters,
        bench: lineup.bench,
        captain_id: lineup.captainId,
        vice_id: lineup.viceId,
        locked: force ? new Date(gw.deadline) <= new Date() : false,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "team_id,gameweek_id" },
    );
  if (error) throw error;
}

/** Блокировка составов на дедлайне: у кого нет сохранённого — переносится прошлый. */
export async function lockLineups(league: League, gw: Gameweek) {
  const settings = parseSettings(league.settings);
  const teams = await getTeams(league.id);
  const rosters = await getLeagueRosters(league.id);
  for (const team of teams) {
    const roster = (rosters.get(team.id) ?? []).map((p) => ({ id: p.id, position: p.position, rank: p.rank }));
    const { lineup } = await effectiveLineup(team.id, gw, roster, settings);
    const l = lineup ?? defaultLineup(roster, settings);
    if (!l) continue;
    await admin()
      .from("lineups")
      .upsert(
        {
          team_id: team.id,
          gameweek_id: gw.id,
          formation: l.formation,
          starters: l.starters,
          bench: l.bench,
          captain_id: l.captainId,
          vice_id: l.viceId,
          locked: true,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "team_id,gameweek_id" },
      );
  }
  await admin().from("gameweeks").update({ status: "live" }).eq("id", gw.id);
}

/** После изменения ростера чиним составы будущих (незаблокированных) туров. */
export async function repairFutureLineups(league: League, teamId: string) {
  const settings = parseSettings(league.settings);
  const now = new Date();
  const gws = (await getGameweeks(league.id)).filter((g) => new Date(g.deadline) > now);
  if (!gws.length) return;
  const roster = ((await getLeagueRosters(league.id)).get(teamId) ?? []).map((p) => ({ id: p.id, position: p.position, rank: p.rank }));
  const { data } = await admin().from("lineups").select("*").eq("team_id", teamId).in("gameweek_id", gws.map((g) => g.id));
  for (const row of (data ?? []) as LineupRow[]) {
    const fixed = repairLineup(toLineup(row), roster, settings);
    if (!fixed) continue;
    await admin()
      .from("lineups")
      .update({ formation: fixed.formation, starters: fixed.starters, bench: fixed.bench, captain_id: fixed.captainId, vice_id: fixed.viceId })
      .eq("id", row.id);
  }
}

// ───────────────────────── Подсчёт очков ─────────────────────────

export function effectiveStat(row: StatRow): MatchStat {
  const o = row.override ?? {};
  const pick = (k: keyof StatRow & string, v: number) => (o[k] !== undefined && o[k] !== null ? Number(o[k]) : v);
  return {
    minutes: pick("minutes", row.minutes),
    goals: pick("goals", row.goals),
    assists: pick("assists", row.assists),
    conceded: pick("conceded", row.conceded),
    saves: pick("saves", row.saves),
    penaltySaved: pick("penalty_saved", row.penalty_saved),
    penaltyMissed: pick("penalty_missed", row.penalty_missed),
    yellow: pick("yellow", row.yellow),
    red: pick("red", row.red),
    ownGoals: pick("own_goals", row.own_goals),
    rating: o.rating !== undefined ? (o.rating as number | null) : row.rating == null ? null : Number(row.rating),
  };
}

/** Все ли матчи окна тура завершены и загружены. */
export async function gameweekComplete(gw: Gameweek): Promise<boolean> {
  if (new Date(gw.deadline) > new Date()) return false;
  const fixtures = await getFixturesInWindow(gw.deadline, gw.ends_at);
  if (!fixtures.length) return new Date(gw.ends_at) <= new Date();
  const lastKickoff = Math.max(...fixtures.map((f) => new Date(f.kickoff).getTime()));
  // ждём, пока в окне не останется матчей, которые ещё могут начаться
  if (lastKickoff > Date.now()) return false;
  return fixtures.every((f) => f.status === "postponed" || f.status === "cancelled" || (f.status === "finished" && f.stats_loaded_at));
}

/**
 * Пересчёт тура. Идемпотентен: очки каждый раз считаются заново из статистики
 * и перезаписываются, повторный запуск даёт тот же результат.
 * final = true — применить автозамены и определить исходы матчей (после всех матчей тура).
 */
export async function recomputeGameweek(league: League, gw: Gameweek, final: boolean) {
  const settings = parseSettings(league.settings);
  const db = admin();
  const fixtures = await getFixturesInWindow(gw.deadline, gw.ends_at);
  const fixtureIds = fixtures.map((f) => f.id);

  // 1. очки игроков
  const stats: (StatRow & { player: { position: Position } })[] = [];
  for (let i = 0; i < fixtureIds.length; i += 100) {
    const chunk = fixtureIds.slice(i, i + 100);
    const rows = await selectAll<StatRow & { player: { position: Position } }>((a, b) =>
      db.from("player_match_stats").select("*, player:players(position)").in("fixture_id", chunk).range(a, b),
    );
    stats.push(...rows);
  }
  const byPlayer = new Map<string, { position: Position; stats: MatchStat[] }>();
  for (const s of stats) {
    const e = byPlayer.get(s.player_id) ?? { position: s.player.position, stats: [] };
    e.stats.push(effectiveStat(s));
    byPlayer.set(s.player_id, e);
  }
  const scoreRows = [...byPlayer].map(([playerId, e]) => {
    const r = scoreGameweek(e.stats, e.position, settings.scoring);
    return { player_id: playerId, gameweek_id: gw.id, points: r.points, minutes: r.minutes, breakdown: r.breakdown, updated_at: new Date().toISOString() };
  });
  await db.from("player_gameweek_scores").delete().eq("gameweek_id", gw.id);
  for (let i = 0; i < scoreRows.length; i += 500) {
    const { error } = await db.from("player_gameweek_scores").insert(scoreRows.slice(i, i + 500));
    if (error) throw error;
  }
  const points = new Map(scoreRows.map((r) => [r.player_id, r.points]));
  const minutes = new Map(scoreRows.map((r) => [r.player_id, r.minutes]));

  // 2. очки команд
  const { data: lineupRows } = await db.from("lineups").select("*").eq("gameweek_id", gw.id);
  const lineups = (lineupRows ?? []) as LineupRow[];
  const allIds = [...new Set(lineups.flatMap((l) => [...l.starters, ...l.bench]))];
  const positions = new Map<string, Position>();
  for (let i = 0; i < allIds.length; i += 300) {
    const { data } = await db.from("players").select("id, position").in("id", allIds.slice(i, i + 300));
    for (const p of data ?? []) positions.set(p.id, p.position as Position);
  }
  const teamScore = new Map<string, number>();
  for (const l of lineups) {
    const lineup = toLineup(l);
    const subs = final ? applyAutoSubs(lineup, positions, minutes, settings) : { starters: lineup.starters, subs: [] };
    const res = teamTotal(subs.starters, points, minutes, lineup.captainId, lineup.viceId, settings.scoring.captainMultiplier);
    teamScore.set(l.team_id, Math.round(res.total * 10) / 10);
    await db
      .from("lineups")
      .update({ final_starters: final ? subs.starters : null, auto_subs: subs.subs, captain_applied: res.captainApplied })
      .eq("id", l.id);
  }

  // 3. матчи тура
  const { data: mRows } = await db.from("matchups").select("*").eq("gameweek_id", gw.id);
  const matchups = (mRows ?? []) as Matchup[];
  const med = median([...teamScore.values()]);
  for (const m of matchups) {
    const a = teamScore.get(m.team_a) ?? 0;
    const b = m.team_b ? (teamScore.get(m.team_b) ?? 0) : med;
    const result = final ? (a > b ? "A" : a < b ? "B" : "D") : null;
    await db.from("matchups").update({ score_a: a, score_b: b, result }).eq("id", m.id);
  }
}

/** Публикация итогов тура: автозамены, исходы, лента, Telegram; затем плей-офф. */
export async function publishGameweek(league: League, gw: Gameweek) {
  await recomputeGameweek(league, gw, true);
  await admin().from("gameweeks").update({ status: "scoring", published_at: new Date().toISOString() }).eq("id", gw.id);
  const teams = await getTeams(league.id);
  const name = (id: string | null) => (id ? teams.find((t) => t.id === id)?.name ?? "?" : "Медиана");
  const { data } = await admin().from("matchups").select("*").eq("gameweek_id", gw.id);
  const lines = ((data ?? []) as Matchup[]).map((m) => `${name(m.team_a)} ${Number(m.score_a)} : ${Number(m.score_b)} ${name(m.team_b)}`);
  const text = `Итоги ${gw.number}-го тура:\n${lines.join("\n")}`;
  await feed(league.id, "gameweek", text, { gameweek: gw.number });
  await notifyLeagueChat(league.id, `🏁 <b>${tg.escape(text)}</b>\n${tg.link("/league", "Таблица")}`);
  await notifyTeams(teams.map((t) => t.id), `🏁 ${tg.escape(text)}`);
  await advancePlayoffs(league);
}

/** Создание пар плей-офф после регулярки и после первого раунда. */
export async function advancePlayoffs(league: League) {
  const settings = parseSettings(league.settings);
  const gws = await getGameweeks(league.id);
  const regular = gws.filter((g) => !g.is_playoff);
  const playoff = gws.filter((g) => g.is_playoff);
  if (!playoff.length) {
    if (regular.length && regular.every((g) => g.published_at)) await finishLeague(league);
    return;
  }
  const matchups = await getMatchups(league.id);
  const teams = await getTeams(league.id);
  const db = admin();

  const r1 = playoff[0];
  const lastRegular = regular[regular.length - 1];
  if (lastRegular?.published_at && !matchups.some((m) => m.gameweek_id === r1.id)) {
    const standings = await getStandings(league.id, teams.map((t) => t.id));
    const seeds = standings.map((s) => s.teamId);
    const pairs = playoffRound1(seeds, settings.playoffTeams);
    await db.from("matchups").insert(
      pairs.map((p) => ({ league_id: league.id, gameweek_id: r1.id, team_a: p.a, team_b: p.b, stage: p.stage, seed_a: p.seedA, seed_b: p.seedB })),
    );
    await db.from("leagues").update({ status: "playoffs" }).eq("id", league.id);
    await feed(league.id, "playoffs", "Регулярный сезон завершён. Сетка плей-офф готова!");
    await notifyLeagueChat(league.id, `🏆 Регулярка завершена, сетка плей-офф готова. ${tg.link("/league?tab=playoffs", "Смотреть")}`);
    return;
  }
  const r2 = playoff[1];
  if (r2 && r1.published_at && !matchups.some((m) => m.gameweek_id === r2.id)) {
    const played: PlayedPairing[] = matchups
      .filter((m) => m.gameweek_id === r1.id && m.team_b)
      .map((m) => ({ stage: m.stage as PlayedPairing["stage"], a: m.team_a, b: m.team_b!, seedA: m.seed_a ?? 0, seedB: m.seed_b ?? 0, scoreA: m.score_a, scoreB: m.score_b }));
    const pairs = playoffRound2(played);
    await db.from("matchups").insert(
      pairs.map((p) => ({ league_id: league.id, gameweek_id: r2.id, team_a: p.a, team_b: p.b, stage: p.stage, seed_a: p.seedA, seed_b: p.seedB })),
    );
    return;
  }
  if (playoff.every((g) => g.published_at)) await finishLeague(league);
}

async function finishLeague(league: League) {
  if (league.status === "finished") return;
  const matchups = await getMatchups(league.id);
  const teams = await getTeams(league.id);
  const final = matchups.filter((m) => m.stage === "final").pop();
  let text = "Сезон завершён!";
  if (final && final.team_b) {
    const w = playoffWinner({ stage: "final", a: final.team_a, b: final.team_b, seedA: final.seed_a ?? 0, seedB: final.seed_b ?? 0, scoreA: final.score_a, scoreB: final.score_b });
    text = `🏆 Чемпион сезона — ${teams.find((t) => t.id === w.winner)?.name}!`;
  }
  await admin().from("leagues").update({ status: "finished" }).eq("id", league.id);
  await feed(league.id, "season", text);
  await notifyLeagueChat(league.id, tg.escape(text));
}

export type { PlayerWithClub, Team };
