-- Драфт-лига «Топ-5 Европы»: схема базы данных.
-- Все времена хранятся в UTC (timestamptz), показываются по часовому поясу лиги.

create extension if not exists pgcrypto;

-- ───────────────────────── Пользователи и лига ─────────────────────────

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  telegram_id bigint unique,
  name text not null default '',
  avatar_url text,
  created_at timestamptz not null default now()
);

create table public.leagues (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  status text not null default 'setup' check (status in ('setup', 'draft', 'season', 'playoffs', 'finished')),
  timezone text not null default 'Asia/Dushanbe',
  max_teams int not null default 6 check (max_teams between 4 and 6),
  settings jsonb not null default '{}'::jsonb,
  settings_locked boolean not null default false,
  guest_token text unique,
  season int not null default 2026,
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now()
);

create table public.teams (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references public.leagues (id) on delete cascade,
  user_id uuid references public.profiles (id) on delete set null,
  name text not null,
  emblem text not null default '⚽',
  color text not null default '#22c55e',
  role text not null default 'manager' check (role in ('commissioner', 'manager')),
  waiver_priority int,
  created_at timestamptz not null default now(),
  unique (league_id, user_id)
);
create index on public.teams (league_id);

create table public.invites (
  token text primary key,
  league_id uuid not null references public.leagues (id) on delete cascade,
  created_by uuid references public.profiles (id),
  used_by uuid references public.profiles (id),
  used_at timestamptz,
  expires_at timestamptz not null default now() + interval '7 days',
  created_at timestamptz not null default now()
);

-- ───────────────────────── Футбольные данные ─────────────────────────

create table public.clubs (
  id uuid primary key default gen_random_uuid(),
  external_id int unique not null,
  name text not null,
  short_name text,
  competition text not null,
  logo_url text,
  squad_synced_at timestamptz
);

create table public.players (
  id uuid primary key default gen_random_uuid(),
  external_id int unique not null,
  name text not null,
  photo_url text,
  club_id uuid references public.clubs (id),
  position text not null check (position in ('GK', 'DEF', 'MID', 'FWD')),
  status text not null default 'active' check (status in ('active', 'injured', 'suspended', 'left')),
  status_note text,
  rank int not null default 9999,
  updated_at timestamptz not null default now()
);
create index on public.players (club_id);
create index on public.players (position);

create table public.fixtures (
  id uuid primary key default gen_random_uuid(),
  external_id int unique not null,
  competition text not null,
  home_club_id uuid references public.clubs (id),
  away_club_id uuid references public.clubs (id),
  kickoff timestamptz not null,
  status text not null default 'scheduled' check (status in ('scheduled', 'live', 'finished', 'postponed', 'cancelled')),
  home_goals int,
  away_goals int,
  stats_loaded_at timestamptz,
  stats_refreshed_at timestamptz
);
create index on public.fixtures (kickoff);

create table public.player_match_stats (
  player_id uuid not null references public.players (id) on delete cascade,
  fixture_id uuid not null references public.fixtures (id) on delete cascade,
  minutes int not null default 0,
  goals int not null default 0,
  assists int not null default 0,
  conceded int not null default 0,
  saves int not null default 0,
  penalty_saved int not null default 0,
  penalty_missed int not null default 0,
  yellow int not null default 0,
  red int not null default 0,
  own_goals int not null default 0,
  rating numeric(4, 2),
  -- правка комиссара: поля отсюда перекрывают загруженные из API и не затираются синхронизацией
  override jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (player_id, fixture_id)
);
create index on public.player_match_stats (fixture_id);

-- ───────────────────────── Составы и драфт ─────────────────────────

create table public.roster_slots (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references public.leagues (id) on delete cascade,
  team_id uuid not null references public.teams (id) on delete cascade,
  player_id uuid not null references public.players (id),
  source text not null check (source in ('draft', 'waiver', 'free_agent', 'trade', 'commissioner')),
  from_gameweek int,
  to_gameweek int,
  acquired_at timestamptz not null default now(),
  released_at timestamptz
);
-- Игрок принадлежит только одной команде в лиге.
create unique index roster_one_owner on public.roster_slots (league_id, player_id) where released_at is null;
create index on public.roster_slots (team_id) where released_at is null;

