/**
 * Сквозной сценарий сезона на настоящей базе (Postgres + PostgREST) с демо-провайдером:
 * лига → пул игроков → жребий → драфт с автовыбором → календарь → дедлайн →
 * загрузка статистики → публикация тура → заявки → обмен с голосованием → пересчёт.
 */
import { execSync } from "node:child_process";
import { beforeAll, describe, expect, it } from "vitest";
import { admin } from "@/lib/supabase/admin";
import { DEFAULT_SETTINGS } from "@/lib/domain/settings";
import { validateLineup } from "@/lib/domain/lineup";
import { rosterViolation } from "@/lib/domain/draft";
import { getLeague, getTeams } from "@/lib/context";
import { getGameweeks, getLeagueRosters, getMatchups, getStandings, getDraft } from "@/lib/data";
import { autopickIfExpired, drawOrder, makePick, startDraft } from "@/lib/services/draft";
import { syncFixtures, syncPlayerPool, syncStats, recomputeTouched } from "@/lib/services/sync";
import { tick } from "@/lib/services/jobs";
import { effectiveLineup, lockLineups, publishGameweek, recomputeGameweek, saveLineup } from "@/lib/services/season";
import { finalizeTrades, freeAgentSwap, processWaivers, proposeTrade, respondTrade, submitClaim, transactionState, voteTrade } from "@/lib/services/transactions";
import type { League } from "@/lib/types";

const DB = process.env.INTEGRATION_DB_URL!;
const sql = (q: string) => execSync(`psql "${DB}" -qAtc "${q.replace(/"/g, '\\"')}"`).toString().trim();
const day = 86400_000;
const iso = (ms: number) => new Date(ms).toISOString();

let league: League;
const users = ["a", "b", "c", "d", "e", "f"].map((x) => `00000000-0000-0000-0000-0000000000${x}${x}`);

async function fresh(): Promise<League> {
  return (await getLeague())!;
}

beforeAll(async () => {
  for (const [i, u] of users.entries()) sql(`insert into auth.users (id, email, raw_user_meta_data) values ('${u}', 'u${i}@x', '{"name":"U${i}"}')`);
  const { data, error } = await admin()
    .from("leagues")
    .insert({ name: "Тест", max_teams: 6, settings: { ...DEFAULT_SETTINGS, draft: { ...DEFAULT_SETTINGS.draft, mode: "live" } }, guest_token: "g" })
    .select("*")
    .single();
  if (error) throw error;
  league = data as League;
  await admin()
    .from("teams")
    .insert(users.map((u, i) => ({ league_id: league.id, user_id: u, name: `Команда ${i + 1}`, role: i === 0 ? "commissioner" : "manager" })));
  await admin().from("drafts").insert({ league_id: league.id });
});

