"use server";
import crypto from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { admin } from "@/lib/supabase/admin";
import { actionContext, ActionError, getLeague, getSessionUser, getTeams, run } from "@/lib/context";
import { DEFAULT_SETTINGS, parseSettings, settingsSchema } from "@/lib/domain/settings";
import { DEFAULT_TZ } from "@/lib/domain/time";
import { audit, feed } from "@/lib/log";
import { notifyTeams } from "@/lib/telegram";

const teamSchema = z.object({
  name: z.string().trim().min(2, "Название — минимум 2 символа").max(30, "Название — до 30 символов"),
  emblem: z.string().trim().min(1).max(8),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
});

/** Создание лиги (ФТ-1). Доступно, только пока лиги нет: создатель становится комиссаром. */
export async function createLeague(input: { leagueName: string; maxTeams: number; timezone: string; teamName: string; emblem: string; color: string }) {
  return run(async () => {
    const user = await getSessionUser();
    if (!user) throw new ActionError("Нужно войти");
    if (await getLeague()) throw new ActionError("Лига уже создана");
    const name = z.string().trim().min(2).max(40).parse(input.leagueName);
    const maxTeams = z.number().int().min(4).max(6).parse(input.maxTeams);
    const team = teamSchema.parse({ name: input.teamName, emblem: input.emblem, color: input.color });
    const tz = input.timezone || DEFAULT_TZ;
    try {
      new Intl.DateTimeFormat("ru", { timeZone: tz });
    } catch {
      throw new ActionError("Неизвестный часовой пояс");
    }
    const { data: league, error } = await admin()
      .from("leagues")
      .insert({ name, max_teams: maxTeams, timezone: tz, settings: DEFAULT_SETTINGS, created_by: user.id, guest_token: crypto.randomBytes(12).toString("base64url") })
      .select("*")
      .single();
    if (error) throw error;
    await admin().from("teams").insert({ league_id: league.id, user_id: user.id, role: "commissioner", ...team });
    await admin().from("drafts").insert({ league_id: league.id });
    await audit(league.id, user.id, "league.create", { name, maxTeams });
    redirect("/draft");
  });
}

/** Одноразовая ссылка-приглашение. */
export async function createInvite() {
  return run(async () => {
    const ctx = await actionContext({ commissioner: true });
    if (ctx.teams.length >= ctx.league.max_teams) throw new ActionError(`В лиге уже ${ctx.league.max_teams} команд`);
    const token = crypto.randomBytes(16).toString("base64url");
    await admin().from("invites").insert({ token, league_id: ctx.league.id, created_by: ctx.userId });
    await audit(ctx.league.id, ctx.userId, "invite.create");
    return { token };
  });
}

/** Вход по приглашению: создаёт команду и привязывает к лиге. */
export async function acceptInvite(token: string, input: { name: string; emblem: string; color: string }) {
  return run(async () => {
    const user = await getSessionUser();
    if (!user) throw new ActionError("Нужно войти");
    const team = teamSchema.parse(input);
    const db = admin();
    const { data: invite } = await db.from("invites").select("*").eq("token", token).maybeSingle();
    if (!invite) throw new ActionError("Приглашение не найдено");
    const teams = await getTeams(invite.league_id);
    if (teams.some((t) => t.user_id === user.id)) redirect("/");
    if (invite.used_by) throw new ActionError("Приглашение уже использовано");
    if (new Date(invite.expires_at) < new Date()) throw new ActionError("Срок приглашения истёк");
    const league = await getLeague();
    if (!league || league.id !== invite.league_id) throw new ActionError("Лига не найдена");
    if (teams.length >= league.max_teams) throw new ActionError("В лиге нет свободных мест");
    if (league.status !== "setup") throw new ActionError("Драфт уже начался — присоединиться нельзя");
    // одноразовость: помечаем приглашение атомарно
    const { data: claimed } = await db.from("invites").update({ used_by: user.id, used_at: new Date().toISOString() }).eq("token", token).is("used_by", null).select("token");
    if (!claimed?.length) throw new ActionError("Приглашение уже использовано");
    const { error } = await db.from("teams").insert({ league_id: league.id, user_id: user.id, role: "manager", ...team });
    if (error) throw error;
    await feed(league.id, "join", `${team.name} присоединилась к лиге`);
    await audit(league.id, user.id, "invite.accept", { team: team.name });
    redirect("/draft");
  });
}

export async function updateMyTeam(input: { name: string; emblem: string; color: string }) {
  return run(async () => {
    const ctx = await actionContext();
    const team = teamSchema.parse(input);
    await admin().from("teams").update(team).eq("id", ctx.team.id);
    revalidatePath("/", "layout");
  }, "Сохранено");
}