create table public.drafts (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null unique references public.leagues (id) on delete cascade,
  status text not null default 'scheduled' check (status in ('scheduled', 'live', 'paused', 'completed')),
  draft_order uuid[] not null default '{}',
  order_drawn_at timestamptz,
  current_pick int not null default 1,
  total_picks int not null default 0,
  pick_deadline timestamptz,
  paused_remaining_seconds int,
  scheduled_at timestamptz,
  started_at timestamptz,
  completed_at timestamptz,
  updated_at timestamptz not null default now()
);

create table public.draft_picks (
  id uuid primary key default gen_random_uuid(),
  draft_id uuid not null references public.drafts (id) on delete cascade,
  pick_no int not null,
  round int not null,
  team_id uuid not null references public.teams (id),
  player_id uuid not null references public.players (id),
  is_auto boolean not null default false,
  made_at timestamptz not null default now(),
  unique (draft_id, pick_no),
  unique (draft_id, player_id)
);

create table public.wishlists (
  team_id uuid not null references public.teams (id) on delete cascade,
  player_id uuid not null references public.players (id) on delete cascade,
  position int not null,
  primary key (team_id, player_id)
);

-- ───────────────────────── Сезон ─────────────────────────

create table public.gameweeks (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references public.leagues (id) on delete cascade,
  number int not null,
  deadline timestamptz not null,
  ends_at timestamptz not null, -- матчи с kickoff в [deadline, ends_at) относятся к туру
  status text not null default 'open' check (status in ('open', 'live', 'scoring', 'closed')),
  is_playoff boolean not null default false,
  published_at timestamptz, -- итоги опубликованы (все матчи завершены, автозамены применены)
  closed_at timestamptz,
  waivers_processed_at timestamptz,
  reminder_sent_at timestamptz,
  unique (league_id, number)
);

create table public.lineups (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams (id) on delete cascade,
  gameweek_id uuid not null references public.gameweeks (id) on delete cascade,
  formation text not null,
  starters uuid[] not null,
  bench uuid[] not null,
  captain_id uuid,
  vice_id uuid,
  locked boolean not null default false,
  final_starters uuid[], -- после автозамен
  auto_subs jsonb not null default '[]'::jsonb,
  captain_applied uuid,
  updated_at timestamptz not null default now(),
  unique (team_id, gameweek_id)
);

create table public.player_gameweek_scores (
  player_id uuid not null references public.players (id) on delete cascade,
  gameweek_id uuid not null references public.gameweeks (id) on delete cascade,
  points numeric(6, 1) not null default 0,
  minutes int not null default 0,
  breakdown jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (player_id, gameweek_id)
);

create table public.matchups (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references public.leagues (id) on delete cascade,
  gameweek_id uuid not null references public.gameweeks (id) on delete cascade,
  team_a uuid not null references public.teams (id) on delete cascade,
  team_b uuid references public.teams (id) on delete cascade, -- null: матч против медианы тура
  score_a numeric(6, 1) not null default 0,
  score_b numeric(6, 1) not null default 0,
  result text check (result in ('A', 'B', 'D')),
  stage text not null default 'regular' check (stage in ('regular', 'semifinal', 'final', 'third_place', 'consolation')),
  seed_a int,
  seed_b int
);
create index on public.matchups (gameweek_id);

-- ───────────────────────── Транзакции ─────────────────────────

create table public.waiver_claims (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references public.leagues (id) on delete cascade,
  team_id uuid not null references public.teams (id) on delete cascade,
  add_player_id uuid not null references public.players (id),
  drop_player_id uuid not null references public.players (id),
  priority int not null default 1,
  status text not null default 'pending' check (status in ('pending', 'won', 'failed', 'cancelled')),
  reason text,
  created_at timestamptz not null default now(),
  processed_at timestamptz
);