describe("сезон от драфта до плей-офф", () => {
  it("загружает пул игроков и расписание из провайдера", async () => {
    const pool = await syncPlayerPool(2026, 100);
    expect(pool.squads).toBe(30);
    expect(Number(sql("select count(*) from players"))).toBe(30 * 24);
    const fx = await syncFixtures(2026, true, { from: iso(Date.now() - 20 * day).slice(0, 10), to: iso(Date.now() + 20 * day).slice(0, 10) });
    expect(fx.fixtures).toBeGreaterThan(30);
    // рейтинг для автовыбора: случайный, но детерминированный
    sql("update players set rank = (abs(hashtext(name || external_id::text)) % 5000) + 1");
  });

  it("проводит драфт змейкой с автовыбором и проверкой правил", async () => {
    await drawOrder(league, users[0]);
    await startDraft(await fresh(), users[0]);
    league = await fresh();
    expect(league.status).toBe("draft");
    expect(league.settings_locked).toBe(true);

    // первый пик — вручную, второй — попытка вне очереди
    const d = (await getDraft(league.id))!;
    const firstTeam = d.draft_order[0];
    const gk = sql("select id from players where position = 'GK' order by rank limit 1");
    await makePick(league, firstTeam, gk, { auto: false, userId: null });
    await expect(makePick(league, firstTeam, sql("select id from players where position = 'GK' order by rank offset 1 limit 1"), { auto: false, userId: null })).rejects.toThrow(/NOT_YOUR_TURN/);

    // остальные пики — автовыбором по истечении таймера
    for (let i = 0; i < 200; i++) {
      const draft = (await getDraft(league.id))!;
      if (draft.status === "completed") break;
      await admin().from("drafts").update({ pick_deadline: iso(Date.now() - 1000) }).eq("id", draft.id);
      await autopickIfExpired(league);
    }
    const draft = (await getDraft(league.id))!;
    expect(draft.status).toBe("completed");
    expect(Number(sql(`select count(*) from draft_picks where draft_id = '${draft.id}'`))).toBe(108);

    // у каждой команды ровно 2/6/6/4 и не больше 3 из клуба
    const rosters = await getLeagueRosters(league.id);
    for (const [, r] of rosters) {
      expect(rosterViolation(r.map((p) => ({ id: p.id, position: p.position, clubId: p.club_id })), DEFAULT_SETTINGS)).toBeNull();
    }
    league = await fresh();
    expect(league.status).toBe("season");
    const gws = await getGameweeks(league.id);
    expect(gws).toHaveLength(17); // 15 туров регулярки + 2 плей-офф
    const matchups = await getMatchups(league.id);
    expect(matchups.filter((m) => m.stage === "regular")).toHaveLength(45);
  });

  it("сохраняет состав, блокирует его на дедлайне и считает очки тура", async () => {
    const teams = await getTeams(league.id);
    const gws = await getGameweeks(league.id);
    const gw1 = gws[0];
    const rosters = await getLeagueRosters(league.id);
    const myTeam = teams[0].id;
    const roster = rosters.get(myTeam)!.map((p) => ({ id: p.id, position: p.position, rank: p.rank }));
    const { lineup } = await effectiveLineup(myTeam, gw1, roster, DEFAULT_SETTINGS);
    expect(lineup).not.toBeNull();
    expect(validateLineup(lineup!, new Map(roster.map((r) => [r.id, r.position])), DEFAULT_SETTINGS)).toBeNull();
    await saveLineup(myTeam, gw1, { ...lineup!, captainId: lineup!.viceId, viceId: lineup!.captainId }, roster, DEFAULT_SETTINGS);
    await expect(saveLineup(myTeam, gw1, { ...lineup!, formation: "2-5-3" }, roster, DEFAULT_SETTINGS)).rejects.toThrow(/не разрешена/);

    // переносим тур 1 в прошлое: окно [прошлая суббота 00:00 UTC, через час) — демо-матчи идут по субботам
    const now = new Date();
    const back = ((now.getUTCDay() + 1) % 7) || 7;
    const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - back);
    const end = Date.now() + 3600_000;
    await admin().from("gameweeks").update({ deadline: iso(start), ends_at: iso(end) }).eq("id", gw1.id);
    await admin().from("gameweeks").update({ deadline: iso(end) }).eq("id", gws[1].id);
    // разбор заявок — сегодня в 23:59 по времени лиги, т.е. ещё впереди
    const todayWd = new Date(Date.now() + 5 * 3600_000).getUTCDay();
    await admin().from("leagues").update({ settings: { ...DEFAULT_SETTINGS, waivers: { type: "reverse_standings", weekday: todayWd, time: "23:59" } } }).eq("id", league.id);
    league = await fresh();

    let res = await tick(); // дедлайн → блокировка составов
    expect(res.done).toContain("lock:1");
    expect(Number(sql(`select count(*) from lineups where gameweek_id = '${gw1.id}' and locked`))).toBe(6);
    await expect(saveLineup(myTeam, (await getGameweeks(league.id))[0], lineup!, roster, DEFAULT_SETTINGS)).rejects.toThrow(/DEADLINE_PASSED/);

    const stats = await syncStats();
    expect(stats.players).toBeGreaterThan(100);
    await recomputeTouched(league, stats.touched ?? []);
    const afterFirst = sql(`select sum(points) from player_gameweek_scores where gameweek_id = '${gw1.id}'`);

    // идемпотентность: повторный пересчёт даёт тот же результат
    await recomputeGameweek(league, (await getGameweeks(league.id))[0], false);
    expect(sql(`select sum(points) from player_gameweek_scores where gameweek_id = '${gw1.id}'`)).toBe(afterFirst);

    res = await tick(); // все матчи окна завершены → публикация
    expect(res.done).toContain("publish:1");
    const m1 = (await getMatchups(league.id)).filter((m) => m.gameweek_id === gw1.id);
    expect(m1.every((m) => m.result !== null)).toBe(true);
    expect(m1.some((m) => m.score_a > 0 || m.score_b > 0)).toBe(true);
    const st = await getStandings(league.id, teams.map((t) => t.id));
    expect(st.reduce((s, r) => s + r.played, 0)).toBe(6);
    expect(st.reduce((s, r) => s + r.points, 0)).toBeGreaterThanOrEqual(6);
  });

  it("принимает заявки до среды и разбирает их по обратному порядку таблицы", async () => {
    const teams = await getTeams(league.id);
    const state = await transactionState(league);
    expect(state.mode).toBe("claims");
    const rosters = await getLeagueRosters(league.id);
    const owned = new Set([...rosters.values()].flat().map((p) => p.id));
    const freeMid = sql(`select id from players where position = 'MID' and id not in (${[...owned].map((x) => `'${x}'`).join(",")}) order by rank limit 1`);
    const [t1, t2] = [teams[0].id, teams[1].id];
    const dropMid1 = rosters.get(t1)!.find((p) => p.position === "MID")!.id;
    const dropMid2 = rosters.get(t2)!.find((p) => p.position === "MID")!.id;
    const dropDef = rosters.get(t1)!.find((p) => p.position === "DEF")!.id;
    await expect(submitClaim(league, t1, users[0], freeMid, dropDef)).rejects.toThrow(/ПЗ|ЗАЩ/);
    await submitClaim(league, t1, users[0], freeMid, dropMid1);
    await submitClaim(league, t2, users[1], freeMid, dropMid2);
    await expect(freeAgentSwap(league, t1, users[0], freeMid, dropMid1)).rejects.toThrow(/период заявок/);

    // наступило время разбора
    await processWaivers(league, state.current!);
    const st = await getStandings(league.id, teams.map((t) => t.id));
    const worse = st.findIndex((r) => r.teamId === t1) > st.findIndex((r) => r.teamId === t2) ? t1 : t2;
    expect(sql(`select team_id from roster_slots where player_id = '${freeMid}' and released_at is null`)).toBe(worse);
    expect(sql("select string_agg(status, ',' order by status) from waiver_claims")).toBe("failed,won");
    expect((await transactionState(league)).mode).toBe("free");
  });

  it("исполняет обмен после голосования и отклоняет при большинстве против", async () => {
    const teams = await getTeams(league.id);
    const rosters = await getLeagueRosters(league.id);
    const [a, b] = [teams[2].id, teams[3].id];
    const give = [rosters.get(a)!.find((p) => p.position === "FWD")!.id];
    // ищем нападающего из клуба, которого у команды A меньше 3
    const clubCount = (team: string, club: string) => rosters.get(team)!.filter((p) => p.club_id === club).length;
    const get = [rosters.get(b)!.find((p) => p.position === "FWD" && clubCount(a, p.club_id) < 3 && clubCount(b, rosters.get(a)!.find((x) => x.id === give[0])!.club_id) < 3)!.id];
    await proposeTrade(league, a, users[2], b, give, get, "давай");
    const tradeId = sql("select id from trades order by created_at desc limit 1");
    await respondTrade(league, b, users[3], tradeId, true);
    await expect(voteTrade(league, a, users[2], tradeId, true)).rejects.toThrow(/не голосуют/);
    await voteTrade(league, teams[0].id, users[0], tradeId, false);
    await voteTrade(league, teams[1].id, users[1], tradeId, true);
    await admin().from("trades").update({ vote_ends_at: iso(Date.now() - 1000) }).eq("id", tradeId);
    await finalizeTrades(league);
    expect(sql(`select status from trades where id = '${tradeId}'`)).toBe("executed");
    expect(sql(`select team_id from roster_slots where player_id = '${give[0]}' and released_at is null`)).toBe(b);

    // второй обмен: 3 из 4 незаинтересованных против → отменён
    const r2 = await getLeagueRosters(league.id);
    const g2 = [r2.get(a)!.find((p) => p.position === "GK")!.id];
    const h2 = [r2.get(b)!.find((p) => p.position === "GK" && clubCount(a, p.club_id) < 3)!.id];
    await proposeTrade(league, a, users[2], b, g2, h2, "");
    const t2 = sql("select id from trades where status = 'proposed' limit 1");
    await respondTrade(league, b, users[3], t2, true);
    for (const i of [0, 1, 4]) await voteTrade(league, teams[i].id, users[i], t2, false);
    await admin().from("trades").update({ vote_ends_at: iso(Date.now() - 1000) }).eq("id", t2);
    await finalizeTrades(league);
    expect(sql(`select status from trades where id = '${t2}'`)).toBe("vetoed");
  });

  it("правка комиссара перекрывает данные API и не затирается синхронизацией", async () => {
    const gw1 = (await getGameweeks(league.id))[0];
    const row = sql(`select player_id || '|' || fixture_id from player_match_stats where minutes > 0 limit 1`).split("|");
    const before = Number(sql(`select points from player_gameweek_scores where player_id = '${row[0]}' and gameweek_id = '${gw1.id}'`));
    sql(`update player_match_stats set override = '{"goals": 3}' where player_id = '${row[0]}' and fixture_id = '${row[1]}'`);
    await recomputeGameweek(league, gw1, true);
    const after = Number(sql(`select points from player_gameweek_scores where player_id = '${row[0]}' and gameweek_id = '${gw1.id}'`));
    expect(after).toBeGreaterThan(before);
    // повторная загрузка статистики (суточное обновление) не трогает override
    sql(`update fixtures set stats_refreshed_at = null, kickoff = kickoff where id = '${row[1]}'`);
    await syncStats();
    expect(sql(`select override->>'goals' from player_match_stats where player_id = '${row[0]}' and fixture_id = '${row[1]}'`)).toBe("3");
  });

  it("строит плей-офф после регулярки и завершает сезон", async () => {
    // проматываем остальные туры регулярки: блокировка составов и публикация
    for (let i = 0; i < 20; i++) {
      const gws = await getGameweeks(league.id);
      const next = gws.find((g) => !g.published_at);
      if (!next) break;
      await admin().from("gameweeks").update({ deadline: iso(Date.now() - 3600_000), ends_at: iso(Date.now() - 1000) }).eq("id", next.id);
      const gw = (await getGameweeks(league.id)).find((g) => g.id === next.id)!;
      await lockLineups(await fresh(), gw);
      await publishGameweek(await fresh(), (await getGameweeks(league.id)).find((g) => g.id === next.id)!);
      const lg = await fresh();
      if (gw.number === 15) {
        expect(lg.status).toBe("playoffs");
        const po = (await getMatchups(league.id)).filter((m) => m.stage !== "regular");
        expect(po.map((m) => m.stage).sort()).toEqual(["consolation", "semifinal", "semifinal"]);
        const st = await getStandings(league.id, (await getTeams(league.id)).map((t) => t.id));
        const sf1 = po.find((m) => m.seed_a === 1)!;
        expect([sf1.team_a, sf1.team_b]).toEqual([st[0].teamId, st[3].teamId]);
      }
      if (gw.number === 16) {
        const gw17 = (await getGameweeks(league.id))[16].id;
        const r2 = (await getMatchups(league.id)).filter((m) => m.gameweek_id === gw17);
        expect(r2.map((m) => m.stage).sort()).toEqual(["consolation", "final", "third_place"]);
      }
    }
    expect((await fresh()).status).toBe("finished");
    expect(sql("select text from feed where kind = 'season' limit 1")).toMatch(/Чемпион/);
  });
});
