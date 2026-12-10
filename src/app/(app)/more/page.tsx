import Link from "next/link";
import { requireContext } from "@/lib/context";
import { admin } from "@/lib/supabase/admin";
import { env } from "@/lib/env";
import { Card, Emblem, Page, SectionTitle } from "@/components/ui";
import { GuestToggle, SettingsVote } from "./more-client";

export default async function MorePage() {
  const ctx = await requireContext();
  const { data: proposals } = await admin().from("settings_proposals").select("*, approvals:settings_approvals(team_id, approve)").eq("league_id", ctx.league.id).eq("status", "pending");
  const guestUrl = ctx.league.guest_token ? `${env.siteUrl()}/public/${ctx.league.guest_token}` : null;
  const links = [
    { href: "/transactions", label: "Обмены и заявки", note: "заявки, обмены, голосования, история" },
    { href: "/league?tab=calendar", label: "Календарь туров" },
    { href: "/draft", label: "Драфт", note: ctx.league.status === "setup" ? "лобби" : "итоги драфта" },
    ...(ctx.isCommissioner ? [{ href: "/admin", label: "Админка комиссара", note: "настройки, статистика, журнал" }] : []),
  ];
  return (
    <Page title="Ещё">
      <Card className="mb-4 flex items-center gap-3">
        <Emblem emblem={ctx.team.emblem} color={ctx.team.color} size={44} />
        <div className="flex-1">
          <p className="font-medium">{ctx.team.name}</p>
          <p className="text-sm text-mute">
            {ctx.profile?.name} · {ctx.isCommissioner ? "комиссар" : "менеджер"}
          </p>
        </div>
        <Link href="/team" className="text-sm text-info">
          Изменить
        </Link>
      </Card>

      {!!proposals?.length && (
        <>
          <SectionTitle>Изменение настроек — нужно ваше подтверждение</SectionTitle>
          {proposals.map((p) => (
            <SettingsVote
              key={p.id}
              id={p.id}
              summary={p.summary ?? "Изменение настроек"}
              approved={(p.approvals as { team_id: string; approve: boolean }[]).filter((a) => a.approve).length}
              total={ctx.teams.length}
              mine={(p.approvals as { team_id: string; approve: boolean }[]).find((a) => a.team_id === ctx.team.id)?.approve ?? null}
            />
          ))}
        </>
      )}

      <Card className="divide-y divide-line p-0">
        {links.map((l) => (
          <Link key={l.href} href={l.href} className="flex items-center justify-between px-4 py-3.5">
            <span>
              {l.label}
              {l.note && <span className="block text-xs text-mute">{l.note}</span>}
            </span>
            <span className="text-mute">›</span>
          </Link>
        ))}
      </Card>

      <SectionTitle>Правила лиги</SectionTitle>
      <Card className="text-sm leading-relaxed text-mute">
        <p>
          Состав {ctx.settings.squad.GK + ctx.settings.squad.DEF + ctx.settings.squad.MID + ctx.settings.squad.FWD} игроков ({ctx.settings.squad.GK} ВРТ, {ctx.settings.squad.DEF} ЗАЩ, {ctx.settings.squad.MID} ПЗ, {ctx.settings.squad.FWD} НАП), не больше {ctx.settings.clubLimit} из одного клуба.
        </p>
        <p className="mt-1">Схемы: {ctx.settings.formations.join(", ")}.</p>
        <p className="mt-1">
          Гол: ВРТ/ЗАЩ +{ctx.settings.scoring.goal.DEF}, ПЗ +{ctx.settings.scoring.goal.MID}, НАП +{ctx.settings.scoring.goal.FWD}; передача +{ctx.settings.scoring.assist}; сухой матч ВРТ/ЗАЩ +{ctx.settings.scoring.cleanSheet.DEF}; ЖК {ctx.settings.scoring.yellowCard}, КК {ctx.settings.scoring.redCard}; капитан ×{ctx.settings.scoring.captainMultiplier}.
        </p>
      </Card>

      {ctx.isCommissioner && guestUrl && (
        <>
          <SectionTitle>Гостевой доступ</SectionTitle>
          <GuestToggle enabled={ctx.settings.guestAccess} url={guestUrl} />
        </>
      )}

      <SectionTitle>Приложение</SectionTitle>
      <Card className="text-sm text-mute">
        Установите на главный экран: в Safari — «Поделиться» → «На экран „Домой“», в Chrome — меню → «Установить приложение».
      </Card>

      <form action="/auth/signout" method="post" className="mt-6 text-center">
        <button className="text-sm text-danger">Выйти</button>
      </form>
    </Page>
  );
}