create table public.trades (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references public.leagues (id) on delete cascade,
  from_team uuid not null references public.teams (id) on delete cascade,
  to_team uuid not null references public.teams (id) on delete cascade,
  give_players uuid[] not null, -- отдаёт from_team
  get_players uuid[] not null,  -- отдаёт to_team
  message text,
  status text not null default 'proposed' check (status in ('proposed', 'voting', 'executed', 'rejected', 'vetoed', 'cancelled', 'failed')),
  reason text,
  vote_ends_at timestamptz,
  executed_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.trade_votes (
  trade_id uuid not null references public.trades (id) on delete cascade,
  team_id uuid not null references public.teams (id) on delete cascade,
  approve boolean not null,
  created_at timestamptz not null default now(),
  primary key (trade_id, team_id)
);

create table public.settings_proposals (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references public.leagues (id) on delete cascade,
  proposed_by uuid references public.teams (id),
  settings jsonb not null,
  summary text,
  status text not null default 'pending' check (status in ('pending', 'applied', 'rejected')),
  created_at timestamptz not null default now()
);

create table public.settings_approvals (
  proposal_id uuid not null references public.settings_proposals (id) on delete cascade,
  team_id uuid not null references public.teams (id) on delete cascade,
  approve boolean not null,
  primary key (proposal_id, team_id)
);

-- Лента лиги: сделки, итоги туров, разбор заявок.
create table public.feed (
  id bigint generated always as identity primary key,
  league_id uuid not null references public.leagues (id) on delete cascade,
  kind text not null,
  text text not null,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index on public.feed (league_id, created_at desc);

create table public.audit_log (
  id bigint generated always as identity primary key,
  league_id uuid references public.leagues (id) on delete cascade,
  user_id uuid references public.profiles (id) on delete set null,
  action text not null,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index on public.audit_log (league_id, created_at desc);

-- Служебное: учёт запросов к API и последние запуски фоновых задач.
create table public.api_usage (
  day date primary key,
  requests int not null default 0
);

create table public.job_runs (
  job text primary key,
  last_run_at timestamptz not null default now(),
  info jsonb not null default '{}'::jsonb
);

-- ───────────────────────── Профиль при регистрации ─────────────────────────

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, name, telegram_id, avatar_url)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'name', split_part(coalesce(new.email, ''), '@', 1)),
    nullif(new.raw_user_meta_data ->> 'telegram_id', '')::bigint,
    new.raw_user_meta_data ->> 'avatar_url'
  )
  on conflict (id) do nothing;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ───────────────────────── Атомарные операции ─────────────────────────

-- Команда, которая выбирает на пике p_pick_no (змейка).
create or replace function public.snake_team(p_order uuid[], p_pick_no int) returns uuid
language sql immutable as $$
  select p_order[
    case when ((p_pick_no - 1) / array_length(p_order, 1)) % 2 = 0
      then ((p_pick_no - 1) % array_length(p_order, 1)) + 1
      else array_length(p_order, 1) - ((p_pick_no - 1) % array_length(p_order, 1))
    end
  ]
$$;

-- Пик оформляется одной транзакцией: блокировка драфта, проверка очереди, лимитов и занятости игрока.
create or replace function public.make_pick(
  p_draft_id uuid,
  p_team_id uuid,
  p_player_id uuid,
  p_pick_no int,
  p_is_auto boolean,
  p_next_deadline timestamptz
) returns public.draft_picks
language plpgsql security definer set search_path = public as $$
declare
  d public.drafts;
  l public.leagues;
  pl public.players;
  pos_count int;
  club_count int;
  n int;
  res public.draft_picks;
begin
  select * into d from public.drafts where id = p_draft_id for update;
  if not found then raise exception 'DRAFT_NOT_FOUND'; end if;
  if d.status <> 'live' then raise exception 'DRAFT_NOT_LIVE'; end if;
  if d.current_pick <> p_pick_no then raise exception 'STALE_PICK'; end if;
  if public.snake_team(d.draft_order, p_pick_no) <> p_team_id then raise exception 'NOT_YOUR_TURN'; end if;

  select * into l from public.leagues where id = d.league_id;
  select * into pl from public.players where id = p_player_id;
  if not found then raise exception 'PLAYER_NOT_FOUND'; end if;
  if exists (
    select 1 from public.roster_slots
    where league_id = l.id and player_id = p_player_id and released_at is null
  ) then raise exception 'PLAYER_TAKEN'; end if;

  select count(*) into pos_count
  from public.roster_slots rs join public.players p on p.id = rs.player_id
  where rs.team_id = p_team_id and rs.released_at is null and p.position = pl.position;
  if pos_count >= coalesce((l.settings -> 'squad' ->> pl.position)::int, 0) then
    raise exception 'POSITION_FULL';
  end if;

  select count(*) into club_count
  from public.roster_slots rs join public.players p on p.id = rs.player_id
  where rs.team_id = p_team_id and rs.released_at is null and p.club_id = pl.club_id;
  if club_count >= coalesce((l.settings ->> 'clubLimit')::int, 3) then
    raise exception 'CLUB_LIMIT';
  end if;

  n := array_length(d.draft_order, 1);
  insert into public.draft_picks (draft_id, pick_no, round, team_id, player_id, is_auto)
  values (d.id, p_pick_no, ((p_pick_no - 1) / n) + 1, p_team_id, p_player_id, p_is_auto)
  returning * into res;

  insert into public.roster_slots (league_id, team_id, player_id, source)
  values (l.id, p_team_id, p_player_id, 'draft');

  delete from public.wishlists w using public.teams t
  where w.team_id = t.id and t.league_id = l.id and w.player_id = p_player_id;

  if p_pick_no >= d.total_picks then
    update public.drafts
      set current_pick = p_pick_no + 1, status = 'completed', completed_at = now(), pick_deadline = null, updated_at = now()
      where id = d.id;
  else
    update public.drafts
      set current_pick = p_pick_no + 1, pick_deadline = p_next_deadline, updated_at = now()
      where id = d.id;
  end if;
  return res;
