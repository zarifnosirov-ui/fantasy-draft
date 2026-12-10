import "server-only";
import { admin } from "@/lib/supabase/admin";

/** Журнал действий (ФТ-29). */
export async function audit(leagueId: string, userId: string | null, action: string, data: Record<string, unknown> = {}) {
  await admin().from("audit_log").insert({ league_id: leagueId, user_id: userId, action, data });
}

/** Лента лиги: сделки, итоги туров, разбор заявок. */
export async function feed(leagueId: string, kind: string, text: string, data: Record<string, unknown> = {}) {
  await admin().from("feed").insert({ league_id: leagueId, kind, text, data });
}
