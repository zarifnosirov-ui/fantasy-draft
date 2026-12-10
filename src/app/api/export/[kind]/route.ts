import { NextResponse, type NextRequest } from "next/server";
import { getContext, getLeague, getTeams } from "@/lib/context";
import { getLeagueRosters, getStandings } from "@/lib/data";
import { parseSettings, POSITION_LABEL } from "@/lib/domain/settings";

function csv(rows: (string | number)[][]) {
  const esc = (v: string | number) => {
    const s = String(v);
    return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return "﻿" + rows.map((r) => r.map(esc).join(",")).join("\n");
}

/** Экспорт таблицы и составов в CSV (участникам или гостям по ссылке). */
export async function GET(request: NextRequest, { params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  const ctx = await getContext();
  const league = ctx?.league ?? (await getLeague());
  if (!league) return NextResponse.json({ error: "not found" }, { status: 404 });
  const guest = request.nextUrl.searchParams.get("guest");
  const guestOk = guest && league.guest_token === guest && parseSettings(league.settings).guestAccess;
  if (!ctx && !guestOk) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const teams = await getTeams(league.id);
  const name = (id: string) => teams.find((t) => t.id === id)?.name ?? "";
  let body: string;
  if (kind === "standings.csv") {
    const st = await getStandings(league.id, teams.map((t) => t.id));
    body = csv([["Место", "Команда", "И", "В", "Н", "П", "Очки", "Фэнтези-очки"], ...st.map((r, i) => [i + 1, name(r.teamId), r.played, r.won, r.drawn, r.lost, r.points, r.fantasyPoints])]);
  } else if (kind === "rosters.csv") {
    const rosters = await getLeagueRosters(league.id);
    const rows: (string | number)[][] = [["Команда", "Игрок", "Позиция", "Клуб", "Чемпионат"]];
    for (const t of teams) for (const p of rosters.get(t.id) ?? []) rows.push([t.name, p.name, POSITION_LABEL[p.position], p.club?.name ?? "", p.club?.competition ?? ""]);
    body = csv(rows);
  } else return NextResponse.json({ error: "unknown export" }, { status: 404 });

  return new NextResponse(body, {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${kind}"` },
  });
}
