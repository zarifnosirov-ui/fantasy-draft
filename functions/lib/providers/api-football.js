// Адаптер API-Football v3 (https://www.api-football.com/documentation-v3).
// Возвращает данные в общем формате, с которым работает остальной код (см. sync.js).
const BASE = "https://v3.football.api-sports.io";
const POS = { Goalkeeper: "GK", Defender: "DEF", Midfielder: "MID", Attacker: "FWD", G: "GK", D: "DEF", M: "MID", F: "FWD" };
function mapStatus(short) {
  if (["FT", "AET", "PEN", "AWD", "WO"].includes(short)) return "finished";
  if (["PST"].includes(short)) return "postponed";
  if (["CANC", "ABD"].includes(short)) return "cancelled";
  if (["NS", "TBD"].includes(short)) return "scheduled";
  return "live";
}
function mapFixture(f) {
  return {
    externalId: f.fixture.id,
    competitionApiId: f.league?.id,
    homeClubId: f.teams.home.id,
    awayClubId: f.teams.away.id,
    kickoff: new Date(f.fixture.date).toISOString(),
    status: mapStatus(f.fixture.status?.short ?? "NS"),
    homeGoals: f.goals?.home ?? null,
    awayGoals: f.goals?.away ?? null
  };
}
function mapFixtureDetail(f) {
  const base = mapFixture(f);
  const ownGoals = /* @__PURE__ */ new Map();
  for (const ev of f.events ?? []) {
    if (ev.type === "Goal" && ev.detail === "Own Goal" && ev.player?.id) {
      ownGoals.set(ev.player.id, (ownGoals.get(ev.player.id) ?? 0) + 1);
    }
  }
  const players = [];
  for (const side of f.players ?? []) {
    const clubId = side.team.id;
    const isHome = clubId === base.homeClubId;
    const teamConceded = (isHome ? base.awayGoals : base.homeGoals) ?? 0;
    for (const p of side.players ?? []) {
      const s = p.statistics?.[0] ?? {};
      const minutes = Number(s.games?.minutes ?? 0) || 0;
      const rating = s.games?.rating ? Number(s.games.rating) : null;
      players.push({
        playerExternalId: p.player.id,
        clubExternalId: clubId,
        name: p.player.name,
        position: POS[s.games?.position] ?? null,
        minutes,
        goals: Number(s.goals?.total ?? 0) || 0,
        assists: Number(s.goals?.assists ?? 0) || 0,
        conceded: teamConceded,
        saves: Number(s.goals?.saves ?? 0) || 0,
        penaltySaved: Number(s.penalty?.saved ?? 0) || 0,
        penaltyMissed: Number(s.penalty?.missed ?? 0) || 0,
        yellow: Number(s.cards?.yellow ?? 0) || 0,
        red: Number(s.cards?.red ?? 0) || 0,
        ownGoals: ownGoals.get(p.player.id) ?? 0,
        rating: rating != null && Number.isFinite(rating) ? rating : null
      });
    }
  }
  return { ...base, players };
}
class ApiFootballProvider {
  constructor(apiKey, onRequest) {
    this.apiKey = apiKey;
    this.onRequest = onRequest;
    this.name = "api-football";
  }
  async get(path, params) {
    await this.onRequest();
    const url = new URL(BASE + path);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
    const res = await fetch(url, { headers: { "x-apisports-key": this.apiKey } });
    if (!res.ok) {
      // текст ответа помогает понять причину (неверный ключ, блокировка, тариф)
      const text = (await res.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 300);
      console.warn('API-Football', path, res.status, text);
      throw new Error(`API-Football ${path}: HTTP ${res.status}${text ? ` — ${text}` : ''}`);
    }
    const body = await res.json();
    const errors = body.errors && (Array.isArray(body.errors) ? body.errors : Object.values(body.errors));
    if (errors && errors.length) throw new Error(`API-Football ${path}: ${JSON.stringify(body.errors)}`);
    return body.response ?? [];
  }
  async getClubs(league, season) {
    const rows = await this.get("/teams", { league, season });
    return rows.map((r) => ({ externalId: r.team.id, name: r.team.name, shortName: r.team.code ?? null, logo: r.team.logo ?? null }));
  }
  async getSquad(team) {
    const rows = await this.get("/players/squads", { team });
    const players = rows[0]?.players ?? [];
    return players.filter((p) => POS[p.position]).map((p) => ({ externalId: p.id, name: p.name, photo: p.photo ?? null, position: POS[p.position] }));
  }
  async getFixtures(league, season, from, to) {
    const rows = await this.get("/fixtures", { league, season, from, to, timezone: "UTC" });
    return rows.map(mapFixture);
  }
  async getFixtureDetails(ids) {
    if (!ids.length) return [];
    const rows = await this.get("/fixtures", { ids: ids.join("-") });
    return rows.map(mapFixtureDetail);
  }
  async getInjuries(league, season, date) {
    const rows = await this.get("/injuries", { league, season, date });
    return rows.map((r) => {
      const reason = r.player?.reason ?? "";
      const suspended = /suspend|card/i.test(reason);
      return { playerExternalId: r.player.id, kind: suspended ? "suspended" : "injured", note: reason };
    });
  }
}
export {
  ApiFootballProvider,
  mapFixtureDetail,
  mapStatus
};
