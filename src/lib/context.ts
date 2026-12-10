import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { admin } from "@/lib/supabase/admin";
import { parseSettings, type LeagueSettings } from "@/lib/domain/settings";
import type { League, Profile, Team } from "@/lib/types";

export const getSessionUser = cache(async () => {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  return data.user ?? null;
});

/** Приложение ведёт одну лигу: берём первую созданную. */
export const getLeague = cache(async (): Promise<League | null> => {
  const { data } = await admin().from("leagues").select("*").order("created_at").limit(1).maybeSingle();
  return (data as League) ?? null;
});

export const getTeams = cache(async (leagueId: string): Promise<Team[]> => {
  const { data } = await admin().from("teams").select("*").eq("league_id", leagueId).order("created_at");
  return (data ?? []) as Team[];
});

export type AppContext = {
  userId: string;
  profile: Profile | null;
  league: League;
  settings: LeagueSettings;
  teams: Team[];
  team: Team;
  isCommissioner: boolean;
};

export const getContext = cache(async (): Promise<AppContext | null> => {
  const user = await getSessionUser();
  if (!user) return null;
  const league = await getLeague();
  if (!league) return null;
  const teams = await getTeams(league.id);
  const team = teams.find((t) => t.user_id === user.id);
  if (!team) return null;
  const { data: profile } = await admin().from("profiles").select("*").eq("id", user.id).maybeSingle();
  return {
    userId: user.id,
    profile: profile as Profile | null,
    league,
    settings: parseSettings(league.settings),
    teams,
    team,
    isCommissioner: team.role === "commissioner",
  };
});

/** Для страниц: участник лиги или редирект на вход / создание лиги. */
export async function requireContext(): Promise<AppContext> {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const league = await getLeague();
  if (!league) redirect("/setup");
  const ctx = await getContext();
  if (!ctx) redirect("/no-access");
  return ctx;
}

export async function requireCommissioner(): Promise<AppContext> {
  const ctx = await requireContext();
  if (!ctx.isCommissioner) redirect("/tour");
  return ctx;
}

/** Для server actions: без редиректов, с понятной ошибкой. */
export async function actionContext(opts: { commissioner?: boolean } = {}): Promise<AppContext> {
  const ctx = await getContext();
  if (!ctx) throw new ActionError("Нужно войти в лигу");
  if (opts.commissioner && !ctx.isCommissioner) throw new ActionError("Доступно только комиссару");
  return ctx;
}

export class ActionError extends Error {}

export type ActionResult<T = undefined> = { ok: true; data?: T; message?: string } | { ok: false; error: string };

/** Обёртка server action: ловит ActionError и возвращает текст ошибки клиенту. */
export async function run<T>(fn: () => Promise<T | void>, message?: string): Promise<ActionResult<T>> {
  try {
    const data = await fn();
    return { ok: true, data: data ?? undefined, message };
  } catch (e) {
    if (e instanceof ActionError) return { ok: false, error: e.message };
    // redirect() и notFound() бросают специальные ошибки — пропускаем их дальше
    if (e && typeof e === "object" && "digest" in e) throw e;
    console.error(e);
    return { ok: false, error: dbErrorText(e) };
  }
}

const DB_ERRORS: Record<string, string> = {
  DRAFT_NOT_LIVE: "Драфт сейчас не идёт",
  STALE_PICK: "Этот пик уже сделан — состояние обновлено",
  NOT_YOUR_TURN: "Сейчас не ваш ход",
  PLAYER_TAKEN: "Игрок уже в другой команде",
  POSITION_FULL: "Позиция уже заполнена",
  CLUB_LIMIT: "Превышен лимит игроков из одного клуба",
  DROP_NOT_OWNED: "Отчисляемого игрока уже нет в составе",
  PLAYER_MOVED: "Кого-то из игроков уже нет в составе",
  TRADE_NOT_VOTING: "Обмен уже не на голосовании",
  NO_PICKS: "Пиков ещё нет",
};

export function dbErrorText(e: unknown): string {
  const msg = e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message) : String(e);
  for (const [code, text] of Object.entries(DB_ERRORS)) if (msg.includes(code)) return text;
  if (msg.includes("roster_one_owner")) return DB_ERRORS.PLAYER_TAKEN;
  return "Что-то пошло не так. Попробуйте ещё раз";
}
