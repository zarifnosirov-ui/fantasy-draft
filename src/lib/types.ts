import type { Position } from "@/lib/domain/settings";

export type LeagueStatus = "setup" | "draft" | "season" | "playoffs" | "finished";

export type League = {
  id: string;
  name: string;
  status: LeagueStatus;
  timezone: string;
  max_teams: number;
  settings: unknown;
  settings_locked: boolean;
  guest_token: string | null;
  season: number;
  created_at: string;
};

export type Team = {
  id: string;
  league_id: string;
  user_id: string | null;
  name: string;
  emblem: string;
  color: string;
  role: "commissioner" | "manager";
  waiver_priority: number | null;
  created_at: string;
};

export type Profile = { id: string; telegram_id: number | null; name: string; avatar_url: string | null };

export type Club = { id: string; external_id: number; name: string; short_name: string | null; competition: string; logo_url: string | null };

export type Player = {
  id: string;
  external_id: number;
  name: string;
  photo_url: string | null;
  club_id: string;
  position: Position;
  status: "active" | "injured" | "suspended" | "left";
  status_note: string | null;
  rank: number;
};

export type Draft = {
  id: string;
  league_id: string;
  status: "scheduled" | "live" | "paused" | "completed";
  draft_order: string[];
  order_drawn_at: string | null;
  current_pick: number;
  total_picks: number;
  pick_deadline: string | null;
  paused_remaining_seconds: number | null;
  scheduled_at: string | null;
  started_at: string | null;
  completed_at: string | null;
};

export type DraftPick = {
  id: string;
  draft_id: string;
  pick_no: number;
  round: number;
  team_id: string;
  player_id: string;
  is_auto: boolean;
  made_at: string;
};

export type Gameweek = {
  id: string;
  league_id: string;
  number: number;
  deadline: string;
  ends_at: string;
  status: "open" | "live" | "scoring" | "closed";
  is_playoff: boolean;
  published_at: string | null;
  closed_at: string | null;
  waivers_processed_at: string | null;
  reminder_sent_at: string | null;
};

export type LineupRow = {
  id: string;
  team_id: string;
  gameweek_id: string;
  formation: string;
  starters: string[];
  bench: string[];
  captain_id: string | null;
  vice_id: string | null;
  locked: boolean;
  final_starters: string[] | null;
  auto_subs: { out: string; in: string }[];
  captain_applied: string | null;
};

export type Fixture = {
  id: string;
  external_id: number;
  competition: string;
  home_club_id: string;
  away_club_id: string;
  kickoff: string;
  status: "scheduled" | "live" | "finished" | "postponed" | "cancelled";
  home_goals: number | null;
  away_goals: number | null;
  stats_loaded_at: string | null;
  stats_refreshed_at: string | null;
};

export type Matchup = {
  id: string;
  league_id: string;
  gameweek_id: string;
  team_a: string;
  team_b: string | null;
  score_a: number;
  score_b: number;
  result: "A" | "B" | "D" | null;
  stage: "regular" | "semifinal" | "final" | "third_place" | "consolation";
  seed_a: number | null;
  seed_b: number | null;
};

export type WaiverClaim = {
  id: string;
  league_id: string;
  team_id: string;
  add_player_id: string;
  drop_player_id: string;
  priority: number;
  status: "pending" | "won" | "failed" | "cancelled";
  reason: string | null;
  created_at: string;
  processed_at: string | null;
};

export type Trade = {
  id: string;
  league_id: string;
  from_team: string;
  to_team: string;
  give_players: string[];
  get_players: string[];
  message: string | null;
  status: "proposed" | "voting" | "executed" | "rejected" | "vetoed" | "cancelled" | "failed";
  reason: string | null;
  vote_ends_at: string | null;
  executed_at: string | null;
  created_at: string;
};

export type FeedItem = { id: number; league_id: string; kind: string; text: string; data: unknown; created_at: string };

export type StatRow = {
  player_id: string;
  fixture_id: string;
  minutes: number;
  goals: number;
  assists: number;
  conceded: number;
  saves: number;
  penalty_saved: number;
  penalty_missed: number;
  yellow: number;
  red: number;
  own_goals: number;
  rating: number | null;
  override: Partial<Record<string, number | null>>;
};
