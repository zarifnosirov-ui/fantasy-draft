import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, DEFAULT_SCORING, parseSettings, type Position } from "./settings";
import { addBlockReason, chooseAutopick, snakeBoard, snakeTeamIndex, type RankedPlayer } from "./draft";
import { EMPTY_STAT, scoreMatch } from "./scoring";
import { applyAutoSubs, defaultLineup, repairLineup, teamTotal, validateLineup } from "./lineup";
import { computeStandings, median, playoffRound1, playoffRound2, roundRobin } from "./schedule";
import { processWaivers, tradeVetoed, validateTrade } from "./transactions";
import { inNightPause, nextWeekly, pickDeadline, zonedParts, zonedToUtc } from "./time";

const S = DEFAULT_SETTINGS;

function squad(prefix: string, clubOffset = 0): RankedPlayer[] {
  const out: RankedPlayer[] = [];
  const spec: [Position, number][] = [["GK", 2], ["DEF", 6], ["MID", 6], ["FWD", 4]];
  let k = 0;
  for (const [pos, n] of spec)
    for (let i = 0; i < n; i++) out.push({ id: `${prefix}${pos}${i}`, position: pos, clubId: `c${(k++ + clubOffset) % 9}`, rank: k });
  return out;
}

describe("драфт", () => {
  it("змейка разворачивается каждый раунд", () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8].map((p) => snakeTeamIndex(p, 4))).toEqual([0, 1, 2, 3, 3, 2, 1, 0]);
    const board = snakeBoard(["a", "b", "c"], 18);
    expect(board).toHaveLength(54);
    expect(board[3]).toMatchObject({ pickNo: 4, round: 2, teamId: "c" });
  });

  it("лимиты позиции и клуба", () => {
    const roster = [
      { id: "1", position: "GK" as const, clubId: "x" },
      { id: "2", position: "GK" as const, clubId: "y" },
      { id: "3", position: "DEF" as const, clubId: "x" },
      { id: "4", position: "MID" as const, clubId: "x" },
    ];
    expect(addBlockReason(roster, { id: "5", position: "GK", clubId: "z" }, S)).toMatch(/ВРТ заполнена/);
    expect(addBlockReason(roster, { id: "6", position: "FWD", clubId: "x" }, S)).toMatch(/Лимит 3/);
    expect(addBlockReason(roster, { id: "7", position: "FWD", clubId: "z" }, S)).toBeNull();
  });

  it("автовыбор: сначала список пожеланий, потом нехватка позиций", () => {
    const avail: RankedPlayer[] = [
      { id: "f1", position: "FWD", clubId: "a", rank: 1 },
      { id: "g1", position: "GK", clubId: "b", rank: 50 },
      { id: "d1", position: "DEF", clubId: "c", rank: 10 },
    ];
    expect(chooseAutopick(["zz", "d1"], avail, [], S)?.id).toBe("d1");
    // нападающих уже 1 из 4, у остальных позиций нехватка 100% — при равенстве берём, где недостаёт больше (ЗАЩ)
    const roster = [{ id: "x", position: "FWD" as const, clubId: "q" }];
    expect(chooseAutopick([], avail, roster, S)?.id).toBe("d1");
    expect(chooseAutopick([], avail.filter((p) => p.id !== "d1"), roster, S)?.id).toBe("g1");
  });
});

describe("очки", () => {
  it("гол полузащитника, ЖК и оценка", () => {
    const r = scoreMatch({ ...EMPTY_STAT, minutes: 90, goals: 1, yellow: 1, conceded: 1, rating: 7.6 }, "MID", DEFAULT_SCORING);
    // 2 (60+) + 5 (гол) − 1 (ЖК) + 2 (оценка) = 8
    expect(r.points).toBe(8);
    expect(r.breakdown.map((b) => b.key)).toEqual(["app60", "goal", "yc", "rating"]);
  });

  it("вратарь: сухой матч и сейвы; не вышел — 0", () => {
    expect(scoreMatch({ ...EMPTY_STAT, minutes: 90, saves: 7 }, "GK", DEFAULT_SCORING).points).toBe(2 + 4 + 2);
    expect(scoreMatch({ ...EMPTY_STAT, minutes: 0, goals: 2 }, "FWD", DEFAULT_SCORING).points).toBe(0);
    expect(scoreMatch({ ...EMPTY_STAT, minutes: 90, conceded: 5 }, "DEF", DEFAULT_SCORING).points).toBe(2 - 2);
  });
});

