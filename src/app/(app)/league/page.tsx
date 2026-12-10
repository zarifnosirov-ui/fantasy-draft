import Link from "next/link";
import { requireContext, type AppContext } from "@/lib/context";
import { getGameweeks, getLeagueRosters, getMatchups, getStandings } from "@/lib/data";
import { requireSeason } from "@/lib/views";
import { formatLeagueTime } from "@/lib/domain/time";
import { STAGE_LABEL, playoffWinner } from "@/lib/domain/schedule";
import { Card, Emblem, Empty, Page, Pos, SectionTitle, Tabs } from "@/components/ui";
import type { Matchup, Team } from "@/lib/types";

export default async function LeaguePage({ searchParams }: PageProps<"/league">) {
  const ctx = await requireContext();
  requireSeason(ctx);
  const sp = await searchParams;
  const tab = typeof sp.tab === "string" ? sp.tab : "table";
  return (
    <Page title={ctx.league.name}>
      <Tabs
        active={tab}
        items={[
          { key: "table", label: "Таблица", href: "/league" },
          { key: "calendar", label: "Календарь", href: "/league?tab=calendar" },
          { key: "playoffs", label: "Плей-офф", href: "/league?tab=playoffs" },
          { key: "teams", label: "Составы", href: "/league?tab=teams" },
        ]}
      />
      {tab === "table" && <Table ctx={ctx} />}
      {tab === "calendar" && <Calendar ctx={ctx} />}
      {tab === "playoffs" && <Playoffs ctx={ctx} />}
      {tab === "teams" && <Teams ctx={ctx} />}
    </Page>
  );
}

const teamOf = (ctx: AppContext, id: string | null): Team | undefined => (id ? ctx.teams.find((t) => t.id === id) : undefined);

