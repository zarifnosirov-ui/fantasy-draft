"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { actionContext, ActionError, run } from "@/lib/context";
import { getGameweeks, getRoster } from "@/lib/data";
import { saveLineup as save } from "@/lib/services/season";
import { audit } from "@/lib/log";

const lineupSchema = z.object({
  formation: z.string(),
  starters: z.array(z.string().uuid()),
  bench: z.array(z.string().uuid()),
  captainId: z.string().uuid().nullable(),
  viceId: z.string().uuid().nullable(),
});

/** Сохранение состава на тур (ФТ-12). Менеджер — за себя, комиссар — за любую команду (ФТ-30). */
export async function saveLineup(gameweekId: string, raw: unknown, teamId?: string) {
  return run(async () => {
    const ctx = await actionContext();
    const targetTeam = teamId ?? ctx.team.id;
    if (targetTeam !== ctx.team.id && !ctx.isCommissioner) throw new ActionError("Доступно только комиссару");
    if (!ctx.teams.some((t) => t.id === targetTeam)) throw new ActionError("Команда не найдена");
    const lineup = lineupSchema.parse(raw);
    const gw = (await getGameweeks(ctx.league.id)).find((g) => g.id === gameweekId);
    if (!gw) throw new ActionError("Тур не найден");
    const force = targetTeam !== ctx.team.id && ctx.isCommissioner;
    if (!force && new Date(gw.deadline) <= new Date()) throw new ActionError("Дедлайн прошёл — состав на этот тур заблокирован");
    if (gw.status === "closed") throw new ActionError("Тур закрыт");
    const roster = (await getRoster(ctx.league.id, targetTeam)).map((p) => ({ id: p.id, position: p.position, rank: p.rank }));
    try {
      await save(targetTeam, gw, lineup, roster, ctx.settings, force);
    } catch (e) {
      if (e instanceof Error && !("code" in e)) throw new ActionError(e.message);
      throw e;
    }
    if (force) await audit(ctx.league.id, ctx.userId, "lineup.set_for_team", { teamId: targetTeam, gameweek: gw.number });
    revalidatePath("/team");
    revalidatePath("/tour");
  }, "Состав сохранён");
}
