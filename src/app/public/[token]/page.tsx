import { notFound } from "next/navigation";
import { getLeague, getTeams } from "@/lib/context";
import { getGameweeks, getMatchups, getStandings } from "@/lib/data";
import { parseSettings } from "@/lib/domain/settings";
import { Card, Emblem, SectionTitle } from "@/components/ui";

/** Гостевой просмотр: таблица и результаты без входа (если включено в настройках). */
export default async function GuestPage({ params }: PageProps<"/public/[token]">) {
  const { token } = await params;
  const league = await getLeague();
  if (!league || league.guest_token !== token || !parseSettings(league.settings).guestAccess) notFound();
  const teams = await getTeams(league.id);
  const [standings, gws, matchups] = await Promise.all([getStandings(league.id, teams.map((t) => t.id)), getGameweeks(league.id), getMatchups(league.id)]);
  const name = (id: string | null) => (id ? teams.find((t) => t.id === id)?.name : "Медиана");
  const done = gws.filter((g) => g.published_at).reverse().slice(0, 5);
  return (
    <main className="mx-auto max-w-2xl px-3 py-6">
      <p className="text-xs uppercase tracking-wider text-mute">Гостевой просмотр</p>
      <h1 className="mb-4 text-2xl font-semibold">{league.name}</h1>
      <Card className="p-0">
        {standings.map((r, i) => {
          const t = teams.find((x) => x.id === r.teamId)!;
          return (
            <div key={r.teamId} className="flex items-center gap-3 border-b border-line px-4 py-2.5 text-sm last:border-0">
              <span className="w-4 font-mono text-mute">{i + 1}</span>
              <Emblem emblem={t.emblem} color={t.color} size={24} />
              <span className="flex-1">{t.name}</span>
              <span className="font-mono text-mute">
                {r.won}-{r.drawn}-{r.lost}
              </span>
              <span className="w-8 text-right font-semibold">{r.points}</span>
            </div>
          );
        })}
      </Card>
      {done.map((g) => (
        <div key={g.id}>
          <SectionTitle>Тур {g.number}</SectionTitle>
          <Card className="divide-y divide-line p-0">
            {matchups
              .filter((m) => m.gameweek_id === g.id)
              .map((m) => (
                <div key={m.id} className="grid grid-cols-[1fr_auto_1fr] gap-2 px-4 py-2 text-sm">
                  <span>{name(m.team_a)}</span>
                  <span className="font-mono">
                    {m.score_a} : {m.score_b}
                  </span>
                  <span className="text-right">{name(m.team_b)}</span>
                </div>
              ))}
          </Card>
        </div>
      ))}
      <a href={`/api/export/standings.csv?guest=${token}`} className="mt-4 inline-block text-sm text-info">
        Скачать таблицу (CSV)
      </a>
    </main>
  );
}
