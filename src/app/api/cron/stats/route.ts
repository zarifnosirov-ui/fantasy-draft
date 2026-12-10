import { NextResponse } from "next/server";
import { cronAuthorized } from "@/lib/cron";
import { getLeague } from "@/lib/context";
import { statsJob } from "@/lib/services/sync";

export const maxDuration = 300;

/** Каждые 30 минут: расписание, статистика завершённых матчей, травмы, пересчёт туров. */
export async function POST(request: Request) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return NextResponse.json(await statsJob(await getLeague()));
}
export const GET = POST;
