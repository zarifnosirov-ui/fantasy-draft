import { NextResponse } from "next/server";
import { cronAuthorized } from "@/lib/cron";
import { tick } from "@/lib/services/jobs";

export const maxDuration = 60;

/** Каждую минуту: таймер драфта, дедлайны, публикация туров, заявки, обмены. */
export async function POST(request: Request) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return NextResponse.json(await tick());
}
export const GET = POST;
