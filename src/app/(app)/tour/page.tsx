import Link from "next/link";
import { requireContext } from "@/lib/context";
import { focusGameweek, getGameweeks, getMatchups } from "@/lib/data";
import { requireSeason, teamGameweekView } from "@/lib/views";
import { formatLeagueTime } from "@/lib/domain/time";
import { STAGE_LABEL } from "@/lib/domain/schedule";
import { admin } from "@/lib/supabase/admin";
import { Card, Emblem, Empty, Page, SectionTitle } from "@/components/ui";
import { Countdown } from "@/components/countdown";
import { LineupList } from "@/components/lineup-view";
import type { FeedItem } from "@/lib/types";

const GW_STATUS: Record<string, string> = { open: "Приём составов", live: "Идёт", scoring: "Итоги опубликованы", closed: "Закрыт" };

export default async function TourPage({ searchParams }: PageProps<"/tour">) {
  const ctx = await requireContext();
  requireSeason(ctx);
  const sp = await searchParams;
  const gws = await getGameweeks(ctx.league.id);
  const gw = gws.find((g) => String(g.number) === sp.gw) ?? focusGameweek(gws);
  if (!gw) return <Page title="Тур"><Empty>Календарь ещё не сформирован</Empty></Page>;

  const matchups = (await getMatchups(ctx.league.id)).filter((m) => m.gameweek_id === gw.id);
  const team = (id: string | null) => (id ? ctx.teams.find((t) => t.id === id) : null);
  const mine = matchups.find((m) => m.team_a === ctx.team.id || m.team_b === ctx.team.id);
  const meIsA = mine?.team_a === ctx.team.id;
  const oppId = mine ? (meIsA ? mine.team_b : mine.team_a) : null;
  const myScore = mine ? (meIsA ? mine.score_a : mine.score_b) : null;
  const oppScore = mine ? (meIsA ? mine.score_b : mine.score_a) : null;
  const started = new Date(gw.deadline) <= new Date();
  const [myView, oppView] = await Promise.all([
    teamGameweekView(ctx, ctx.team.id, gw, myScore),
    oppId ? teamGameweekView(ctx, oppId, gw, oppScore) : Promise.resolve(null),
  ]);
  const opp = team(oppId);
  const prev = gws.find((g) => g.number === gw.number - 1);
  const next = gws.find((g) => g.number === gw.number + 1);
  const { data: feedRows } = await admin().from("feed").select("*").eq("league_id", ctx.league.id).order("created_at", { ascending: false }).limit(8);

  return (
    <Page
      title={
        <span className="flex items-center gap-2">
          {prev ? <Link href={`/tour?gw=${prev.number}`} className="px-1 text-mute" aria-label="Предыдущий тур">‹</Link> : <span className="px-1 text-line">‹</span>}
          Тур {gw.number}
          {next ? <Link href={`/tour?gw=${next.number}`} className="px-1 text-mute" aria-label="Следующий тур">›</Link> : <span className="px-1 text-line">›</span>}
        </span>
      }
      action={<span className="rounded-lg bg-surface px-2.5 py-1 text-xs text-mute ring-1 ring-line">{GW_STATUS[gw.status]}</span>}
    >
      <Card className="mb-3 flex items-center justify-between gap-2 py-3 text-sm">
        <span className="text-mute">Дедлайн: {formatLeagueTime(gw.deadline, ctx.league.timezone)}</span>
        {!started && (
          <span className="font-medium text-gold">
            <Countdown to={gw.deadline} prefix="через " />
          </span>
        )}
      </Card>

      {mine ? (
        <Card className="mb-4">
          {mine.stage !== "regular" && <p className="mb-2 text-center text-xs uppercase tracking-wider text-gold">{STAGE_LABEL[mine.stage]}</p>}
          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
            <div className="flex flex-col items-center gap-1 text-center">
              <Emblem emblem={ctx.team.emblem} color={ctx.team.color} size={44} />
              <span className="text-sm font-medium">{ctx.team.name}</span>
            </div>
            <div className="text-center font-mono text-3xl tabular">
              {started ? (
                <>
                  {myScore} <span className="text-mute">:</span> {oppScore}
                </>
              ) : (
                <span className="text-xl text-mute">vs</span>
              )}
            </div>
            <div className="flex flex-col items-center gap-1 text-center">
              {opp ? <Emblem emblem={opp.emblem} color={opp.color} size={44} /> : <span className="text-3xl">〰️</span>}
              <span className="text-sm font-medium">{opp?.name ?? "Медиана тура"}</span>
            </div>
          </div>
          {mine.result && (
            <p className="mt-2 text-center text-sm">
              {mine.result === "D" ? "Ничья" : (mine.result === "A") === meIsA ? <span className="text-pitch">Победа</span> : <span className="text-danger">Поражение</span>}
            </p>
          )}
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <LineupList view={myView} title={<p className="mb-1 text-xs uppercase tracking-wider text-mute">Мой состав {myView.formation ?? ""}</p>} />
            {oppView ? (
              <LineupList view={oppView} title={<p className="mb-1 text-xs uppercase tracking-wider text-mute">{opp?.name} {oppView.formation ?? ""}</p>} />
            ) : (
              <p className="text-sm text-mute">В этом туре вы играете против медианы — среднего результата всех команд.</p>
            )}
          </div>
          {!started && (
            <Link href="/team" className="mt-4 block rounded-xl bg-pitch py-2.5 text-center font-medium text-black">
              Изменить состав
            </Link>
          )}
        </Card>
      ) : (
        <Card className="mb-4 text-sm text-mute">{gw.is_playoff ? "В этом туре у вас нет матча плей-офф." : "Матч не найден."}</Card>
      )}

      <SectionTitle>Все матчи тура</SectionTitle>
      <Card className="divide-y divide-line p-0">
        {matchups.map((m) => {
          const a = team(m.team_a);
          const b = team(m.team_b);
          return (
            <div key={m.id} className={`grid grid-cols-[1fr_auto_1fr] items-center gap-2 px-4 py-3 text-sm ${m.id === mine?.id ? "bg-surface-2" : ""}`}>
              <span className="flex items-center gap-2 truncate">
                {a && <Emblem emblem={a.emblem} color={a.color} size={22} />}
                <span className="truncate">{a?.name}</span>
              </span>
              <span className="font-mono tabular">{started ? `${m.score_a} : ${m.score_b}` : "—"}</span>
              <span className="flex items-center justify-end gap-2 truncate text-right">
                <span className="truncate">{b?.name ?? "Медиана"}</span>
                {b && <Emblem emblem={b.emblem} color={b.color} size={22} />}
              </span>
            </div>
          );
        })}
      </Card>

      {!!feedRows?.length && (
        <>
          <SectionTitle>Лента лиги</SectionTitle>
          <Card className="divide-y divide-line p-0">
            {(feedRows as FeedItem[]).map((f) => (
              <div key={f.id} className="px-4 py-2.5 text-sm">
                <p className="whitespace-pre-line">{f.text}</p>
                <p className="mt-0.5 text-[11px] text-mute">{formatLeagueTime(f.created_at, ctx.league.timezone)}</p>
              </div>
            ))}
          </Card>
        </>
      )}
    </Page>
  );
}
