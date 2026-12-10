import { notFound } from "next/navigation";
import { requireContext } from "@/lib/context";
import { getGameweeks, getOwnership, getPlayer } from "@/lib/data";
import { admin } from "@/lib/supabase/admin";
import { formatLeagueTime } from "@/lib/domain/time";
import { POSITION_LABEL } from "@/lib/domain/settings";
import { effectiveStat } from "@/lib/services/season";
import { scoreMatch, type BreakdownItem } from "@/lib/domain/scoring";
import { clubNames } from "@/lib/views";
import { Card, Empty, Page, Pos, SectionTitle, StatusTag } from "@/components/ui";
import type { Fixture, StatRow } from "@/lib/types";
import { StatEditor } from "./stat-editor";

export default async function PlayerCard({ params }: PageProps<"/players/[id]">) {
  const { id } = await params;
  const ctx = await requireContext();
  const player = await getPlayer(id);
  if (!player) notFound();
  const [owned, gws, names] = await Promise.all([getOwnership(ctx.league.id), getGameweeks(ctx.league.id), clubNames()]);
  const owner = ctx.teams.find((t) => t.id === owned.get(player.id));

  const { data: statRows } = await admin().from("player_match_stats").select("*, fixture:fixtures(*)").eq("player_id", player.id);
  const stats = ((statRows ?? []) as (StatRow & { fixture: Fixture })[]).sort((a, b) => b.fixture.kickoff.localeCompare(a.fixture.kickoff));
  const { data: upcoming } = await admin()
    .from("fixtures")
    .select("*")
    .or(`home_club_id.eq.${player.club_id},away_club_id.eq.${player.club_id}`)
    .gte("kickoff", new Date().toISOString())
    .order("kickoff")
    .limit(5);
  const gwOf = (kickoff: string) => gws.find((g) => kickoff >= g.deadline && kickoff < g.ends_at)?.number ?? null;
  const opp = (f: Fixture) => (f.home_club_id === player.club_id ? `${names.get(f.away_club_id)} (д)` : `${names.get(f.home_club_id)} (г)`);

  return (
    <Page title={player.name}>
      <Card className="mb-4 flex items-center gap-3">
        <Pos p={player.position} />
        <div className="flex-1">
          <p className="font-medium">
            {player.club?.name} <StatusTag status={player.status} />
          </p>
          <p className="text-sm text-mute">
            {POSITION_LABEL[player.position]} · {owner ? `в команде «${owner.name}»` : "свободный агент"}
            {player.status_note ? ` · ${player.status_note}` : ""}
          </p>
        </div>
      </Card>

      <SectionTitle>Очки по матчам</SectionTitle>
      {stats.length ? (
        <div className="flex flex-col gap-2">
          {stats.map((s) => {
            const eff = effectiveStat(s);
            const r = scoreMatch(eff, player.position, ctx.settings.scoring);
            const edited = Object.keys(s.override ?? {}).length > 0;
            return (
              <Card key={s.fixture_id} className="p-3">
                <div className="flex items-center justify-between text-sm">
                  <span>
                    {gwOf(s.fixture.kickoff) ? <span className="mr-2 text-mute">Тур {gwOf(s.fixture.kickoff)}</span> : null}
                    {opp(s.fixture)} {s.fixture.home_goals ?? ""}:{s.fixture.away_goals ?? ""}
                  </span>
                  <span className="font-mono text-lg tabular">{r.points}</span>
                </div>
                <p className="text-xs text-mute">
                  {formatLeagueTime(s.fixture.kickoff, ctx.league.timezone)} · {eff.minutes} мин{eff.rating ? ` · оценка ${eff.rating}` : ""}
                  {edited && <span className="ml-1 text-gold">· правка комиссара</span>}
                </p>
                <Breakdown items={r.breakdown} />
                {ctx.isCommissioner && <StatEditor playerId={player.id} fixtureId={s.fixture_id} stat={eff} />}
              </Card>
            );
          })}
        </div>
      ) : (
        <Empty>Статистики пока нет</Empty>
      )}

      <SectionTitle>Ближайшие матчи клуба</SectionTitle>
      <Card className="divide-y divide-line p-0">
        {((upcoming ?? []) as Fixture[]).map((f) => (
          <div key={f.id} className="flex justify-between px-4 py-2.5 text-sm">
            <span>{opp(f)}</span>
            <span className="text-mute">
              {gwOf(f.kickoff) ? `тур ${gwOf(f.kickoff)} · ` : ""}
              {formatLeagueTime(f.kickoff, ctx.league.timezone)}
            </span>
          </div>
        ))}
        {!upcoming?.length && <p className="px-4 py-4 text-sm text-mute">Расписание не загружено</p>}
      </Card>
    </Page>
  );
}

function Breakdown({ items }: { items: BreakdownItem[] }) {
  if (!items.length) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-1">
      {items.map((b) => (
        <span key={b.key} className={`rounded-md px-1.5 py-0.5 text-[11px] ${b.points >= 0 ? "bg-pitch/10 text-pitch" : "bg-danger/10 text-danger"}`}>
          {b.label}
          {b.count > 1 ? ` ×${b.count}` : ""} {b.points > 0 ? `+${b.points}` : b.points}
        </span>
      ))}
    </div>
  );
}
