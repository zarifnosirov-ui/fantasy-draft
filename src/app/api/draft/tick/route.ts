import { NextResponse } from "next/server";
import { getContext } from "@/lib/context";
import { autopickIfExpired } from "@/lib/services/draft";

/** Клиент сообщает, что таймер истёк; сервер сам проверяет время и делает автовыбор. */
export async function POST() {
  const ctx = await getContext();
  if (!ctx) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const picked = await autopickIfExpired(ctx.league);
  return NextResponse.json({ picked });
}