/** Настройки до старта драфта (ФТ-2, ФТ-3). */
export async function updateSettings(raw: unknown) {
  return run(async () => {
    const ctx = await actionContext({ commissioner: true });
    const parsed = settingsSchema.safeParse(raw);
    if (!parsed.success) throw new ActionError("Проверьте настройки: " + parsed.error.issues.map((i) => i.path.join(".")).join(", "));
    if (ctx.league.settings_locked) throw new ActionError("Настройки заблокированы — предложите изменение на голосование");
    await admin().from("leagues").update({ settings: parsed.data }).eq("id", ctx.league.id);
    await audit(ctx.league.id, ctx.userId, "settings.update");
    revalidatePath("/", "layout");
  }, "Настройки сохранены");
}

/** После старта драфта изменение возможно только с подтверждения всех менеджеров. */
export async function proposeSettings(raw: unknown, summary: string) {
  return run(async () => {
    const ctx = await actionContext({ commissioner: true });
    const parsed = settingsSchema.safeParse(raw);
    if (!parsed.success) throw new ActionError("Проверьте настройки");
    const { data, error } = await admin()
      .from("settings_proposals")
      .insert({ league_id: ctx.league.id, proposed_by: ctx.team.id, settings: parsed.data, summary })
      .select("id")
      .single();
    if (error) throw error;
    await admin().from("settings_approvals").insert({ proposal_id: data.id, team_id: ctx.team.id, approve: true });
    await notifyTeams(ctx.teams.filter((t) => t.id !== ctx.team.id).map((t) => t.id), `⚙️ Комиссар предлагает изменить настройки: ${summary}. Подтвердите в разделе «Ещё».`);
    await audit(ctx.league.id, ctx.userId, "settings.propose", { summary });
    revalidatePath("/more");
  }, "Предложение отправлено");
}

export async function voteSettings(proposalId: string, approve: boolean) {
  return run(async () => {
    const ctx = await actionContext();
    const db = admin();
    const { data: p } = await db.from("settings_proposals").select("*").eq("id", proposalId).eq("league_id", ctx.league.id).maybeSingle();
    if (!p || p.status !== "pending") throw new ActionError("Предложение закрыто");
    await db.from("settings_approvals").upsert({ proposal_id: p.id, team_id: ctx.team.id, approve }, { onConflict: "proposal_id,team_id" });
    if (!approve) {
      await db.from("settings_proposals").update({ status: "rejected" }).eq("id", p.id);
    } else {
      const { data: votes } = await db.from("settings_approvals").select("team_id, approve").eq("proposal_id", p.id);
      const yes = new Set((votes ?? []).filter((v) => v.approve).map((v) => v.team_id));
      if (ctx.teams.every((t) => yes.has(t.id))) {
        await db.from("leagues").update({ settings: parseSettings(p.settings) }).eq("id", ctx.league.id);
        await db.from("settings_proposals").update({ status: "applied" }).eq("id", p.id);
        await feed(ctx.league.id, "settings", `Настройки изменены: ${p.summary ?? ""}`);
      }
    }
    await audit(ctx.league.id, ctx.userId, "settings.vote", { proposalId, approve });
    revalidatePath("/more");
  });
}

export async function setGuestAccess(enabled: boolean) {
  return run(async () => {
    const ctx = await actionContext({ commissioner: true });
    const settings = { ...ctx.settings, guestAccess: enabled };
    await admin().from("leagues").update({ settings }).eq("id", ctx.league.id);
    await audit(ctx.league.id, ctx.userId, "settings.guest", { enabled });
    revalidatePath("/more");
  });
}

export async function setTelegramChat(chatId: string) {
  return run(async () => {
    const ctx = await actionContext({ commissioner: true });
    const settings = { ...ctx.settings, telegramChatId: chatId.trim() || null };
    await admin().from("leagues").update({ settings }).eq("id", ctx.league.id);
    await audit(ctx.league.id, ctx.userId, "settings.telegram_chat");
    revalidatePath("/admin");
  }, "Сохранено");
}

/** Исключение участника (до драфта — команда удаляется, после — остаётся без менеджера). */
export async function removeManager(teamId: string) {
  return run(async () => {
    const ctx = await actionContext({ commissioner: true });
    if (teamId === ctx.team.id) throw new ActionError("Нельзя исключить себя");
    const team = ctx.teams.find((t) => t.id === teamId);
    if (!team) throw new ActionError("Команда не найдена");
    if (ctx.league.status === "setup") await admin().from("teams").delete().eq("id", teamId);
    else await admin().from("teams").update({ user_id: null }).eq("id", teamId);
    await audit(ctx.league.id, ctx.userId, "team.remove", { teamId, name: team.name });
    revalidatePath("/", "layout");
  }, "Участник исключён");
}
