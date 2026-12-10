import { requireContext } from "@/lib/context";
import { getAllPlayers, getOwnership, getPlayerPoints } from "@/lib/data";
import { transactionState } from "@/lib/services/transactions";
import { formatLeagueTime } from "@/lib/domain/time";
import { Page } from "@/components/ui";
import { PlayersBrowser } from "./players-browser";

export default async function PlayersPage({ searchParams }: PageProps<"/players">) {
  const ctx = await requireContext();
  const sp = await searchParams;
  const [players, owned, points, tx] = await Promise.all([getAllPlayers(), getOwnership(ctx.league.id), getPlayerPoints(ctx.league.id), transactionState(ctx.league)]);
  const rows = players
    .filter((p) => p.club)
    .map((p) => ({
      id: p.id,
      name: p.name,
      pos: p.position,
      club: p.club!.short_name || p.club!.name,
      clubName: p.club!.name,
      comp: p.club!.competition,
      status: p.status,
      owner: owned.get(p.id) ?? null,
      season: points.get(p.id)?.season ?? 0,
      last5: points.get(p.id)?.last5 ?? 0,
    }));
  const modeText =
    tx.mode === "claims"
      ? `Период заявок — разбор ${tx.waiverRunAt ? formatLeagueTime(tx.waiverRunAt, ctx.league.timezone) : "скоро"}`
      : tx.mode === "free"
        ? "Свободные агенты — кто первый, до дедлайна"
        : "Транзакции закрыты";
  return (
    <Page title="Игроки">
      <PlayersBrowser
        rows={rows}
        teams={ctx.teams.map((t) => ({ id: t.id, name: t.name }))}
        myTeamId={ctx.team.id}
        mode={tx.mode}
        modeText={modeText}
        tradesOpen={tx.tradesOpen}
        initialFilter={typeof sp.filter === "string" ? sp.filter : "free"}
      />
    </Page>
  );
}
