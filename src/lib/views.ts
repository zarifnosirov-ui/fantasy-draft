import "server-only";
import { redirect } from "next/navigation";
import { admin } from "@/lib/supabase/admin";
import type { AppContext } from "@/lib/context";
import { getFixturesInWindow, getGameweekScores, getLeagueRosters, getPlayersByIds, type PlayerWithClub } from "@/lib/data";
import { effectiveLineup } from "@/lib/services/season";
import type { Fixture, Gameweek, LineupRow } from "@/lib/types";
import type { Lineup } from "@/lib/domain/lineup";

export function requireSeason(ctx: AppContext) {
  if (ctx.league.status === "setup" || ctx.league.status === "draft") redirect("/draft");
}

export type LineupPlayerView = {
  id: string;
  name: string;
  position: PlayerWithClub["position"];
  club: string;
  status: string;
  points: number | null;
  /** С учётом множителя капитана. */
  shownPoints: number | null;
  minutes: number;
  captain: boolean;
  vice: boolean;
  captainApplied: boolean;
  subbedIn: boolean;
  subbedOut: boolean;
  opponent: string | null;
};

export type TeamGwView = {
  visible: boolean;
  formation: string | null;
  starters: LineupPlayerView[];
  bench: LineupPlayerView[];
  total: number | null;
};

/** Соперник клуба в туре: «Ливерпуль (д)» / «2 матча». */
export function opponentsByClub(fixtures: Fixture[], clubNames: Map<string, string>) {
  const map = new Map<string, string[]>();
  for (const f of fixtures) {
    if (f.status === "postponed" || f.status === "cancelled") continue;
    map.set(f.home_club_id, [...(map.get(f.home_club_id) ?? []), `${clubNames.get(f.away_club_id) ?? "?"} (д)`]);
    map.set(f.away_club_id, [...(map.get(f.away_club_id) ?? []), `${clubNames.get(f.home_club_id) ?? "?"} (г)`]);
  }
  return map;
}

export async function clubNames(): Promise<Map<string, string>> {
  const { data } = await admin().from("clubs").select("id, name, short_name");
  return new Map((data ?? []).map((c) => [c.id as string, (c.short_name as string) || (c.name as string)]));
}

/** Состав команды в туре с очками игроков. Чужой состав до дедлайна скрыт. */
export async function teamGameweekView(ctx: AppContext, teamId: string, gw: Gameweek, total: number | null): Promise<TeamGwView> {
  const deadlinePassed = new Date(gw.deadline) <= new Date();
  if (teamId !== ctx.team.id && !deadlinePassed) return { visible: false, formation: null, starters: [], bench: [], total };

  let lineup: Lineup | null = null;
  let row: LineupRow | null = null;
  const { data } = await admin().from("lineups").select("*").eq("team_id", teamId).eq("gameweek_id", gw.id).maybeSingle();
  row = data as LineupRow | null;
  if (row) lineup = { formation: row.formation, starters: row.starters, bench: row.bench, captainId: row.captain_id, viceId: row.vice_id };
  else {
    const roster = ((await getLeagueRosters(ctx.league.id)).get(teamId) ?? []).map((p) => ({ id: p.id, position: p.position, rank: p.rank }));
    lineup = (await effectiveLineup(teamId, gw, roster, ctx.settings)).lineup;
  }
  if (!lineup) return { visible: true, formation: null, starters: [], bench: [], total };

  const [players, scores, fixtures, names] = await Promise.all([
    getPlayersByIds([...lineup.starters, ...lineup.bench]),
    getGameweekScores(gw.id),
    getFixturesInWindow(gw.deadline, gw.ends_at),
    clubNames(),
  ]);
  const opp = opponentsByClub(fixtures, names);
  const finalStarters = row?.final_starters ?? lineup.starters;
  const subs = row?.auto_subs ?? [];
  const view = (id: string): LineupPlayerView => {
    const p = players.get(id);
    const s = scores.get(id);
    return {
      id,
      name: p?.name ?? "?",
      position: p?.position ?? "MID",
      club: p?.club?.short_name || p?.club?.name || "",
      status: p?.status ?? "active",
      points: deadlinePassed ? (s?.points ?? 0) : null,
      shownPoints: deadlinePassed ? (s?.points ?? 0) * (row?.captain_applied === id ? ctx.settings.scoring.captainMultiplier : 1) : null,
      minutes: s?.minutes ?? 0,
      captain: lineup!.captainId === id,
      vice: lineup!.viceId === id,
      captainApplied: row?.captain_applied === id,
      subbedIn: subs.some((x) => x.in === id),
      subbedOut: subs.some((x) => x.out === id),
      opponent: p ? (opp.get(p.club_id)?.join(", ") ?? null) : null,
    };
  };
  const startersIds = row?.final_starters ? finalStarters : lineup.starters;
  const benchIds = [...lineup.starters, ...lineup.bench].filter((id) => !startersIds.includes(id));
  return { visible: true, formation: lineup.formation, starters: startersIds.map(view), bench: benchIds.map(view), total };
}
