import { requireContext } from "@/lib/context";
import { getAllPlayers, getDraft } from "@/lib/data";
import { ensureDraft } from "@/lib/services/draft";
import { admin } from "@/lib/supabase/admin";
import { DraftClient, type PoolPlayer } from "./draft-client";

export default async function DraftPage() {
  const ctx = await requireContext();
  const draft = (await getDraft(ctx.league.id)) ?? (await ensureDraft(ctx.league));
  const [players, picks, wishlist] = await Promise.all([
    getAllPlayers(),
    admin().from("draft_picks").select("*").eq("draft_id", draft.id).order("pick_no"),
    admin().from("wishlists").select("player_id").eq("team_id", ctx.team.id).order("position"),
  ]);
  const pool: PoolPlayer[] = players
    .filter((p) => p.club)
    .map((p) => ({
      id: p.id,
      name: p.name,
      pos: p.position,
      clubId: p.club_id,
      club: p.club!.short_name || p.club!.name.slice(0, 3).toUpperCase(),
      clubName: p.club!.name,
      comp: p.club!.competition,
      rank: p.rank,
      status: p.status,
    }));
  return (
    <DraftClient
      league={{ id: ctx.league.id, name: ctx.league.name, tz: ctx.league.timezone, status: ctx.league.status, maxTeams: ctx.league.max_teams }}
      settings={ctx.settings}
      teams={ctx.teams.map((t) => ({ id: t.id, name: t.name, emblem: t.emblem, color: t.color }))}
      myTeamId={ctx.team.id}
      isCommissioner={ctx.isCommissioner}
      pool={pool}
      initial={{ draft, picks: picks.data ?? [], wishlist: (wishlist.data ?? []).map((w) => w.player_id), serverTime: new Date().toISOString() }}
    />
  );
}
