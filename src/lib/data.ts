import "server-only";
import { admin } from "@/lib/supabase/admin";
import type { Club, Draft, Fixture, Gameweek, LineupRow, Matchup, Player } from "@/lib/types";
import { computeStandings, type StandingRow } from "@/lib/domain/schedule";

export type PlayerWithClub = Player & { club: Pick<Club, "id" | "name" | "short_name" | "competition" | "logo_url"> | null };

const PLAYER_SELECT = "*, club:clubs(id, name, short_name, competition, logo_url)";

/** Supabase отдаёт максимум 1000 строк за запрос — читаем постранично. */
export async function selectAll<T>(build: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const out: T[] = [];
  const page = 1000;
  for (let from = 0; ; from += page) {
    const res = await build(from, from + page - 1);
    if (res.error) throw res.error;
    const data = (res.data ?? []) as T[];
    out.push(...data);
    if (!data || data.length < page) break;
  }
  return out;
}

export async function getAllPlayers(): Promise<PlayerWithClub[]> {
  return selectAll<PlayerWithClub>((a, b) => admin().from("players").select(PLAYER_SELECT).neq("status", "left").order("rank").order("name").range(a, b));
}

export async function getPlayer(id: string): Promise<PlayerWithClub | null> {
  const { data } = await admin().from("players").select(PLAYER_SELECT).eq("id", id).maybeSingle();
  return data as PlayerWithClub | null;
}

export async function getPlayersByIds(ids: string[]): Promise<Map<string, PlayerWithClub>> {
  if (!ids.length) return new Map();
  const out = new Map<string, PlayerWithClub>();
  for (let i = 0; i < ids.length; i += 300) {
    const { data } = await admin().from("players").select(PLAYER_SELECT).in("id", ids.slice(i, i + 300));
    for (const p of (data ?? []) as PlayerWithClub[]) out.set(p.id, p);
  }
  return out;
}

/** Активные составы всех команд лиги: teamId → игроки. */
export async function getLeagueRosters(leagueId: string): Promise<Map<string, PlayerWithClub[]>> {
  const slots = await selectAll<{ team_id: string; player: PlayerWithClub }>((a, b) =>
    admin().from("roster_slots").select(`team_id, player:players(${PLAYER_SELECT})`).eq("league_id", leagueId).is("released_at", null).range(a, b),
  );
  const map = new Map<string, PlayerWithClub[]>();
  for (const s of slots) {
    if (!map.has(s.team_id)) map.set(s.team_id, []);
    map.get(s.team_id)!.push(s.player);
  }
  for (const list of map.values()) list.sort((x, y) => posOrder(x.position) - posOrder(y.position) || x.rank - y.rank);
  return map;
}

export async function getRoster(leagueId: string, teamId: string): Promise<PlayerWithClub[]> {
  return (await getLeagueRosters(leagueId)).get(teamId) ?? [];
}

/** playerId → teamId для всех занятых игроков лиги. */
export async function getOwnership(leagueId: string): Promise<Map<string, string>> {
  const rows = await selectAll<{ team_id: string; player_id: string }>((a, b) =>
    admin().from("roster_slots").select("team_id, player_id").eq("league_id", leagueId).is("released_at", null).range(a, b),
  );
  return new Map(rows.map((r) => [r.player_id, r.team_id]));
}

export function posOrder(p: string) {
  return { GK: 0, DEF: 1, MID: 2, FWD: 3 }[p] ?? 9;
}

export async function getDraft(leagueId: string): Promise<Draft | null> {
  const { data } = await admin().from("drafts").select("*").eq("league_id", leagueId).maybeSingle();
  return data as Draft | null;
}

export async function getGameweeks(leagueId: string): Promise<Gameweek[]> {
  const { data } = await admin().from("gameweeks").select("*").eq("league_id", leagueId).order("number");
  return (data ?? []) as Gameweek[];
}

/** Текущий тур: последний с прошедшим дедлайном; до старта — первый. Следующий — ближайший открытый. */
export function currentAndNext(gws: Gameweek[], now = new Date()) {
  const started = gws.filter((g) => new Date(g.deadline) <= now);
  const current = started[started.length - 1] ?? null;
  const next = gws.find((g) => new Date(g.deadline) > now) ?? null;
  return { current, next };
}

/** Тур для главного экрана: идущий, а если сезон не начался — первый. */
export function focusGameweek(gws: Gameweek[], now = new Date()) {
  const { current, next } = currentAndNext(gws, now);
  return current ?? next ?? null;
}

export async function getFixturesInWindow(from: string, to: string): Promise<Fixture[]> {
  return selectAll<Fixture>((a, b) => admin().from("fixtures").select("*").gte("kickoff", from).lt("kickoff", to).order("kickoff").range(a, b));
}

export async function getMatchups(leagueId: string): Promise<Matchup[]> {
  const { data } = await admin().from("matchups").select("*").eq("league_id", leagueId);
  return (data ?? []).map((m) => ({ ...m, score_a: Number(m.score_a), score_b: Number(m.score_b) })) as Matchup[];
}

export async function getStandings(leagueId: string, teamIds: string[]): Promise<StandingRow[]> {
  const matchups = await getMatchups(leagueId);
  const results = matchups
    .filter((m) => m.stage === "regular" && m.result)
    .map((m) => ({ a: m.team_a, b: m.team_b, scoreA: m.score_a, scoreB: m.score_b }));
  return computeStandings(teamIds, results);
}

export async function getLineup(teamId: string, gameweekId: string): Promise<LineupRow | null> {
  const { data } = await admin().from("lineups").select("*").eq("team_id", teamId).eq("gameweek_id", gameweekId).maybeSingle();
  return data as LineupRow | null;
}

export async function getGameweekScores(gameweekId: string): Promise<Map<string, { points: number; minutes: number; breakdown: unknown }>> {
  const rows = await selectAll<{ player_id: string; points: number; minutes: number; breakdown: unknown }>((a, b) =>
    admin().from("player_gameweek_scores").select("player_id, points, minutes, breakdown").eq("gameweek_id", gameweekId).range(a, b),
  );
  return new Map(rows.map((r) => [r.player_id, { points: Number(r.points), minutes: r.minutes, breakdown: r.breakdown }]));
}

/** Очки игроков за сезон и за 5 последних туров. */
export async function getPlayerPoints(leagueId: string): Promise<Map<string, { season: number; last5: number }>> {
  const rows = await selectAll<{ player_id: string; season_points: number; last5_points: number | null }>((a, b) =>
    admin().rpc("league_player_points", { p_league_id: leagueId }).range(a, b),
  );
  return new Map(rows.map((r) => [r.player_id, { season: Number(r.season_points), last5: Number(r.last5_points ?? 0) }]));
}
