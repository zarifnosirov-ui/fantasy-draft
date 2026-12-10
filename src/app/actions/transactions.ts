"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { actionContext, ActionError, run } from "@/lib/context";
import * as tx from "@/lib/services/transactions";

const id = z.string().uuid();

function guard(fn: () => Promise<void>, message?: string) {
  return run(async () => {
    try {
      await fn();
    } catch (e) {
      if (e instanceof tx.RuleError) throw new ActionError(e.message);
      throw e;
    }
    revalidatePath("/transactions");
    revalidatePath("/players");
    revalidatePath("/team");
  }, message);
}

export async function addPlayer(addId: string, dropId: string) {
  return guard(async () => {
    const ctx = await actionContext();
    const state = await tx.transactionState(ctx.league);
    if (state.mode === "claims") await tx.submitClaim(ctx.league, ctx.team.id, ctx.userId, id.parse(addId), id.parse(dropId));
    else if (state.mode === "free") await tx.freeAgentSwap(ctx.league, ctx.team.id, ctx.userId, id.parse(addId), id.parse(dropId));
    else throw new ActionError("Транзакции сейчас закрыты");
  });
}

export async function cancelClaim(claimId: string) {
  return guard(async () => {
    const ctx = await actionContext();
    await tx.cancelClaim(ctx.team.id, id.parse(claimId));
  });
}

export async function reorderClaims(ids: string[]) {
  return guard(async () => {
    const ctx = await actionContext();
    await tx.reorderClaims(ctx.team.id, z.array(id).parse(ids));
  });
}

export async function proposeTrade(toTeam: string, give: string[], get: string[], message: string) {
  return guard(async () => {
    const ctx = await actionContext();
    await tx.proposeTrade(ctx.league, ctx.team.id, ctx.userId, id.parse(toTeam), z.array(id).min(1).parse(give), z.array(id).min(1).parse(get), message.slice(0, 300) || null);
  }, "Предложение отправлено");
}

export async function respondTrade(tradeId: string, accept: boolean) {
  return guard(async () => {
    const ctx = await actionContext();
    await tx.respondTrade(ctx.league, ctx.team.id, ctx.userId, id.parse(tradeId), accept);
  });
}

export async function cancelTrade(tradeId: string) {
  return guard(async () => {
    const ctx = await actionContext();
    await tx.cancelTrade(ctx.league, ctx.team.id, ctx.userId, id.parse(tradeId));
  });
}

export async function voteTrade(tradeId: string, approve: boolean) {
  return guard(async () => {
    const ctx = await actionContext();
    await tx.voteTrade(ctx.league, ctx.team.id, ctx.userId, id.parse(tradeId), approve);
  }, "Голос учтён");
}

export async function vetoTrade(tradeId: string, reason: string) {
  return guard(async () => {
    const ctx = await actionContext({ commissioner: true });
    await tx.vetoTrade(ctx.league, ctx.userId, id.parse(tradeId), reason);
  }, "Обмен отменён");
}
