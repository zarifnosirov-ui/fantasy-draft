import { COMPETITIONS, type Position } from "@/lib/domain/settings";
import type { ProviderClub, ProviderFixture, ProviderFixtureDetail, ProviderInjury, ProviderPlayer, StatsProvider } from "./provider";

/**
 * Демо-провайдер для разработки без ключа API: детерминированно генерирует
 * клубы, игроков, расписание (по субботам) и статистику завершённых матчей.
 */
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 100000) / 100000;
  };
}

const CLUBS_PER_LEAGUE = 6;
const FIRST = ["Алекс", "Бруно", "Карлос", "Дани", "Эрик", "Фабио", "Гёкхан", "Хуго", "Иван", "Жоао", "Кай", "Лука", "Марко", "Нико", "Оскар", "Пабло", "Рафа", "Серхио", "Тео", "Уго"];
const LAST = ["Сильва", "Мюллер", "Росси", "Гарсия", "Мартен", "Кейн", "Педри", "Бастони", "Мбаппе", "Вирц", "Родри", "Барелла", "Киммих", "Салах", "Кунья", "Гвиди", "Лопес", "Шмидт", "Бернар", "Коста"];
const CLUB_NAMES: Record<number, string[]> = {
  39: ["Норт Сити", "Ривер Юнайтед", "Брайт Таун", "Ист Роверс", "Вест Альбион", "Харбор"],
  140: ["Реал Сур", "Атлетико Норте", "Валье", "Сан-Мигель", "Депортиво Мар", "Сьерра"],
  135: ["Интер Лаго", "Ювентина", "Фьорентино", "Сампо Норд", "Аталанта Нова", "Торре"],
  78: ["Байерн Зюд", "Боруссия Ост", "Фортуна Райн", "Вердер Норд", "Айнтрахт Вальд", "Унион"],
  61: ["Олимпик Сюд", "Стад Нор", "Расинг Мер", "Ажаксьо Блё", "Монпелье Вер", "Лилль Эст"],
};

const clubId = (league: number, i: number) => league * 100 + i;
const SQUAD: [Position, number][] = [["GK", 3], ["DEF", 8], ["MID", 8], ["FWD", 5]];

export class MockProvider implements StatsProvider {
  readonly name = "mock";

  async getClubs(league: number): Promise<ProviderClub[]> {
    const names = CLUB_NAMES[league] ?? [];
    return names.slice(0, CLUBS_PER_LEAGUE).map((name, i) => ({ externalId: clubId(league, i), name, shortName: name.slice(0, 3).toUpperCase(), logo: null }));
  }

  async getSquad(club: number): Promise<ProviderPlayer[]> {
    const r = rng(club);
    const out: ProviderPlayer[] = [];
    let n = 0;
    for (const [pos, count] of SQUAD) {
      for (let i = 0; i < count; i++) {
        const name = `${FIRST[Math.floor(r() * FIRST.length)]} ${LAST[Math.floor(r() * LAST.length)]}`;
        out.push({ externalId: club * 100 + n++, name, photo: null, position: pos });
      }
    }
    return out;
  }

  async getFixtures(league: number, _season: number, from: string, to: string): Promise<ProviderFixture[]> {
    const out: ProviderFixture[] = [];
    const start = new Date(from + "T00:00:00Z");
    const end = new Date(to + "T23:59:59Z");
    for (let d = new Date(start); d <= end; d = new Date(d.getTime() + 86400000)) {
      if (d.getUTCDay() !== 6) continue;
      const week = Math.floor(d.getTime() / (7 * 86400000));
      const clubs = Array.from({ length: CLUBS_PER_LEAGUE }, (_, i) => clubId(league, i));
      // простая ротация соперников
      const shift = (week % (CLUBS_PER_LEAGUE - 1)) + 1;
      const used = new Set<number>();
      clubs.forEach((c, i) => {
        if (used.has(c)) return;
        let j = (i + shift) % CLUBS_PER_LEAGUE;
        while (used.has(clubs[j]) || j === i) j = (j + 1) % CLUBS_PER_LEAGUE;
        used.add(c);
        used.add(clubs[j]);
        const kickoff = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 14 + (i % 3) * 2));
        out.push(this.fixture(league, week, c, clubs[j], kickoff));
      });
    }
    return out;
  }

  private fixture(league: number, week: number, home: number, away: number, kickoff: Date): ProviderFixture {
    const externalId = Number(`${week}${home % 10000}${away % 100}`) % 2_000_000_000;
    const finished = kickoff.getTime() + 2 * 3600_000 < Date.now();
    const r = rng(externalId);
    return {
      externalId,
      competitionApiId: league,
      homeClubId: home,
      awayClubId: away,
      kickoff: kickoff.toISOString(),
      status: finished ? "finished" : "scheduled",
      homeGoals: finished ? Math.floor(r() * 4) : null,
      awayGoals: finished ? Math.floor(r() * 3) : null,
    };
  }

  private byId = new Map<number, ProviderFixture>();

  /** Восстанавливает матчи по id, заново генерируя расписание за последние 4 месяца. */
  async getFixtureDetails(ids: number[]): Promise<ProviderFixtureDetail[]> {
    if (ids.some((id) => !this.byId.has(id))) {
      const day = (offset: number) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
      for (const league of COMPETITIONS.map((c) => c.apiId)) {
        for (const f of await this.getFixtures(league, 0, day(-120), day(14))) this.byId.set(f.externalId, f);
      }
    }
    const out: ProviderFixtureDetail[] = [];
    for (const id of ids) {
      const f = this.byId.get(id);
      if (!f || f.status !== "finished") continue;
      const players = [];
      for (const [club, scored, conceded] of [
        [f.homeClubId, f.homeGoals ?? 0, f.awayGoals ?? 0],
        [f.awayClubId, f.awayGoals ?? 0, f.homeGoals ?? 0],
      ] as const) {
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
            rating: minutes > 0 ? Math.round((6 + r() * 2.5) * 10) / 10 : null,
          });
        }
      }
      out.push({ ...f, players });
    }
    return out;
  }

  async getInjuries(): Promise<ProviderInjury[]> {
    return [];
  }
}
