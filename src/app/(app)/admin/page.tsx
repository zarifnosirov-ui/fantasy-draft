import Link from "next/link";
import { requireCommissioner } from "@/lib/context";
import { admin } from "@/lib/supabase/admin";
import { getAllPlayers, getGameweeks, getOwnership } from "@/lib/data";
import { formatLeagueTime } from "@/lib/domain/time";
import { env } from "@/lib/env";
import { Card, Page, SectionTitle } from "@/components/ui";
import { GameweekActions, JobsPanel, RanksImport, RemoveManager, SettingsEditor, TelegramChat, TransferForm } from "./admin-client";

const GW_STATUS: Record<string, string> = { open: "открыт", live: "идёт", scoring: "подсчёт / итоги", closed: "закрыт" };

export default async function AdminPage() {
  const ctx = await requireCommissioner();
  const db = admin();
  const today = new Date().toISOString().slice(0, 10);
  const [gws, usage, jobs, log, players, owned, clubsCount] = await Promise.all([
    getGameweeks(ctx.league.id),
    db.from("api_usage").select("requests").eq("day", today).maybeSingle(),
    db.from("job_runs").select("*"),
    db.from("audit_log").select("*, profile:profiles(name)").eq("league_id", ctx.league.id).order("created_at", { ascending: false }).limit(100),
    getAllPlayers(),
    getOwnership(ctx.league.id),
    db.from("clubs").select("id", { count: "exact", head: true }),
  ]);
  const tz = ctx.league.timezone;
  const teamName = new Map(ctx.teams.map((t) => [t.id, t.name]));

  return (
    <Page title="Админка комиссара">
      <SectionTitle>Данные и фоновые задачи</SectionTitle>
      <Card className="text-sm">
        <p>
          Провайдер: <b>{env.statsProvider()}</b> · клубов: {clubsCount.count ?? 0} · игроков: {players.length} · запросов к API сегодня: {usage.data?.requests ?? 0} из {env.apiDailyLimit()}
        </p>
        <div className="mt-2 grid grid-cols-2 gap-1 text-xs text-mute">
          {(jobs.data ?? []).map((j) => (
            <span key={j.job}>
              {j.job}: {formatLeagueTime(j.last_run_at, tz)}
            </span>
          ))}
        </div>
        <JobsPanel />
      </Card>

      <SectionTitle>Туры</SectionTitle>
      <Card className="divide-y divide-line p-0">
        {gws.map((g) => (
          <div key={g.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
            <span className="w-14 font-medium">Тур {g.number}</span>
            <span className="flex-1 text-xs text-mute">
              {formatLeagueTime(g.deadline, tz)} · {GW_STATUS[g.status]}
              {g.waivers_processed_at ? " · заявки разобраны" : ""}
            </span>
            <GameweekActions id={g.id} number={g.number} status={g.status} future={new Date(g.deadline) > new Date()} />
          </div>
        ))}
        {!gws.length && <p className="px-3 py-4 text-sm text-mute">Туры появятся после драфта</p>}
      </Card>
      <p className="mt-1 px-1 text-xs text-mute">«+7 дней» сдвигает тур и все следующие (перерыв на сборные). Пересчёт идемпотентен — можно запускать сколько угодно.</p>

      <SectionTitle>Составы</SectionTitle>
      <Card>
        <TransferForm
          players={players.map((p) => ({ id: p.id, label: `${p.name} — ${p.club?.name ?? ""}${owned.get(p.id) ? ` [${teamName.get(owned.get(p.id)!)}]` : ""}` }))}
          teams={ctx.teams.map((t) => ({ id: t.id, name: t.name }))}
        />
      </Card>
      <Card className="mt-2 divide-y divide-line p-0">
        {ctx.teams.map((t) => (
          <div key={t.id} className="flex items-center gap-2 px-3 py-2 text-sm">
            <span className="flex-1">
              {t.name} {!t.user_id && <span className="text-xs text-gold">без менеджера</span>}
            </span>
            <Link href={`/team?team=${t.id}`} className="text-xs text-info">
              состав
            </Link>
            {t.id !== ctx.team.id && <RemoveManager teamId={t.id} name={t.name} />}
          </div>
        ))}
      </Card>

      <SectionTitle>Настройки лиги</SectionTitle>
      <SettingsEditor settings={ctx.settings} locked={ctx.league.settings_locked} />

      <SectionTitle>Telegram</SectionTitle>
      <TelegramChat value={ctx.settings.telegramChatId ?? ""} />

      <SectionTitle>Рейтинг игроков для драфта</SectionTitle>
      <RanksImport />

      <SectionTitle>Журнал действий</SectionTitle>
      <Card className="max-h-[480px] divide-y divide-line overflow-y-auto p-0 text-xs">
        {(log.data ?? []).map((l) => (
          <div key={l.id} className="px-3 py-2">
            <div className="flex justify-between gap-2">
              <span className="font-mono text-ink">{l.action}</span>
              <span className="text-mute">{formatLeagueTime(l.created_at, tz)}</span>
            </div>
            <div className="text-mute">
              {(l.profile as { name: string } | null)?.name ?? "система"}
              {l.data && Object.keys(l.data).length ? ` · ${JSON.stringify(l.data).slice(0, 160)}` : ""}
            </div>
          </div>
        ))}
      </Card>
    </Page>
  );
}
