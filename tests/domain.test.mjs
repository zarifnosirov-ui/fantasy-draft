import { describe, expect, it } from "./expect.mjs";
import { DEFAULT_SETTINGS, DEFAULT_SCORING, parseSettings } from "../domain/settings.js";
import { addBlockReason, chooseAutopick, snakeBoard, snakeTeamIndex } from "../domain/draft.js";
import { EMPTY_STAT, scoreMatch } from "../domain/scoring.js";
import { applyAutoSubs, defaultLineup, repairLineup, teamTotal, validateLineup } from "../domain/lineup.js";
import { computeStandings, median, playoffRound1, playoffRound2, roundRobin } from "../domain/schedule.js";
import { processWaivers, tradeVetoed, validateTrade } from "../domain/transactions.js";
import { inNightPause, nextWeekly, pickDeadline, zonedParts, zonedToUtc } from "../domain/time.js";
const S = DEFAULT_SETTINGS;
function squad(prefix, clubOffset = 0) {
  const out = [];
  const spec = [["GK", 2], ["DEF", 6], ["MID", 6], ["FWD", 4]];
  let k = 0;
  for (const [pos, n] of spec)
    for (let i = 0; i < n; i++) out.push({ id: `${prefix}${pos}${i}`, position: pos, clubId: `c${(k++ + clubOffset) % 9}`, rank: k });
  return out;
}
describe("\u0434\u0440\u0430\u0444\u0442", () => {
  it("\u0437\u043C\u0435\u0439\u043A\u0430 \u0440\u0430\u0437\u0432\u043E\u0440\u0430\u0447\u0438\u0432\u0430\u0435\u0442\u0441\u044F \u043A\u0430\u0436\u0434\u044B\u0439 \u0440\u0430\u0443\u043D\u0434", () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8].map((p) => snakeTeamIndex(p, 4))).toEqual([0, 1, 2, 3, 3, 2, 1, 0]);
    const board = snakeBoard(["a", "b", "c"], 18);
    expect(board).toHaveLength(54);
    expect(board[3]).toMatchObject({ pickNo: 4, round: 2, teamId: "c" });
  });
  it("\u043B\u0438\u043C\u0438\u0442\u044B \u043F\u043E\u0437\u0438\u0446\u0438\u0438 \u0438 \u043A\u043B\u0443\u0431\u0430", () => {
    const roster = [
      { id: "1", position: "GK", clubId: "x" },
      { id: "2", position: "GK", clubId: "y" },
      { id: "3", position: "DEF", clubId: "x" },
      { id: "4", position: "MID", clubId: "x" }
    ];
    expect(addBlockReason(roster, { id: "5", position: "GK", clubId: "z" }, S)).toMatch(/ВРТ заполнена/);
    expect(addBlockReason(roster, { id: "6", position: "FWD", clubId: "x" }, S)).toMatch(/Лимит 3/);
    expect(addBlockReason(roster, { id: "7", position: "FWD", clubId: "z" }, S)).toBeNull();
  });
  it("\u0430\u0432\u0442\u043E\u0432\u044B\u0431\u043E\u0440: \u0441\u043D\u0430\u0447\u0430\u043B\u0430 \u0441\u043F\u0438\u0441\u043E\u043A \u043F\u043E\u0436\u0435\u043B\u0430\u043D\u0438\u0439, \u043F\u043E\u0442\u043E\u043C \u043D\u0435\u0445\u0432\u0430\u0442\u043A\u0430 \u043F\u043E\u0437\u0438\u0446\u0438\u0439", () => {
    const avail = [
      { id: "f1", position: "FWD", clubId: "a", rank: 1 },
      { id: "g1", position: "GK", clubId: "b", rank: 50 },
      { id: "d1", position: "DEF", clubId: "c", rank: 10 }
    ];
    expect(chooseAutopick(["zz", "d1"], avail, [], S)?.id).toBe("d1");
    const roster = [{ id: "x", position: "FWD", clubId: "q" }];
    expect(chooseAutopick([], avail, roster, S)?.id).toBe("d1");
    expect(chooseAutopick([], avail.filter((p) => p.id !== "d1"), roster, S)?.id).toBe("g1");
  });
});
describe("\u043E\u0447\u043A\u0438", () => {
  it("\u0433\u043E\u043B \u043F\u043E\u043B\u0443\u0437\u0430\u0449\u0438\u0442\u043D\u0438\u043A\u0430, \u0416\u041A \u0438 \u043E\u0446\u0435\u043D\u043A\u0430", () => {
    const r = scoreMatch({ ...EMPTY_STAT, minutes: 90, goals: 1, yellow: 1, conceded: 1, rating: 7.6 }, "MID", DEFAULT_SCORING);
    expect(r.points).toBe(8);
    expect(r.breakdown.map((b) => b.key)).toEqual(["app60", "goal", "yc", "rating"]);
  });
  it("\u0432\u0440\u0430\u0442\u0430\u0440\u044C: \u0441\u0443\u0445\u043E\u0439 \u043C\u0430\u0442\u0447 \u0438 \u0441\u0435\u0439\u0432\u044B; \u043D\u0435 \u0432\u044B\u0448\u0435\u043B \u2014 0", () => {
    expect(scoreMatch({ ...EMPTY_STAT, minutes: 90, saves: 7 }, "GK", DEFAULT_SCORING).points).toBe(2 + 4 + 2);
    expect(scoreMatch({ ...EMPTY_STAT, minutes: 0, goals: 2 }, "FWD", DEFAULT_SCORING).points).toBe(0);
    expect(scoreMatch({ ...EMPTY_STAT, minutes: 90, conceded: 5 }, "DEF", DEFAULT_SCORING).points).toBe(2 - 2);
  });
});
describe("\u0441\u043E\u0441\u0442\u0430\u0432 \u043D\u0430 \u0442\u0443\u0440 \u0438 \u0430\u0432\u0442\u043E\u0437\u0430\u043C\u0435\u043D\u044B", () => {
  const roster = squad("t");
  const posMap = new Map(roster.map((p) => [p.id, p.position]));
  const lineup = defaultLineup(roster, S);
  it("\u0441\u043E\u0441\u0442\u0430\u0432 \u043F\u043E \u0443\u043C\u043E\u043B\u0447\u0430\u043D\u0438\u044E \u0432\u0430\u043B\u0438\u0434\u0435\u043D", () => {
    expect(lineup.formation).toBe("4-4-2");
    expect(validateLineup(lineup, posMap, S)).toBeNull();
  });
  it("\u043D\u0435\u0434\u043E\u043F\u0443\u0441\u0442\u0438\u043C\u044B\u0439 \u0441\u043E\u0441\u0442\u0430\u0432 \u043D\u0435 \u043F\u0440\u043E\u0445\u043E\u0434\u0438\u0442", () => {
    expect(validateLineup({ ...lineup, formation: "2-4-4" }, posMap, S)).toMatch(/не разрешена/);
    expect(validateLineup({ ...lineup, captainId: lineup.viceId }, posMap, S)).toMatch(/разными/);
    const twoGk = { ...lineup, starters: [...lineup.starters.slice(0, 10), "tGK1"], bench: lineup.bench.filter((x) => x !== "tGK1").concat(lineup.starters[10]) };
    expect(validateLineup(twoGk, posMap, S)).toMatch(/вратарь/);
  });
  it("\u0430\u0432\u0442\u043E\u0437\u0430\u043C\u0435\u043D\u0430 \u0441\u043E\u0431\u043B\u044E\u0434\u0430\u0435\u0442 \u0441\u0445\u0435\u043C\u0443 \u0438 \u043F\u043E\u0440\u044F\u0434\u043E\u043A \u0441\u043A\u0430\u043C\u0435\u0439\u043A\u0438", () => {
    const minutes = new Map(roster.map((p) => [p.id, 90]));
    minutes.set("tDEF0", 0);
    minutes.set(lineup.bench[1], 0);
    const res = applyAutoSubs(lineup, posMap, minutes, S);
    expect(res.subs).toHaveLength(1);
    expect(res.subs[0].out).toBe("tDEF0");
    expect(res.subs[0].in).toBe(lineup.bench[2]);
  });
  it("\u043A\u0430\u043F\u0438\u0442\u0430\u043D \u043D\u0435 \u0438\u0433\u0440\u0430\u043B \u2014 \u043C\u043D\u043E\u0436\u0438\u0442\u0435\u043B\u044C \u0443 \u0432\u0438\u0446\u0435", () => {
    const pts = /* @__PURE__ */ new Map([["a", 5], ["b", 3]]);
    const min = /* @__PURE__ */ new Map([["a", 0], ["b", 90]]);
    expect(teamTotal(["a", "b"], pts, min, "a", "b", 2)).toEqual({ total: 5 + 3 + 3, captainApplied: "b" });
  });
  it("\u043F\u043E\u0447\u0438\u043D\u043A\u0430 \u0441\u043E\u0441\u0442\u0430\u0432\u0430 \u043F\u043E\u0441\u043B\u0435 \u0437\u0430\u043C\u0435\u043D\u044B \u0438\u0433\u0440\u043E\u043A\u0430", () => {
    const newRoster = roster.filter((p) => p.id !== "tMID0").concat({ id: "new", position: "MID", clubId: "c1", rank: 99 });
    const fixed = repairLineup(lineup, newRoster, S);
    expect(fixed.starters).toContain("new");
    expect(validateLineup(fixed, new Map(newRoster.map((p) => [p.id, p.position])), S)).toBeNull();
  });
});
describe("\u043A\u0430\u043B\u0435\u043D\u0434\u0430\u0440\u044C \u0438 \u0442\u0430\u0431\u043B\u0438\u0446\u0430", () => {
  it("6 \u043A\u043E\u043C\u0430\u043D\u0434, 3 \u043A\u0440\u0443\u0433\u0430 = 15 \u0442\u0443\u0440\u043E\u0432, \u043A\u0430\u0436\u0434\u0430\u044F \u043F\u0430\u0440\u0430 \u0442\u0440\u0438\u0436\u0434\u044B", () => {
    const rounds = roundRobin(["a", "b", "c", "d", "e", "f"], 3);
    expect(rounds).toHaveLength(15);
    const count = /* @__PURE__ */ new Map();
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
  it("5 \u043A\u043E\u043C\u0430\u043D\u0434: \u043E\u0434\u043D\u0430 \u0438\u0433\u0440\u0430\u0435\u0442 \u043F\u0440\u043E\u0442\u0438\u0432 \u043C\u0435\u0434\u0438\u0430\u043D\u044B", () => {
    const rounds = roundRobin(["a", "b", "c", "d", "e"], 3);
    expect(rounds).toHaveLength(15);
    for (const r of rounds) expect(r.filter((p) => p.b === null)).toHaveLength(1);
    expect(median([10, 50, 30, 20, 40])).toBe(30);
  });
  it("\u0442\u0430\u0439-\u0431\u0440\u0435\u0439\u043A\u0438: \u043E\u0447\u043A\u0438 \u2192 \u0441\u0443\u043C\u043C\u0430 \u2192 \u043B\u0438\u0447\u043D\u044B\u0435 \u0432\u0441\u0442\u0440\u0435\u0447\u0438", () => {
    const st = computeStandings(["a", "b", "c"], [
      { a: "a", b: "b", scoreA: 50, scoreB: 40 },
      { a: "c", b: "a", scoreA: 60, scoreB: 30 },
      { a: "b", b: "c", scoreA: 40, scoreB: 30 }
    ]);
    expect(st.map((r) => r.teamId)).toEqual(["c", "a", "b"]);
    expect(st[1]).toMatchObject({ points: 3, won: 1, lost: 1, fantasyPoints: 80 });
  });
  it("\u043F\u043B\u0435\u0439-\u043E\u0444\u0444: \u043F\u043E\u043B\u0443\u0444\u0438\u043D\u0430\u043B\u044B, \u0444\u0438\u043D\u0430\u043B \u0438 \u0443\u0442\u0435\u0448\u0438\u0442\u0435\u043B\u044C\u043D\u044B\u0439 \u043A\u0443\u0431\u043E\u043A", () => {
    const r1 = playoffRound1(["s1", "s2", "s3", "s4", "s5", "s6"], 4);
    expect(r1.map((p) => `${p.stage}:${p.a}-${p.b}`)).toEqual(["semifinal:s1-s4", "semifinal:s2-s3", "consolation:s5-s6"]);
    const r2 = playoffRound2([
      { ...r1[0], scoreA: 40, scoreB: 40 },
      // ничья → проходит s1 (выше посев)
      { ...r1[1], scoreA: 30, scoreB: 45 },
      { ...r1[2], scoreA: 1, scoreB: 2 }
    ]);
    expect(r2.map((p) => `${p.stage}:${p.a}-${p.b}`)).toEqual(["final:s1-s3", "third_place:s4-s2", "consolation:s5-s6"]);
  });
});
describe("\u0437\u0430\u044F\u0432\u043A\u0438 \u0438 \u043E\u0431\u043C\u0435\u043D\u044B", () => {
  it("\u0440\u0430\u0437\u0431\u043E\u0440 \u043F\u043E \u043F\u0440\u0438\u043E\u0440\u0438\u0442\u0435\u0442\u0443 \u043A\u043E\u043C\u0430\u043D\u0434 \u0438 \u0437\u0430\u044F\u0432\u043E\u043A", () => {
    const a = squad("a");
    const b = squad("b", 3);
    const free = [
      { id: "fMID", position: "MID", clubId: "z1", rank: 1 },
      { id: "fMID2", position: "MID", clubId: "z2", rank: 2 }
    ];
    const pool = new Map([...a, ...b, ...free].map((p) => [p.id, p]));
    const owned = new Set([...a, ...b].map((p) => p.id));
    const claims = [
      { id: "1", teamId: "A", addId: "fMID", dropId: "aMID0", priority: 1 },
      { id: "2", teamId: "B", addId: "fMID", dropId: "bMID0", priority: 1 },
      { id: "3", teamId: "B", addId: "fMID2", dropId: "bMID1", priority: 2 },
      { id: "4", teamId: "A", addId: "fMID2", dropId: "aDEF0", priority: 2 }
      // смена позиции — нельзя
    ];
    const res = processWaivers(["B", "A"], claims, /* @__PURE__ */ new Map([["A", a], ["B", b]]), pool, owned, S);
    const st = Object.fromEntries(res.outcomes.map((o) => [o.id, o.status]));
    expect(st).toEqual({ "2": "won", "1": "failed", "4": "failed", "3": "won" });
  });
  it("\u043E\u0431\u043C\u0435\u043D \u0434\u043E\u043B\u0436\u0435\u043D \u0441\u043E\u0445\u0440\u0430\u043D\u044F\u0442\u044C \u0441\u0442\u0440\u0443\u043A\u0442\u0443\u0440\u0443 \u0441\u043E\u0441\u0442\u0430\u0432\u0430", () => {
    const a = squad("a");
    const b = squad("b", 4);
    expect(validateTrade(a, b, ["aMID0"], ["bMID0"], S)).toBeNull();
    expect(validateTrade(a, b, ["aMID0"], ["bFWD0"], S)).toMatch(/Ваша команда/);
    expect(tradeVetoed(3, 4)).toBe(true);
    expect(tradeVetoed(2, 4)).toBe(false);
  });
});
describe("\u0432\u0440\u0435\u043C\u044F", () => {
  const tz = "Asia/Dushanbe";
  it("\u043F\u0435\u0440\u0435\u0432\u043E\u0434 \u043B\u043E\u043A\u0430\u043B\u044C\u043D\u043E\u0433\u043E \u0432\u0440\u0435\u043C\u0435\u043D\u0438 \u0432 UTC", () => {
    expect(zonedToUtc(2026, 12, 11, 21, 0, tz).toISOString()).toBe("2026-12-11T16:00:00.000Z");
    expect(zonedParts(/* @__PURE__ */ new Date("2026-12-11T16:00:00Z"), tz)).toMatchObject({ hour: 21, weekday: 5 });
  });
  it("\u0431\u043B\u0438\u0436\u0430\u0439\u0448\u0438\u0439 \u0434\u0435\u0434\u043B\u0430\u0439\u043D \u0432 \u043F\u044F\u0442\u043D\u0438\u0446\u0443 21:00", () => {
    expect(nextWeekly(/* @__PURE__ */ new Date("2026-12-10T12:00:00Z"), 5, "21:00", tz).toISOString()).toBe("2026-12-11T16:00:00.000Z");
    expect(nextWeekly(/* @__PURE__ */ new Date("2026-12-11T16:00:00Z"), 5, "21:00", tz).toISOString()).toBe("2026-12-18T16:00:00.000Z");
  });
  it("\u0442\u0430\u0439\u043C\u0435\u0440 \u043C\u0435\u0434\u043B\u0435\u043D\u043D\u043E\u0433\u043E \u0434\u0440\u0430\u0444\u0442\u0430 \u0441\u0442\u043E\u0438\u0442 \u043D\u043E\u0447\u044C\u044E", () => {
    const pause = { enabled: true, start: "00:00", end: "09:00" };
    const from = zonedToUtc(2026, 12, 10, 23, 0, tz);
    expect(pickDeadline(from, 3 * 3600, pause, tz).toISOString()).toBe(zonedToUtc(2026, 12, 11, 11, 0, tz).toISOString());
    expect(inNightPause(zonedToUtc(2026, 12, 11, 3, 0, tz), "00:00", "09:00", tz)).toBe(true);
    expect(pickDeadline(from, 120, null, tz).getTime() - from.getTime()).toBe(12e4);
  });
  it("\u043D\u0430\u0441\u0442\u0440\u043E\u0439\u043A\u0438 \u0441 \u0443\u043C\u043E\u043B\u0447\u0430\u043D\u0438\u044F\u043C\u0438", () => {
    expect(parseSettings({ clubLimit: 2 }).clubLimit).toBe(2);
    expect(parseSettings(null).squad).toEqual({ GK: 2, DEF: 6, MID: 6, FWD: 4 });
  });
});