end $$;

-- Отмена последнего пика (комиссар). Драфт остаётся на паузе.
create or replace function public.undo_last_pick(p_draft_id uuid) returns public.draft_picks
language plpgsql security definer set search_path = public as $$
declare
  d public.drafts;
  last_pick public.draft_picks;
begin
  select * into d from public.drafts where id = p_draft_id for update;
  if not found then raise exception 'DRAFT_NOT_FOUND'; end if;
  select * into last_pick from public.draft_picks where draft_id = d.id order by pick_no desc limit 1;
  if not found then raise exception 'NO_PICKS'; end if;
  delete from public.draft_picks where id = last_pick.id;
  delete from public.roster_slots
    where league_id = d.league_id and player_id = last_pick.player_id and released_at is null and source = 'draft';
  update public.drafts
    set current_pick = last_pick.pick_no, status = 'paused', pick_deadline = null,
        completed_at = null, updated_at = now()
    where id = d.id;
  return last_pick;
end $$;

-- Замена игрока в составе (заявка, свободный агент, решение комиссара).
create or replace function public.swap_roster(
  p_league_id uuid,
  p_team_id uuid,
  p_add uuid,
  p_drop uuid,
  p_source text,
  p_gameweek int
) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.roster_slots
    set released_at = now(), to_gameweek = p_gameweek
    where league_id = p_league_id and team_id = p_team_id and player_id = p_drop and released_at is null;
  if not found then raise exception 'DROP_NOT_OWNED'; end if;
  if exists (select 1 from public.roster_slots where league_id = p_league_id and player_id = p_add and released_at is null) then
    raise exception 'PLAYER_TAKEN';
  end if;
  insert into public.roster_slots (league_id, team_id, player_id, source, from_gameweek)
  values (p_league_id, p_team_id, p_add, p_source, p_gameweek);
end $$;

-- Перевод игрока в другую команду или в свободные агенты (p_to_team = null). Только для комиссара.
create or replace function public.transfer_player(
  p_league_id uuid,
  p_player_id uuid,
  p_to_team uuid,
  p_gameweek int
) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.roster_slots
    set released_at = now(), to_gameweek = p_gameweek
    where league_id = p_league_id and player_id = p_player_id and released_at is null;
  if p_to_team is not null then
    insert into public.roster_slots (league_id, team_id, player_id, source, from_gameweek)
    values (p_league_id, p_to_team, p_player_id, 'commissioner', p_gameweek);
  end if;
end $$;

-- Исполнение обмена одной транзакцией.
create or replace function public.execute_trade(p_trade_id uuid, p_gameweek int) returns void
language plpgsql security definer set search_path = public as $$
declare
  t public.trades;
  pid uuid;