async function Table({ ctx }: { ctx: AppContext }) {
  const st = await getStandings(ctx.league.id, ctx.teams.map((t) => t.id));
  return (
    <>
      <Card className="overflow-x-auto p-0">
        <table className="w-full text-sm">
          <thead className="text-[11px] uppercase tracking-wider text-mute">
            <tr className="border-b border-line">
              <th className="py-2 pl-3 text-left">#</th>
              <th className="text-left">Команда</th>
              <th className="px-1.5">И</th>
              <th className="px-1.5">В</th>
              <th className="px-1.5">Н</th>
              <th className="px-1.5">П</th>
              <th className="px-1.5">О</th>
              <th className="pr-3 text-right">Ф-очки</th>
            </tr>
          </thead>
          <tbody className="tabular">
            {st.map((r, i) => {
              const t = teamOf(ctx, r.teamId)!;
              return (
                <tr key={r.teamId} className={`border-b border-line/50 last:border-0 ${t.id === ctx.team.id ? "bg-surface-2" : ""}`}>
                  <td className={`py-2.5 pl-3 font-mono ${i < ctx.settings.playoffTeams ? "text-pitch" : "text-mute"}`}>{i + 1}</td>
                  <td>
                    <Link href={`/league/team/${t.id}`} className="flex items-center gap-2">
                      <Emblem emblem={t.emblem} color={t.color} size={24} />
                      <span className="truncate">{t.name}</span>
                    </Link>
                  </td>
                  <td className="text-center">{r.played}</td>
                  <td className="text-center">{r.won}</td>
                  <td className="text-center">{r.drawn}</td>
                  <td className="text-center">{r.lost}</td>
                  <td className="text-center font-semibold">{r.points}</td>
                  <td className="pr-3 text-right">{r.fantasyPoints}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
      <p className="mt-2 px-1 text-xs text-mute">
        Победа — 3 очка, ничья — 1. При равенстве — сумма фэнтези-очков, затем личные встречи. В плей-офф выходят {ctx.settings.playoffTeams} лучших.
      </p>
      <a href="/api/export/standings.csv" className="mt-3 inline-block px-1 text-sm text-info">
        Скачать таблицу (CSV)
      </a>
    </>
  );
}

function MatchRow({ ctx, m, started }: { ctx: AppContext; m: Matchup; started: boolean }) {
  const a = teamOf(ctx, m.team_a);
  const b = teamOf(ctx, m.team_b);
  return (
    <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 px-3 py-2 text-sm">
      <span className={`truncate ${m.result === "A" ? "font-semibold" : ""}`}>{a?.name}</span>
      <span className="font-mono text-xs text-mute tabular">{started ? `${m.score_a} : ${m.score_b}` : "—"}</span>
      <span className={`truncate text-right ${m.result === "B" ? "font-semibold" : ""}`}>{b?.name ?? "Медиана"}</span>
    </div>
  );
}

async function Calendar({ ctx }: { ctx: AppContext }) {
  const [gws, matchups] = await Promise.all([getGameweeks(ctx.league.id), getMatchups(ctx.league.id)]);
  if (!gws.length) return <Empty>Календарь появится после драфта</Empty>;
  return (
    <div className="flex flex-col gap-3">
      {gws.map((g) => (
        <Card key={g.id} className="p-0">
          <Link href={`/tour?gw=${g.number}`} className="flex items-center justify-between border-b border-line px-3 py-2 text-sm">
            <span className="font-medium">
              Тур {g.number}
              {g.is_playoff && <span className="ml-2 text-xs text-gold">плей-офф</span>}
            </span>
            <span className="text-xs text-mute">{formatLeagueTime(g.deadline, ctx.league.timezone)}</span>
          </Link>
          {matchups
            .filter((m) => m.gameweek_id === g.id)
            .map((m) => (
              <MatchRow key={m.id} ctx={ctx} m={m} started={new Date(g.deadline) <= new Date()} />
            ))}
          {g.is_playoff && !matchups.some((m) => m.gameweek_id === g.id) && <p className="px-3 py-2 text-xs text-mute">Пары определятся после предыдущего тура</p>}
        </Card>
      ))}
    </div>
  );
}

async function Playoffs({ ctx }: { ctx: AppContext }) {
  const [gws, matchups] = await Promise.all([getGameweeks(ctx.league.id), getMatchups(ctx.league.id)]);
  const po = matchups.filter((m) => m.stage !== "regular");
  if (!po.length) {
    return <Empty>Сетка плей-офф построится автоматически после последнего тура регулярки. Полуфиналы: 1–4 и 2–3, утешительный кубок — 5 и 6 места.</Empty>;
  }
  const byGw = new Map(gws.map((g) => [g.id, g]));
  const stages = ["semifinal", "final", "third_place", "consolation"] as const;
  return (
    <div className="flex flex-col gap-3">
      {stages.map((stage) => {
        const list = po.filter((m) => m.stage === stage);
        if (!list.length) return null;
        return (
          <div key={stage}>
            <SectionTitle>{STAGE_LABEL[stage]}</SectionTitle>
            <Card className="divide-y divide-line p-0">
              {list.map((m) => {
                const g = byGw.get(m.gameweek_id);
                const done = !!m.result && m.team_b;
                const w = done ? playoffWinner({ stage: "final", a: m.team_a, b: m.team_b!, seedA: m.seed_a ?? 0, seedB: m.seed_b ?? 0, scoreA: m.score_a, scoreB: m.score_b }) : null;
                return (
                  <div key={m.id} className="px-3 py-2">
                    <p className="text-[11px] text-mute">Тур {g?.number}</p>
                    <MatchRow ctx={ctx} m={m} started={!!g && new Date(g.deadline) <= new Date()} />
                    {w && stage !== "consolation" && <p className="text-xs text-pitch">Проходит: {teamOf(ctx, w.winner)?.name}</p>}
                  </div>
                );
              })}
            </Card>
            {stage === "consolation" && (() => {
              const sum = new Map<string, number>();
              for (const m of list) {
                sum.set(m.team_a, (sum.get(m.team_a) ?? 0) + m.score_a);
                if (m.team_b) sum.set(m.team_b, (sum.get(m.team_b) ?? 0) + m.score_b);
              }
              const total = [...sum].map(([id, pts]) => `${teamOf(ctx, id)?.name} ${Math.round(pts * 10) / 10}`).join(" — ");
              return <p className="mt-1 px-1 text-xs text-mute">По сумме двух туров: {total}</p>;
            })()}
          </div>
        );
      })}
    </div>
  );
}

async function Teams({ ctx }: { ctx: AppContext }) {
  const rosters = await getLeagueRosters(ctx.league.id);
  return (
    <div className="flex flex-col gap-3">
      {ctx.teams.map((t) => (
        <Card key={t.id} className="p-0">
          <Link href={`/league/team/${t.id}`} className="flex items-center gap-2 border-b border-line px-3 py-2.5">
            <Emblem emblem={t.emblem} color={t.color} size={26} />
            <span className="flex-1 font-medium">{t.name}</span>
            <span className="text-xs text-mute">{t.role === "commissioner" ? "комиссар" : ""}</span>
          </Link>
          <div className="flex flex-wrap gap-1 p-3">
            {(rosters.get(t.id) ?? []).map((p) => (
              <Link key={p.id} href={`/players/${p.id}`} className="flex items-center gap-1 rounded-lg bg-surface-2 px-1.5 py-1 text-xs">
                <Pos p={p.position} />
                {p.name}
              </Link>
            ))}
          </div>
        </Card>
      ))}
      <a href="/api/export/rosters.csv" className="px-1 text-sm text-info">
        Скачать составы (CSV)
      </a>
    </div>
  );
}