describe("состав на тур и автозамены", () => {
  const roster = squad("t");
  const posMap = new Map(roster.map((p) => [p.id, p.position]));
  const lineup = defaultLineup(roster, S)!;

  it("состав по умолчанию валиден", () => {
    expect(lineup.formation).toBe("4-4-2");
    expect(validateLineup(lineup, posMap, S)).toBeNull();
  });

  it("недопустимый состав не проходит", () => {
    expect(validateLineup({ ...lineup, formation: "2-4-4" }, posMap, S)).toMatch(/не разрешена/);
    expect(validateLineup({ ...lineup, captainId: lineup.viceId }, posMap, S)).toMatch(/разными/);
    const twoGk = { ...lineup, starters: [...lineup.starters.slice(0, 10), "tGK1"], bench: lineup.bench.filter((x) => x !== "tGK1").concat(lineup.starters[10]) };
    expect(validateLineup(twoGk, posMap, S)).toMatch(/вратарь/);
  });

  it("автозамена соблюдает схему и порядок скамейки", () => {
    const minutes = new Map(roster.map((p) => [p.id, 90]));
    minutes.set("tDEF0", 0); // защитник не играл
    minutes.set(lineup.bench[1], 0); // первый полевой на скамейке тоже не играл
    const res = applyAutoSubs(lineup, posMap, minutes, S);
    expect(res.subs).toHaveLength(1);
    expect(res.subs[0].out).toBe("tDEF0");
    expect(res.subs[0].in).toBe(lineup.bench[2]);
  });

  it("капитан не играл — множитель у вице", () => {
    const pts = new Map([["a", 5], ["b", 3]]);
    const min = new Map([["a", 0], ["b", 90]]);
    expect(teamTotal(["a", "b"], pts, min, "a", "b", 2)).toEqual({ total: 5 + 3 + 3, captainApplied: "b" });
  });

  it("починка состава после замены игрока", () => {
    const newRoster = roster.filter((p) => p.id !== "tMID0").concat({ id: "new", position: "MID", clubId: "c1", rank: 99 });
    const fixed = repairLineup(lineup, newRoster, S)!;
    expect(fixed.starters).toContain("new");
    expect(validateLineup(fixed, new Map(newRoster.map((p) => [p.id, p.position])), S)).toBeNull();
  });
});

describe("календарь и таблица", () => {
  it("6 команд, 3 круга = 15 туров, каждая пара трижды", () => {
    const rounds = roundRobin(["a", "b", "c", "d", "e", "f"], 3);
    expect(rounds).toHaveLength(15);
    const count = new Map<string, number>();
    for (const r of rounds) {
      expect(r).toHaveLength(3);
      const seen = new Set(r.flatMap((p) => [p.a, p.b]));
      expect(seen.size).toBe(6);
      for (const p of r) {
        const k = [p.a, p.b].sort().join();
        count.set(k, (count.get(k) ?? 0) + 1);
      }
    }
    expect(count.size).toBe(15);
    expect([...count.values()].every((v) => v === 3)).toBe(true);
  });

  it("5 команд: одна играет против медианы", () => {
    const rounds = roundRobin(["a", "b", "c", "d", "e"], 3);
    expect(rounds).toHaveLength(15);
    for (const r of rounds) expect(r.filter((p) => p.b === null)).toHaveLength(1);
    expect(median([10, 50, 30, 20, 40])).toBe(30);
  });

  it("тай-брейки: очки → сумма → личные встречи", () => {
    const st = computeStandings(["a", "b", "c"], [
      { a: "a", b: "b", scoreA: 50, scoreB: 40 },
      { a: "c", b: "a", scoreA: 60, scoreB: 30 },
      { a: "b", b: "c", scoreA: 40, scoreB: 30 },
    ]);
    // у всех по 3 очка; c впереди по сумме (90), a и b равны (80) — a выше по личной встрече
    expect(st.map((r) => r.teamId)).toEqual(["c", "a", "b"]);
    expect(st[1]).toMatchObject({ points: 3, won: 1, lost: 1, fantasyPoints: 80 });
  });

  it("плей-офф: полуфиналы, финал и утешительный кубок", () => {
    const r1 = playoffRound1(["s1", "s2", "s3", "s4", "s5", "s6"], 4);
    expect(r1.map((p) => `${p.stage}:${p.a}-${p.b}`)).toEqual(["semifinal:s1-s4", "semifinal:s2-s3", "consolation:s5-s6"]);
    const r2 = playoffRound2([
      { ...r1[0], scoreA: 40, scoreB: 40 }, // ничья → проходит s1 (выше посев)
      { ...r1[1], scoreA: 30, scoreB: 45 },
      { ...r1[2], scoreA: 1, scoreB: 2 },
    ]);
    expect(r2.map((p) => `${p.stage}:${p.a}-${p.b}`)).toEqual(["final:s1-s3", "third_place:s4-s2", "consolation:s5-s6"]);
  });
});

