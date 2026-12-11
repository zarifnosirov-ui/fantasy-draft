// Демо-провайдер для проверки без ключа API: детерминированно генерирует клубы,
// игроков, расписание (по субботам) и статистику завершённых матчей.
import { COMPETITIONS } from "../../domain/settings.js";
function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) % 1e5 / 1e5;
  };
}
const CLUBS_PER_LEAGUE = 6;
const FIRST = ["\u0410\u043B\u0435\u043A\u0441", "\u0411\u0440\u0443\u043D\u043E", "\u041A\u0430\u0440\u043B\u043E\u0441", "\u0414\u0430\u043D\u0438", "\u042D\u0440\u0438\u043A", "\u0424\u0430\u0431\u0438\u043E", "\u0413\u0451\u043A\u0445\u0430\u043D", "\u0425\u0443\u0433\u043E", "\u0418\u0432\u0430\u043D", "\u0416\u043E\u0430\u043E", "\u041A\u0430\u0439", "\u041B\u0443\u043A\u0430", "\u041C\u0430\u0440\u043A\u043E", "\u041D\u0438\u043A\u043E", "\u041E\u0441\u043A\u0430\u0440", "\u041F\u0430\u0431\u043B\u043E", "\u0420\u0430\u0444\u0430", "\u0421\u0435\u0440\u0445\u0438\u043E", "\u0422\u0435\u043E", "\u0423\u0433\u043E"];
const LAST = ["\u0421\u0438\u043B\u044C\u0432\u0430", "\u041C\u044E\u043B\u043B\u0435\u0440", "\u0420\u043E\u0441\u0441\u0438", "\u0413\u0430\u0440\u0441\u0438\u044F", "\u041C\u0430\u0440\u0442\u0435\u043D", "\u041A\u0435\u0439\u043D", "\u041F\u0435\u0434\u0440\u0438", "\u0411\u0430\u0441\u0442\u043E\u043D\u0438", "\u041C\u0431\u0430\u043F\u043F\u0435", "\u0412\u0438\u0440\u0446", "\u0420\u043E\u0434\u0440\u0438", "\u0411\u0430\u0440\u0435\u043B\u043B\u0430", "\u041A\u0438\u043C\u043C\u0438\u0445", "\u0421\u0430\u043B\u0430\u0445", "\u041A\u0443\u043D\u044C\u044F", "\u0413\u0432\u0438\u0434\u0438", "\u041B\u043E\u043F\u0435\u0441", "\u0428\u043C\u0438\u0434\u0442", "\u0411\u0435\u0440\u043D\u0430\u0440", "\u041A\u043E\u0441\u0442\u0430"];
const CLUB_NAMES = {
  39: ["\u041D\u043E\u0440\u0442 \u0421\u0438\u0442\u0438", "\u0420\u0438\u0432\u0435\u0440 \u042E\u043D\u0430\u0439\u0442\u0435\u0434", "\u0411\u0440\u0430\u0439\u0442 \u0422\u0430\u0443\u043D", "\u0418\u0441\u0442 \u0420\u043E\u0432\u0435\u0440\u0441", "\u0412\u0435\u0441\u0442 \u0410\u043B\u044C\u0431\u0438\u043E\u043D", "\u0425\u0430\u0440\u0431\u043E\u0440"],
  140: ["\u0420\u0435\u0430\u043B \u0421\u0443\u0440", "\u0410\u0442\u043B\u0435\u0442\u0438\u043A\u043E \u041D\u043E\u0440\u0442\u0435", "\u0412\u0430\u043B\u044C\u0435", "\u0421\u0430\u043D-\u041C\u0438\u0433\u0435\u043B\u044C", "\u0414\u0435\u043F\u043E\u0440\u0442\u0438\u0432\u043E \u041C\u0430\u0440", "\u0421\u044C\u0435\u0440\u0440\u0430"],
  135: ["\u0418\u043D\u0442\u0435\u0440 \u041B\u0430\u0433\u043E", "\u042E\u0432\u0435\u043D\u0442\u0438\u043D\u0430", "\u0424\u044C\u043E\u0440\u0435\u043D\u0442\u0438\u043D\u043E", "\u0421\u0430\u043C\u043F\u043E \u041D\u043E\u0440\u0434", "\u0410\u0442\u0430\u043B\u0430\u043D\u0442\u0430 \u041D\u043E\u0432\u0430", "\u0422\u043E\u0440\u0440\u0435"],
  78: ["\u0411\u0430\u0439\u0435\u0440\u043D \u0417\u044E\u0434", "\u0411\u043E\u0440\u0443\u0441\u0441\u0438\u044F \u041E\u0441\u0442", "\u0424\u043E\u0440\u0442\u0443\u043D\u0430 \u0420\u0430\u0439\u043D", "\u0412\u0435\u0440\u0434\u0435\u0440 \u041D\u043E\u0440\u0434", "\u0410\u0439\u043D\u0442\u0440\u0430\u0445\u0442 \u0412\u0430\u043B\u044C\u0434", "\u0423\u043D\u0438\u043E\u043D"],
  61: ["\u041E\u043B\u0438\u043C\u043F\u0438\u043A \u0421\u044E\u0434", "\u0421\u0442\u0430\u0434 \u041D\u043E\u0440", "\u0420\u0430\u0441\u0438\u043D\u0433 \u041C\u0435\u0440", "\u0410\u0436\u0430\u043A\u0441\u044C\u043E \u0411\u043B\u0451", "\u041C\u043E\u043D\u043F\u0435\u043B\u044C\u0435 \u0412\u0435\u0440", "\u041B\u0438\u043B\u043B\u044C \u042D\u0441\u0442"]
};
const clubId = (league, i) => league * 100 + i;
const SQUAD = [["GK", 3], ["DEF", 8], ["MID", 8], ["FWD", 5]];
class MockProvider {
  constructor() {
    this.name = "mock";
    this.byId = /* @__PURE__ */ new Map();
  }
  async getClubs(league) {
    const names = CLUB_NAMES[league] ?? [];
    return names.slice(0, CLUBS_PER_LEAGUE).map((name, i) => ({ externalId: clubId(league, i), name, shortName: name.slice(0, 3).toUpperCase(), logo: null }));
  }
  async getSquad(club) {
    const r = rng(club);
    const out = [];
    let n = 0;
    for (const [pos, count] of SQUAD) {
      for (let i = 0; i < count; i++) {
        const name = `${FIRST[Math.floor(r() * FIRST.length)]} ${LAST[Math.floor(r() * LAST.length)]}`;
        out.push({ externalId: club * 100 + n++, name, photo: null, position: pos });
      }
    }
    return out;
  }
  async getFixtures(league, _season, from, to) {
    const out = [];
    const start = /* @__PURE__ */ new Date(from + "T00:00:00Z");
    const end = /* @__PURE__ */ new Date(to + "T23:59:59Z");
    for (let d = new Date(start); d <= end; d = new Date(d.getTime() + 864e5)) {
      if (d.getUTCDay() !== 6) continue;
      const week = Math.floor(d.getTime() / (7 * 864e5));
      const clubs = Array.from({ length: CLUBS_PER_LEAGUE }, (_, i) => clubId(league, i));
      const shift = week % (CLUBS_PER_LEAGUE - 1) + 1;
      const used = /* @__PURE__ */ new Set();
      clubs.forEach((c, i) => {
        if (used.has(c)) return;
        let j = (i + shift) % CLUBS_PER_LEAGUE;
        while (used.has(clubs[j]) || j === i) j = (j + 1) % CLUBS_PER_LEAGUE;
        used.add(c);
        used.add(clubs[j]);
        const kickoff = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 14 + i % 3 * 2));
        out.push(this.fixture(league, week, c, clubs[j], kickoff));
      });
    }
    return out;
  }
  fixture(league, week, home, away, kickoff) {
    const externalId = Number(`${week}${home % 1e4}${away % 100}`) % 2e9;
    const finished = kickoff.getTime() + 2 * 36e5 < Date.now();
    const r = rng(externalId);
    return {
      externalId,
      competitionApiId: league,
      homeClubId: home,
      awayClubId: away,
      kickoff: kickoff.toISOString(),
      status: finished ? "finished" : "scheduled",
      homeGoals: finished ? Math.floor(r() * 4) : null,
      awayGoals: finished ? Math.floor(r() * 3) : null
    };
  }
  /** Восстанавливает матчи по id, заново генерируя расписание за последние 4 месяца. */
  async getFixtureDetails(ids) {
    if (ids.some((id) => !this.byId.has(id))) {
      const day = (offset) => new Date(Date.now() + offset * 864e5).toISOString().slice(0, 10);
      for (const league of COMPETITIONS.map((c) => c.apiId)) {
        for (const f of await this.getFixtures(league, 0, day(-120), day(14))) this.byId.set(f.externalId, f);
      }
    }
    const out = [];
    for (const id of ids) {
      const f = this.byId.get(id);
      if (!f || f.status !== "finished") continue;
      const players = [];
      for (const [club, scored, conceded] of [
        [f.homeClubId, f.homeGoals ?? 0, f.awayGoals ?? 0],
        [f.awayClubId, f.awayGoals ?? 0, f.homeGoals ?? 0]
      ]) {
        const squad = await this.getSquad(club);
        const r = rng(id + club);
        let goalsLeft = scored;
        const starters = [squad[0], ...squad.filter((p) => p.position !== "GK").sort(() => r() - 0.5).slice(0, 13)];
        for (const p of starters) {
          const minutes = p === starters[0] ? 90 : Math.floor(r() * 4) === 0 ? 0 : 20 + Math.floor(r() * 71);
          const canScore = minutes > 0 && p.position !== "GK" && goalsLeft > 0 && r() < (p.position === "FWD" ? 0.5 : 0.2);
          if (canScore) goalsLeft--;
          players.push({
            playerExternalId: p.externalId,
            clubExternalId: club,
            name: p.name,
            position: p.position,
            minutes,
            goals: canScore ? 1 : 0,
            assists: minutes > 0 && r() < 0.12 ? 1 : 0,
            conceded,
            saves: p.position === "GK" ? Math.floor(r() * 6) : 0,
            penaltySaved: 0,
            penaltyMissed: 0,
            yellow: minutes > 0 && r() < 0.15 ? 1 : 0,
            red: minutes > 0 && r() < 0.01 ? 1 : 0,
            ownGoals: 0,
            rating: minutes > 0 ? Math.round((6 + r() * 2.5) * 10) / 10 : null
          });
        }
      }
      out.push({ ...f, players });
    }
    return out;
  }
  async getInjuries() {
    return [];
  }
}
export {
  MockProvider
};
