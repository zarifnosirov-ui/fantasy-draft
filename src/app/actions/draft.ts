"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { admin } from "@/lib/supabase/admin";
import { actionContext, ActionError, run } from "@/lib/context";
import { audit } from "@/lib/log";
import * as draft from "@/lib/services/draft";
import { getDraft } from "@/lib/data";

const wrap = (fn: () => Promise<void>, message?: string) =>
  run(async () => {
    try {
      await fn();
    } catch (e) {
      if (e instanceof Error && !(e instanceof ActionError) && !/^[A-Z_]+$/.test(e.message) && !("code" in e)) throw new ActionError(e.message);
      throw e;
    }
    revalidatePath("/draft");
  }, message);

export async function drawDraftOrder() {
  return wrap(async () => {
    const ctx = await actionContext({ commissioner: true });
    await draft.drawOrder(ctx.league, ctx.userId);
  }, "Жребий проведён");
}

export async function startDraft() {
  return wrap(async () => {
    const ctx = await actionContext({ commissioner: true });
    await draft.startDraft(ctx.league, ctx.userId);
  });
}

export async function pauseDraft() {
  return wrap(async () => {
    const ctx = await actionContext({ commissioner: true });
    await draft.pauseDraft(ctx.league, ctx.userId);
  });
}

export async function resumeDraft() {
  return wrap(async () => {
    const ctx = await actionContext({ commissioner: true });
    await draft.resumeDraft(ctx.league, ctx.userId);
  });
}

export async function undoPick() {
  return wrap(async () => {
    const ctx = await actionContext({ commissioner: true });
    await draft.undoLastPick(ctx.league, ctx.userId);
  }, "Последний пик отменён, драфт на паузе");
}

export async function pickPlayer(playerId: string, pickNo: number) {
  return wrap(async () => {
    const ctx = await actionContext();
    await draft.makePick(ctx.league, ctx.team.id, z.string().uuid().parse(playerId), { auto: false, userId: ctx.userId, pickNo });
  });
}

/** Список пожеланий: полный упорядоченный список id. */
export async function saveWishlist(ids: string[]) {
  return run(async () => {
    const ctx = await actionContext();
    const list = z.array(z.string().uuid()).max(200).parse(ids);
    await admin().from("wishlists").delete().eq("team_id", ctx.team.id);
    if (list.length) {
      const { error } = await admin()
        .from("wishlists")
        .insert([...new Set(list)].map((player_id, i) => ({ team_id: ctx.team.id, player_id, position: i + 1 })));
      if (error) throw error;
    }
  });
}

export async function scheduleDraft(input: { scheduledAt: string | null; mode: "live" | "slow" }) {
  return run(async () => {
    const ctx = await actionContext({ commissioner: true });
    const d = await getDraft(ctx.league.id);
    if (d && d.status !== "scheduled") throw new ActionError("Драфт уже начался");
    const scheduledAt = input.scheduledAt ? new Date(input.scheduledAt).toISOString() : null;
    const settings = { ...ctx.settings, draft: { ...ctx.settings.draft, scheduledAt, mode: input.mode } };
    await admin().from("leagues").update({ settings }).eq("id", ctx.league.id);
    if (d) await admin().from("drafts").update({ scheduled_at: scheduledAt }).eq("id", d.id);
    await audit(ctx.league.id, ctx.userId, "draft.schedule", { scheduledAt, mode: input.mode });
    revalidatePath("/draft");
  }, "Сохранено");
}