begin
  select * into t from public.trades where id = p_trade_id for update;
  if not found then raise exception 'TRADE_NOT_FOUND'; end if;
  if t.status <> 'voting' then raise exception 'TRADE_NOT_VOTING'; end if;
  foreach pid in array t.give_players loop
    update public.roster_slots set released_at = now(), to_gameweek = p_gameweek
      where league_id = t.league_id and team_id = t.from_team and player_id = pid and released_at is null;
    if not found then raise exception 'PLAYER_MOVED'; end if;
  end loop;
  foreach pid in array t.get_players loop
    update public.roster_slots set released_at = now(), to_gameweek = p_gameweek
      where league_id = t.league_id and team_id = t.to_team and player_id = pid and released_at is null;
    if not found then raise exception 'PLAYER_MOVED'; end if;
  end loop;
  insert into public.roster_slots (league_id, team_id, player_id, source, from_gameweek)
    select t.league_id, t.to_team, unnest(t.give_players), 'trade', p_gameweek;
  insert into public.roster_slots (league_id, team_id, player_id, source, from_gameweek)
    select t.league_id, t.from_team, unnest(t.get_players), 'trade', p_gameweek;
  update public.trades set status = 'executed', executed_at = now() where id = t.id;
end $$;

-- Счётчик запросов к API статистики.
create or replace function public.bump_api_usage(p_count int) returns int
language sql security definer set search_path = public as $$
  insert into public.api_usage (day, requests) values ((now() at time zone 'utc')::date, p_count)
  on conflict (day) do update set requests = public.api_usage.requests + excluded.requests
  returning requests
$$;

-- Рейтинг игроков: по сумме очков за сезон в лиге; у кого очков нет — прежний порядок.
create or replace function public.update_player_ranks(p_league_id uuid) returns void
language sql security definer set search_path = public as $$
  with totals as (
    select s.player_id, sum(s.points) as pts
    from public.player_gameweek_scores s
    join public.gameweeks g on g.id = s.gameweek_id
    where g.league_id = p_league_id
    group by s.player_id
  ), ranked as (
    select p.id, row_number() over (order by t.pts desc nulls last, p.rank, p.name) as r
    from public.players p left join totals t on t.player_id = p.id
  )
  update public.players p set rank = ranked.r from ranked where ranked.id = p.id and p.rank <> ranked.r
$$;

-- Очки игроков за сезон и за последние 5 закрытых/идущих туров (для экрана «Игроки»).
create or replace function public.league_player_points(p_league_id uuid)
returns table (player_id uuid, season_points numeric, last5_points numeric)
language sql stable security definer set search_path = public as $$
  with gws as (
    select id, number from public.gameweeks where league_id = p_league_id and deadline <= now()
  ), recent as (
    select id from gws order by number desc limit 5
  )
  select s.player_id,
         sum(s.points) as season_points,
         sum(s.points) filter (where s.gameweek_id in (select id from recent)) as last5_points
  from public.player_gameweek_scores s
  where s.gameweek_id in (select id from gws)
  group by s.player_id
$$;

-- ───────────────────────── Row Level Security ─────────────────────────
-- Запись идёт только через сервер (service role), где проверяются все правила.
-- Клиенту с anon-ключом разрешено только чтение данных своей лиги.

create or replace function public.is_league_member(p_league_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.teams where league_id = p_league_id and user_id = auth.uid())
$$;

create or replace function public.my_team_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select id from public.teams where user_id = auth.uid()
$$;

alter table public.profiles enable row level security;
alter table public.leagues enable row level security;
alter table public.teams enable row level security;
alter table public.invites enable row level security;
alter table public.clubs enable row level security;
alter table public.players enable row level security;
alter table public.fixtures enable row level security;
alter table public.player_match_stats enable row level security;
alter table public.roster_slots enable row level security;
alter table public.drafts enable row level security;
alter table public.draft_picks enable row level security;
alter table public.wishlists enable row level security;
alter table public.gameweeks enable row level security;
alter table public.lineups enable row level security;
alter table public.player_gameweek_scores enable row level security;
alter table public.matchups enable row level security;
alter table public.waiver_claims enable row level security;
alter table public.trades enable row level security;
alter table public.trade_votes enable row level security;
alter table public.settings_proposals enable row level security;
alter table public.settings_approvals enable row level security;
alter table public.feed enable row level security;
alter table public.audit_log enable row level security;
alter table public.api_usage enable row level security;
alter table public.job_runs enable row level security;

create policy "profiles: read self and league mates" on public.profiles for select to authenticated
  using (id = auth.uid() or exists (
    select 1 from public.teams t where t.user_id = profiles.id and public.is_league_member(t.league_id)
  ));

create policy "leagues: members" on public.leagues for select to authenticated using (public.is_league_member(id));
create policy "teams: members" on public.teams for select to authenticated using (public.is_league_member(league_id));

