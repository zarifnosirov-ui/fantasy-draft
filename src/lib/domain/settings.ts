import { z } from "zod";

export const POSITIONS = ["GK", "DEF", "MID", "FWD"] as const;
export type Position = (typeof POSITIONS)[number];

export const POSITION_LABEL: Record<Position, string> = {
  GK: "ВРТ",
  DEF: "ЗАЩ",
  MID: "ПЗ",
  FWD: "НАП",
};

/** Пять чемпионатов и их id в API-Football. */
export const COMPETITIONS = [
  { code: "EPL", name: "Англия", apiId: 39 },
  { code: "LALIGA", name: "Испания", apiId: 140 },
  { code: "SERIEA", name: "Италия", apiId: 135 },
  { code: "BUNDES", name: "Германия", apiId: 78 },
  { code: "LIGUE1", name: "Франция", apiId: 61 },
] as const;
export type CompetitionCode = (typeof COMPETITIONS)[number]["code"];

const perPosition = z.object({ GK: z.number(), DEF: z.number(), MID: z.number(), FWD: z.number() });
const clock = z.string().regex(/^\d{2}:\d{2}$/);

export const scoringSchema = z.object({
  /** Выход на поле до 60 минут / 60 минут и больше. */
  appearance: z.number(),
  appearance60: z.number(),
  goal: perPosition,
  assist: z.number(),
  /** Сухой матч при 60+ минутах на поле. */
  cleanSheet: perPosition,
  /** Штраф за каждые N пропущенных (для ВРТ и ЗАЩ). */
  goalsConcededPer: z.number().int().positive(),
  goalsConcededPenalty: perPosition,
  /** Бонус вратарю за каждые N сейвов. */
  savesPer: z.number().int().positive(),
  savesPoints: z.number(),
  penaltySaved: z.number(),
  penaltyMissed: z.number(),
  yellowCard: z.number(),
  redCard: z.number(),
  ownGoal: z.number(),
  /** Бонус за оценку: берётся первая строка, где rating >= min. */
  ratingBonus: z.array(z.object({ min: z.number(), points: z.number() })),
  /** Штраф за оценку ниже порога. */
  lowRating: z.object({ below: z.number(), points: z.number() }),
  captainMultiplier: z.number(),
});
export type ScoringTable = z.infer<typeof scoringSchema>;

export const settingsSchema = z.object({
  squad: perPosition,
  startersCount: z.number().int(),
  formations: z.array(z.string().regex(/^\d-\d-\d$/)).min(1),
  clubLimit: z.number().int().positive(),
  scoring: scoringSchema,
  /** День недели (0 = вс … 6 = сб) и время дедлайна тура по часовому поясу лиги. */
  deadline: z.object({ weekday: z.number().int().min(0).max(6), time: clock }),
  roundRobinCycles: z.number().int().min(1),
  playoffTeams: z.union([z.literal(2), z.literal(4)]),
  waivers: z.object({
    type: z.enum(["reverse_standings"]),
    weekday: z.number().int().min(0).max(6),
    time: clock,
  }),
  draft: z.object({
    mode: z.enum(["live", "slow"]),
    liveSeconds: z.number().int().positive(),
    slowSeconds: z.number().int().positive(),
    nightPause: z.object({ enabled: z.boolean(), start: clock, end: clock }),
    scheduledAt: z.string().nullable(),
  }),
  tradeDeadlineGameweek: z.number().int().positive(),
  tradeVoteHours: z.number().positive(),
  closeAfterHours: z.number().positive(),
  reminderHoursBeforeDeadline: z.number().positive(),
  guestAccess: z.boolean(),
  telegramChatId: z.string().nullable(),
});
export type LeagueSettings = z.infer<typeof settingsSchema>;

export const DEFAULT_SCORING: ScoringTable = {
  appearance: 1,
  appearance60: 2,
  goal: { GK: 6, DEF: 6, MID: 5, FWD: 4 },
  assist: 3,
  cleanSheet: { GK: 4, DEF: 4, MID: 1, FWD: 0 },
  goalsConcededPer: 2,
  goalsConcededPenalty: { GK: -1, DEF: -1, MID: 0, FWD: 0 },
  savesPer: 3,
  savesPoints: 1,
  penaltySaved: 5,
  penaltyMissed: -2,
  yellowCard: -1,
  redCard: -3,
  ownGoal: -2,
  ratingBonus: [
    { min: 8.5, points: 3 },
    { min: 7.5, points: 2 },
    { min: 7.0, points: 1 },
  ],
  lowRating: { below: 6.0, points: -1 },
  captainMultiplier: 2,
};

export const DEFAULT_SETTINGS: LeagueSettings = {
  squad: { GK: 2, DEF: 6, MID: 6, FWD: 4 },
  startersCount: 11,
  formations: ["3-4-3", "3-5-2", "4-3-3", "4-4-2", "4-5-1", "5-3-2", "5-4-1"],
  clubLimit: 3,
  scoring: DEFAULT_SCORING,
  deadline: { weekday: 5, time: "21:00" },
  roundRobinCycles: 3,
  playoffTeams: 4,
  waivers: { type: "reverse_standings", weekday: 3, time: "20:00" },
  draft: {
    mode: "live",
    liveSeconds: 120,
    slowSeconds: 3 * 3600,
    nightPause: { enabled: true, start: "00:00", end: "09:00" },
    scheduledAt: null,
  },
  tradeDeadlineGameweek: 13,
  tradeVoteHours: 24,
  closeAfterHours: 24,
  reminderHoursBeforeDeadline: 2,
  guestAccess: false,
  telegramChatId: null,
};

/** Сливает сохранённые настройки с умолчаниями (на случай новых ключей). */
export function parseSettings(raw: unknown): LeagueSettings {
  const obj = (raw ?? {}) as Partial<LeagueSettings>;
  const merged = {
    ...DEFAULT_SETTINGS,
    ...obj,
    scoring: { ...DEFAULT_SCORING, ...(obj.scoring ?? {}) },
    draft: { ...DEFAULT_SETTINGS.draft, ...(obj.draft ?? {}) },
    waivers: { ...DEFAULT_SETTINGS.waivers, ...(obj.waivers ?? {}) },
  };
  return settingsSchema.parse(merged);
}

export function squadSize(s: LeagueSettings): number {
  return s.squad.GK + s.squad.DEF + s.squad.MID + s.squad.FWD;
}
