import type { Position } from "@/lib/domain/settings";

/**
 * Единый интерфейс источника статистики. Остальной код работает только с ним,
 * поэтому провайдера можно заменить, не трогая логику лиги.
 */
export type ProviderClub = { externalId: number; name: string; shortName: string | null; logo: string | null };
export type ProviderPlayer = { externalId: number; name: string; photo: string | null; position: Position };
export type ProviderFixture = {
  externalId: number;
  competitionApiId: number;
  homeClubId: number;
  awayClubId: number;
  kickoff: string; // ISO UTC
  status: "scheduled" | "live" | "finished" | "postponed" | "cancelled";
  homeGoals: number | null;
  awayGoals: number | null;
};
export type ProviderPlayerStat = {
  playerExternalId: number;
  clubExternalId: number;
  name: string;
  position: Position | null;
  minutes: number;
  goals: number;
  assists: number;
  conceded: number;
  saves: number;
  penaltySaved: number;
  penaltyMissed: number;
  yellow: number;
  red: number;
  ownGoals: number;
  rating: number | null;
};
export type ProviderFixtureDetail = ProviderFixture & { players: ProviderPlayerStat[] };
export type ProviderInjury = { playerExternalId: number; kind: "injured" | "suspended"; note: string };

export interface StatsProvider {
  readonly name: string;
  getClubs(competitionApiId: number, season: number): Promise<ProviderClub[]>;
  getSquad(clubExternalId: number): Promise<ProviderPlayer[]>;
  getFixtures(competitionApiId: number, season: number, from: string, to: string): Promise<ProviderFixture[]>;
  /** Детали и статистика игроков по нескольким матчам за один запрос (до 20 id). */
  getFixtureDetails(ids: number[]): Promise<ProviderFixtureDetail[]>;
  getInjuries(competitionApiId: number, season: number, date: string): Promise<ProviderInjury[]>;
}

export const MAX_IDS_PER_REQUEST = 20;
