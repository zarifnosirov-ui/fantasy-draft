import { redirect } from "next/navigation";
import { requireContext } from "@/lib/context";
import { getLeagueRosters } from "@/lib/data";
import { transactionState } from "@/lib/services/transactions";
import { Page } from "@/components/ui";
import { TradeBuilder } from "./trade-builder";

export default async function TradePage({ searchParams }: PageProps<"/transactions/trade">) {
  const ctx = await requireContext();
  const state = await transactionState(ctx.league);
  if (!state.tradesOpen) redirect("/transactions");
  const sp = await searchParams;
  const rosters = await getLeagueRosters(ctx.league.id);
  const pack = (teamId: string) =>
    (rosters.get(teamId) ?? []).map((p) => ({ id: p.id, name: p.name, pos: p.position, club: p.club?.short_name || p.club?.name || "", clubId: p.club_id }));
  return (
    <Page title="Предложить обмен">
      <TradeBuilder
        settings={ctx.settings}
        me={{ id: ctx.team.id, players: pack(ctx.team.id) }}
        others={ctx.teams.filter((t) => t.id !== ctx.team.id).map((t) => ({ id: t.id, name: t.name, players: pack(t.id) }))}
        initialWith={typeof sp.with === "string" ? sp.with : null}
        initialGet={typeof sp.get === "string" ? sp.get : null}
      />
    </Page>
  );
}
