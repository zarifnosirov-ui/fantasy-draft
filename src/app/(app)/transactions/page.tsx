import { requireContext } from "@/lib/context";
import { admin } from "@/lib/supabase/admin";
import { getPlayersByIds } from "@/lib/data";
import { transactionState } from "@/lib/services/transactions";
import { requireSeason } from "@/lib/views";
import { formatLeagueTime } from "@/lib/domain/time";
import { Card, Empty, LinkButton, Page, SectionTitle } from "@/components/ui";
import type { FeedItem, Trade, WaiverClaim } from "@/lib/types";
import { ClaimList, TradeCard } from "./tx-client";

export default async function TransactionsPage() {
  const ctx = await requireContext();
  requireSeason(ctx);
  const db = admin();
  const [state, claimsRes, tradesRes, votesRes, feedRes] = await Promise.all([
    transactionState(ctx.league),
    db.from("waiver_claims").select("*").eq("team_id", ctx.team.id).order("priority"),
    db.from("trades").select("*").eq("league_id", ctx.league.id).order("created_at", { ascending: false }).limit(50),
    db.from("trade_votes").select("trade_id, team_id, approve"),
    db.from("feed").select("*").eq("league_id", ctx.league.id).in("kind", ["trade", "waivers", "free_agent", "commissioner"]).order("created_at", { ascending: false }).limit(40),
  ]);
  const claims = (claimsRes.data ?? []) as WaiverClaim[];
  const trades = (tradesRes.data ?? []) as Trade[];
  const ids = [...claims.flatMap((c) => [c.add_player_id, c.drop_player_id]), ...trades.flatMap((t) => [...t.give_players, ...t.get_players])];
  const players = await getPlayersByIds([...new Set(ids)]);
  const pname = Object.fromEntries([...players].map(([id, p]) => [id, `${p.name} (${p.club?.short_name || p.club?.name || ""})`]));
  const tname = Object.fromEntries(ctx.teams.map((t) => [t.id, t.name]));
  const votes = (votesRes.data ?? []) as { trade_id: string; team_id: string; approve: boolean }[];
  const pending = claims.filter((c) => c.status === "pending");
  const incoming = trades.filter((t) => t.status === "proposed" && t.to_team === ctx.team.id);
  const outgoing = trades.filter((t) => t.status === "proposed" && t.from_team === ctx.team.id);
  const voting = trades.filter((t) => t.status === "voting");
  const closed = trades.filter((t) => !["proposed", "voting"].includes(t.status)).slice(0, 15);
  const tz = ctx.league.timezone;
  const view = (t: Trade) => ({
    id: t.id,
    from: tname[t.from_team],
    to: tname[t.to_team],
    give: t.give_players.map((id) => pname[id] ?? "?"),
    get: t.get_players.map((id) => pname[id] ?? "?"),
    message: t.message,
    status: t.status,
    reason: t.reason,
    voteEnds: t.vote_ends_at ? formatLeagueTime(t.vote_ends_at, tz) : null,
    party: t.from_team === ctx.team.id || t.to_team === ctx.team.id,
    myVote: votes.find((v) => v.trade_id === t.id && v.team_id === ctx.team.id)?.approve ?? null,
    against: votes.filter((v) => v.trade_id === t.id && !v.approve).length,
    forVotes: votes.filter((v) => v.trade_id === t.id && v.approve).length,
  });

  return (
    <Page title="Обмены и заявки" action={state.tradesOpen ? <LinkButton href="/transactions/trade" size="sm" variant="primary">Предложить обмен</LinkButton> : null}>
      <Card className="mb-2 text-sm">
        {state.mode === "claims" && (
          <p>
            Период заявок. Разбор: <b>{state.waiverRunAt ? formatLeagueTime(state.waiverRunAt, tz) : "—"}</b>, по обратному порядку таблицы.
          </p>
        )}
        {state.mode === "free" && <p>Свободные агенты доступны сразу, кто первый{state.next ? ` — до дедлайна ${formatLeagueTime(state.next.deadline, tz)}` : ""}.</p>}
        {state.mode === "closed" && <p>Транзакции сейчас закрыты.</p>}
        {!state.tradesOpen && <p className="mt-1 text-mute">Окно обменов закрыто (после дедлайна {ctx.settings.tradeDeadlineGameweek}-го тура).</p>}
      </Card>

      <SectionTitle>Мои заявки</SectionTitle>
      {pending.length ? (
        <ClaimList claims={pending.map((c) => ({ id: c.id, add: pname[c.add_player_id], drop: pname[c.drop_player_id] }))} />
      ) : (
        <Empty>{state.mode === "claims" ? "Подайте заявку на экране «Игроки»" : "Активных заявок нет"}</Empty>
      )}

      {!!incoming.length && (
        <>
          <SectionTitle>Входящие предложения</SectionTitle>
          {incoming.map((t) => (
            <TradeCard key={t.id} t={view(t)} kind="incoming" />
          ))}
        </>
      )}
      {!!outgoing.length && (
        <>
          <SectionTitle>Мои предложения</SectionTitle>
          {outgoing.map((t) => (
            <TradeCard key={t.id} t={view(t)} kind="outgoing" />
          ))}
        </>
      )}
      {!!voting.length && (
        <>
          <SectionTitle>Голосование лиги</SectionTitle>
          {voting.map((t) => (
            <TradeCard key={t.id} t={view(t)} kind="voting" commissioner={ctx.isCommissioner} />
          ))}
        </>
      )}

      <SectionTitle>История лиги</SectionTitle>
      <Card className="divide-y divide-line p-0">
        {((feedRes.data ?? []) as FeedItem[]).map((f) => (
          <div key={f.id} className="px-4 py-2.5 text-sm">
            <p className="whitespace-pre-line">{f.text}</p>
            <p className="text-[11px] text-mute">{formatLeagueTime(f.created_at, tz)}</p>
          </div>
        ))}
        {closed.map((t) => (
          <div key={t.id} className="px-4 py-2.5 text-sm text-mute">
            Обмен {tname[t.from_team]} ⇄ {tname[t.to_team]}: {STATUS[t.status]}
            {t.reason ? ` (${t.reason})` : ""}
          </div>
        ))}
        {!feedRes.data?.length && !closed.length && <p className="px-4 py-6 text-center text-sm text-mute">Сделок пока не было</p>}
      </Card>
      {claims.some((c) => c.status !== "pending") && (
        <>
          <SectionTitle>Мои прошлые заявки</SectionTitle>
          <Card className="divide-y divide-line p-0">
            {claims
              .filter((c) => c.status !== "pending")
              .slice(0, 20)
              .map((c) => (
                <div key={c.id} className="px-4 py-2 text-sm">
                  {c.status === "won" ? "✅" : c.status === "failed" ? "❌" : "↩️"} +{pname[c.add_player_id]}, −{pname[c.drop_player_id]}
                  {c.reason && <span className="text-mute"> — {c.reason}</span>}
                </div>
              ))}
          </Card>
        </>
      )}
    </Page>
  );
}

const STATUS: Record<string, string> = { executed: "исполнен", rejected: "отклонён", vetoed: "отменён", cancelled: "отозван", failed: "не исполнен" };