create policy "clubs: all users" on public.clubs for select to authenticated using (true);
create policy "players: all users" on public.players for select to authenticated using (true);
create policy "fixtures: all users" on public.fixtures for select to authenticated using (true);
create policy "stats: all users" on public.player_match_stats for select to authenticated using (true);

create policy "roster: members" on public.roster_slots for select to authenticated using (public.is_league_member(league_id));
create policy "drafts: members" on public.drafts for select to authenticated using (public.is_league_member(league_id));
create policy "picks: members" on public.draft_picks for select to authenticated using (
  exists (select 1 from public.drafts d where d.id = draft_id and public.is_league_member(d.league_id))
);
-- Список пожеланий виден только владельцу.
create policy "wishlist: own" on public.wishlists for select to authenticated using (team_id in (select public.my_team_ids()));

create policy "gameweeks: members" on public.gameweeks for select to authenticated using (public.is_league_member(league_id));
-- Чужой состав виден только после дедлайна тура.
create policy "lineups: own or locked" on public.lineups for select to authenticated using (
  team_id in (select public.my_team_ids())
  or exists (select 1 from public.gameweeks g where g.id = gameweek_id and g.deadline <= now() and public.is_league_member(g.league_id))
);
create policy "scores: members" on public.player_gameweek_scores for select to authenticated using (
  exists (select 1 from public.gameweeks g where g.id = gameweek_id and public.is_league_member(g.league_id))
);
create policy "matchups: members" on public.matchups for select to authenticated using (public.is_league_member(league_id));
-- Заявки до разбора видны только их автору.
create policy "claims: own or processed" on public.waiver_claims for select to authenticated using (
  team_id in (select public.my_team_ids()) or (status <> 'pending' and public.is_league_member(league_id))
);
create policy "trades: members" on public.trades for select to authenticated using (public.is_league_member(league_id));
create policy "votes: members" on public.trade_votes for select to authenticated using (
  exists (select 1 from public.trades t where t.id = trade_id and public.is_league_member(t.league_id))
);
create policy "proposals: members" on public.settings_proposals for select to authenticated using (public.is_league_member(league_id));
create policy "approvals: members" on public.settings_approvals for select to authenticated using (
  exists (select 1 from public.settings_proposals p where p.id = proposal_id and public.is_league_member(p.league_id))
);
create policy "feed: members" on public.feed for select to authenticated using (public.is_league_member(league_id));
create policy "audit: commissioner" on public.audit_log for select to authenticated using (
  exists (select 1 from public.teams t where t.league_id = audit_log.league_id and t.user_id = auth.uid() and t.role = 'commissioner')
);
-- invites, api_usage, job_runs: без политик → доступны только service role.

-- Функции-операции вызываются только сервером.
revoke execute on function public.make_pick(uuid, uuid, uuid, int, boolean, timestamptz) from public, anon, authenticated;
revoke execute on function public.undo_last_pick(uuid) from public, anon, authenticated;
revoke execute on function public.swap_roster(uuid, uuid, uuid, uuid, text, int) from public, anon, authenticated;
revoke execute on function public.transfer_player(uuid, uuid, uuid, int) from public, anon, authenticated;
revoke execute on function public.execute_trade(uuid, int) from public, anon, authenticated;
revoke execute on function public.bump_api_usage(int) from public, anon, authenticated;
revoke execute on function public.update_player_ranks(uuid) from public, anon, authenticated;
revoke execute on function public.league_player_points(uuid) from public, anon, authenticated;
grant execute on function public.make_pick(uuid, uuid, uuid, int, boolean, timestamptz) to service_role;
grant execute on function public.undo_last_pick(uuid) to service_role;
grant execute on function public.swap_roster(uuid, uuid, uuid, uuid, text, int) to service_role;
grant execute on function public.transfer_player(uuid, uuid, uuid, int) to service_role;
grant execute on function public.execute_trade(uuid, int) to service_role;
grant execute on function public.bump_api_usage(int) to service_role;
grant execute on function public.update_player_ranks(uuid) to service_role;
grant execute on function public.league_player_points(uuid) to service_role;

-- ───────────────────────── Realtime ─────────────────────────
-- Драфт-комната и лента подписываются на изменения этих таблиц.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.drafts, public.draft_picks, public.feed, public.matchups;
  end if;
end $$;
