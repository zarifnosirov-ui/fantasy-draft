import { NextResponse } from "next/server";
import { getContext } from "@/lib/context";
import { admin } from "@/lib/supabase/admin";
import { getDraft } from "@/lib/data";

/** Состояние драфта для синхронизации комнаты (после события Realtime или переподключения). */
export async function GET() {
  const ctx = await getContext();
  if (!ctx) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const draft = await getDraft(ctx.league.id);
  const { data: picks } = draft
    ? await admin().from("draft_picks").select("*").eq("draft_id", draft.id).order("pick_no")
    : { data: [] };
  const { data: wishlist } = await admin().from("wishlists").select("player_id").eq("team_id", ctx.team.id).order("position");
  return NextResponse.json(
    { draft, picks: picks ?? [], wishlist: (wishlist ?? []).map((w) => w.player_id), serverTime: new Date().toISOString() },
    { headers: { "cache-control": "no-store" } },
  );
}