describe("заявки и обмены", () => {
  it("разбор по приоритету команд и заявок", () => {
    const a = squad("a");
    const b = squad("b", 3);
    const free: RankedPlayer[] = [
      { id: "fMID", position: "MID", clubId: "z1", rank: 1 },
      { id: "fMID2", position: "MID", clubId: "z2", rank: 2 },
    ];
    const pool = new Map([...a, ...b, ...free].map((p) => [p.id, p]));
    const owned = new Set([...a, ...b].map((p) => p.id));
    const claims = [
      { id: "1", teamId: "A", addId: "fMID", dropId: "aMID0", priority: 1 },
      { id: "2", teamId: "B", addId: "fMID", dropId: "bMID0", priority: 1 },
      { id: "3", teamId: "B", addId: "fMID2", dropId: "bMID1", priority: 2 },
      { id: "4", teamId: "A", addId: "fMID2", dropId: "aDEF0", priority: 2 }, // смена позиции — нельзя
    ];
    const res = processWaivers(["B", "A"], claims, new Map([["A", a], ["B", b]]), pool, owned, S);
    const st = Object.fromEntries(res.outcomes.map((o) => [o.id, o.status]));
    expect(st).toEqual({ "2": "won", "1": "failed", "4": "failed", "3": "won" });
  });

  it("обмен должен сохранять структуру состава", () => {
    const a = squad("a");
    const b = squad("b", 4);
    expect(validateTrade(a, b, ["aMID0"], ["bMID0"], S)).toBeNull();
    expect(validateTrade(a, b, ["aMID0"], ["bFWD0"], S)).toMatch(/Ваша команда/);
    expect(tradeVetoed(3, 4)).toBe(true);
    expect(tradeVetoed(2, 4)).toBe(false);
  });
});

describe("время", () => {
  const tz = "Asia/Dushanbe"; // UTC+5
  it("перевод локального времени в UTC", () => {
    expect(zonedToUtc(2026, 12, 11, 21, 0, tz).toISOString()).toBe("2026-12-11T16:00:00.000Z");
    expect(zonedParts(new Date("2026-12-11T16:00:00Z"), tz)).toMatchObject({ hour: 21, weekday: 5 });
  });

  it("ближайший дедлайн в пятницу 21:00", () => {
    expect(nextWeekly(new Date("2026-12-10T12:00:00Z"), 5, "21:00", tz).toISOString()).toBe("2026-12-11T16:00:00.000Z");
    expect(nextWeekly(new Date("2026-12-11T16:00:00Z"), 5, "21:00", tz).toISOString()).toBe("2026-12-18T16:00:00.000Z");
  });

  it("таймер медленного драфта стоит ночью", () => {
    const pause = { enabled: true, start: "00:00", end: "09:00" };
    // 23:00 по Душанбе + 3 часа: 1 час до полуночи, потом пауза до 09:00, ещё 2 часа → 11:00
    const from = zonedToUtc(2026, 12, 10, 23, 0, tz);
    expect(pickDeadline(from, 3 * 3600, pause, tz).toISOString()).toBe(zonedToUtc(2026, 12, 11, 11, 0, tz).toISOString());
    expect(inNightPause(zonedToUtc(2026, 12, 11, 3, 0, tz), "00:00", "09:00", tz)).toBe(true);
    expect(pickDeadline(from, 120, null, tz).getTime() - from.getTime()).toBe(120000);
  });

  it("настройки с умолчаниями", () => {
    expect(parseSettings({ clubLimit: 2 }).clubLimit).toBe(2);
    expect(parseSettings(null).squad).toEqual({ GK: 2, DEF: 6, MID: 6, FWD: 4 });
  });
});
