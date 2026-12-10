import { requireContext } from "@/lib/context";
import { currentAndNext, getFixturesInWindow, getGameweeks, getRoster } from "@/lib/data";
import { clubNames, opponentsByClub, requireSeason } from "@/lib/views";
import { effectiveLineup } from "@/lib/services/season";
import { formatLeagueTime } from "@/lib/domain/time";
import { Empty, Page } from "@/components/ui";
import { LineupEditor } from "./lineup-editor";
import { TeamProfile } from "./team-profile";

export default async function TeamPage({ searchParams }: PageProps<"/team">) {
  const ctx = await requireContext();
  requireSeason(ctx);
  const sp = await searchParams;
  const teamId = ctx.isCommissioner && typeof sp.team === "string" && ctx.teams.some((t) => t.id === sp.team) ? sp.team : ctx.team.id;
  const team = ctx.teams.find((t) => t.id === teamId)!;
  const { next } = currentAndNext(await getGameweeks(ctx.league.id));
  if (!next) return <Page title="Команда"><Empty>Открытых туров больше нет</Empty></Page>;

  const [roster, fixtures, names] = await Promise.all([getRoster(ctx.league.id, teamId), getFixturesInWindow(next.deadline, next.ends_at), clubNames()]);
  const { lineup, saved } = await effectiveLineup(teamId, next, roster.map((p) => ({ id: p.id, position: p.position, rank: p.rank })), ctx.settings);
  const opp = opponentsByClub(fixtures, names);
  const kick = new Map<string, string>();
  for (const f of fixtures) for (const c of [f.home_club_id, f.away_club_id]) if (!kick.has(c)) kick.set(c, f.kickoff);

  return (
    <Page title={teamId === ctx.team.id ? "Моя команда" : `Состав: ${team.name}`}>
      {teamId === ctx.team.id && <TeamProfile team={{ name: team.name, emblem: team.emblem, color: team.color }} />}
      <LineupEditor
        key={`${teamId}-${next.id}`}
        teamId={teamId === ctx.team.id ? undefined : teamId}
        gameweek={{ id: next.id, number: next.number, deadline: next.deadline, deadlineText: formatLeagueTime(next.deadline, ctx.league.timezone) }}
        formations={ctx.settings.formations}
        startersCount={ctx.settings.startersCount}
        saved={saved}
        initial={lineup}
        players={roster.map((p) => ({
          id: p.id,
          name: p.name,
          position: p.position,
          club: p.club?.short_name || p.club?.name || "",
          status: p.status,
          opponent: opp.get(p.club_id)?.join(", ") ?? null,
          kickoff: kick.get(p.club_id) ? formatLeagueTime(kick.get(p.club_id)!, ctx.league.timezone) : null,
        }))}
      />
    </Page>
  );
}
