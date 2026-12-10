import { notFound } from "next/navigation";
import Link from "next/link";
import { requireContext } from "@/lib/context";
import { focusGameweek, getGameweeks, getMatchups, getRoster } from "@/lib/data";
import { teamGameweekView } from "@/lib/views";
import { Card, Emblem, Page, Pos, SectionTitle } from "@/components/ui";
import { LineupList } from "@/components/lineup-view";

export default async function TeamDetail({ params }: PageProps<"/league/team/[id]">) {
  const { id } = await params;
  const ctx = await requireContext();
  const team = ctx.teams.find((t) => t.id === id);
  if (!team) notFound();
  const gws = await getGameweeks(ctx.league.id);
  const gw = focusGameweek(gws);
  const matchups = await getMatchups(ctx.league.id);
  const m = gw ? matchups.find((x) => x.gameweek_id === gw.id && (x.team_a === id || x.team_b === id)) : null;
  const score = m ? (m.team_a === id ? m.score_a : m.score_b) : null;
  const view = gw ? await teamGameweekView(ctx, id, gw, score) : null;
  const roster = await getRoster(ctx.league.id, id);
  return (
    <Page title={<span className="flex items-center gap-2"><Emblem emblem={team.emblem} color={team.color} /> {team.name}</span>}>
      {ctx.isCommissioner && team.id !== ctx.team.id && (
        <Link href={`/team?team=${team.id}`} className="mb-3 block text-sm text-info">
          Выставить состав за эту команду →
        </Link>
      )}
      {gw && view && (
        <>
          <SectionTitle>Тур {gw.number}{score != null && new Date(gw.deadline) <= new Date() ? ` · ${score} очк.` : ""}</SectionTitle>
          <Card>
            <LineupList view={view} />
          </Card>
        </>
      )}
      <SectionTitle>Состав ({roster.length})</SectionTitle>
      <Card className="divide-y divide-line p-0">
        {roster.map((p) => (
          <Link key={p.id} href={`/players/${p.id}`} className="flex items-center gap-2 px-3 py-2">
            <Pos p={p.position} />
            <span className="flex-1">{p.name}</span>
            <span className="text-xs text-mute">{p.club?.name}</span>
          </Link>
        ))}
      </Card>
    </Page>
  );
}
