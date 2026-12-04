-- Multi-league rebuild, part 1: remove the old single league, create the new tables.
-- Accounts (profiles + auth users) and the Bid Battle tables are kept.

-- Old single-league functions and tables
drop function if exists draft_owner(int), draft_reset(), draft_start(boolean, int, jsonb), draft_undo(),
  finalize_week(int, jsonb, jsonb), lock_points(int), make_pick(int, boolean), owner_of(int),
  respond_trade(bigint, text), save_points(int, jsonb), send_trade(int, jsonb, jsonb, text),
  set_lineup(int[]), set_team_logo(text), trade_deadline_passed(), unlock_points(int, int), week_lineups(int) cascade;
drop table if exists settings, draft_state, team_names, trades, scores, week_points, week_locks,
  lineups, team_logos, fantasy_players, week_final cascade;

drop policy if exists "create own profile" on profiles;
alter table profiles drop column if exists team;
create policy "create own profile" on profiles for insert
  with check (id = auth.uid() and not kicked and not is_admin);

-- ---------- BHL data (written by the bhl-engine function) ----------
create table site_state (
  id int primary key default 1 check (id = 1),
  season_num int not null default 30,          -- the fantasy season being prepared or played
  season_id text,                              -- blockey.net id once that season exists
  pool_season_num int,                         -- season the player pool comes from
  phase text not null default 'offseason' check (phase in ('offseason','preseason','regular','done')),
  cur_week int not null default 0,
  total_weeks int not null default 0,
  synced_at timestamptz,
  stats_at timestamptz,
  note text
);
insert into site_state default values;

create table bhl_players (
  id serial primary key,
  name text not null,
  name_key text generated always as (lower(name)) stored unique,
  uuid text,
  goalie boolean not null default false,
  pos text not null default 'F',               -- F, D or G
  team text,                                   -- BHL team abbreviation, null if unsigned
  active boolean not null default true,        -- on a BHL roster in the pool season
  last_gp int not null default 0,              -- last full season (regular season)
  last_pts numeric not null default 0,         -- fantasy points last season
  last_line jsonb not null default '{}',       -- totals last season: g, a, sv, ga ...
  updated_at timestamptz not null default now()
);

create table bhl_weeks (
  season_num int not null,
  week int not null,
  bhl_week int not null,
  starts_on date not null,
  ends_on date not null,
  primary key (season_num, week)
);

create table bhl_lines (
  season_num int not null,
  game_id text not null,
  week int not null,
  player_id int not null references bhl_players on delete cascade,
  team text,
  opp text,
  game_date date,
  pts numeric not null default 0,
  line jsonb not null default '{}',
  primary key (game_id, player_id)
);
create index on bhl_lines (season_num, week, player_id);

-- ---------- Leagues ----------
create table leagues (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 3 and 40),
  owner uuid not null references profiles on delete cascade,
  visibility text not null default 'private' check (visibility in ('open','private')),
  invite_code text not null unique,
  max_teams int not null default 10 check (max_teams between 2 and 16),
  roster_size int not null default 10 check (roster_size between 7 and 16),
  draft_type text not null default 'snake' check (draft_type in ('snake','auction')),
  draft_at timestamptz,
  pick_seconds int not null default 60 check (pick_seconds between 15 and 600),
  budget int not null default 200 check (budget between 20 and 1000),
  bid_seconds int not null default 15 check (bid_seconds between 5 and 60),
  scoring text not null default 'best' check (scoring in ('best','all')),
  season_num int not null default 30,
  status text not null default 'setup' check (status in ('setup','drafting','season','done')),
  season_started_at timestamptz,
  start_week int,
  champion int,
  created_at timestamptz not null default now()
);

create table teams (
  id serial primary key,
  league_id uuid not null references leagues on delete cascade,
  user_id uuid not null references profiles on delete cascade,
  name text not null check (char_length(name) between 1 and 30),
  logo text check (logo is null or (length(logo) < 200000 and (logo like 'data:image/%' or logo like 'https://%'))),
  budget int not null default 0,
  lineup int[] not null default '{}',
  joined_at timestamptz not null default now(),
  unique (league_id, user_id)
);
create index on teams (user_id);

create table rosters (
  league_id uuid not null references leagues on delete cascade,
  player_id int not null references bhl_players on delete cascade,
  team_id int not null references teams on delete cascade,
  price int,
  acquired_at timestamptz not null default now(),
  primary key (league_id, player_id)
);
create index on rosters (team_id);

create table draft_state (
  league_id uuid primary key references leagues on delete cascade,
  status text not null default 'waiting' check (status in ('waiting','live','paused','done')),
  ord int[] not null default '{}',             -- team ids in draft order
  pick_no int not null default 0,              -- picks made so far (snake) / players sold (auction)
  deadline timestamptz,
  paused_left_ms int,
  phase text not null default 'pick' check (phase in ('pick','nominate','bid')),
  nom_idx int not null default 0,              -- auction: index in ord of the nominating team
  player int references bhl_players,           -- auction: player up for bids
  bid int not null default 0,
  bidder int references teams on delete set null
);

create table draft_picks (
  league_id uuid not null references leagues on delete cascade,
  pick_no int not null,
  team_id int not null references teams on delete cascade,
  player_id int not null references bhl_players,
  price int,
  auto boolean not null default false,
  at timestamptz not null default now(),
  primary key (league_id, pick_no)
);

create table week_lineups (
  league_id uuid not null references leagues on delete cascade,
  week int not null,
  team_id int not null references teams on delete cascade,
  starters int[] not null default '{}',
  points numeric not null default 0,
  detail jsonb not null default '[]',          -- [{pid, pts, games}]
  final boolean not null default false,
  primary key (league_id, week, team_id)
);

create table matchups (
  league_id uuid not null references leagues on delete cascade,
  week int not null,
  team_a int not null references teams on delete cascade,
  team_b int not null references teams on delete cascade,
  kind text not null default 'reg' check (kind in ('reg','semi','final','third')),
  pts_a numeric not null default 0,
  pts_b numeric not null default 0,
  winner int,
  final boolean not null default false,
  primary key (league_id, week, team_a)
);

create table trades (
  id bigserial primary key,
  league_id uuid not null references leagues on delete cascade,
  from_team int not null references teams on delete cascade,
  to_team int not null references teams on delete cascade,
  give int[] not null default '{}',
  get int[] not null default '{}',
  status text not null default 'pending' check (status in ('pending','accepted','declined','canceled')),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);

create table league_log (
  id bigserial primary key,
  league_id uuid not null references leagues on delete cascade,
  at timestamptz not null default now(),
  text text not null
);
create index on league_log (league_id, at desc);

-- ---------- Access rules: everything is readable by those who can see the league; all writes go through functions ----------
create or replace function is_member(l uuid) returns boolean
language sql security definer stable set search_path = public as $$
  select exists (select 1 from teams where league_id = l and user_id = auth.uid())
$$;
create or replace function can_see(l uuid) returns boolean
language sql security definer stable set search_path = public as $$
  select exists (select 1 from leagues where id = l and (visibility = 'open' or owner = auth.uid()))
    or is_member(l) or is_admin()
$$;

alter table site_state enable row level security;
alter table bhl_players enable row level security;
alter table bhl_weeks enable row level security;
alter table bhl_lines enable row level security;
alter table leagues enable row level security;
alter table teams enable row level security;
alter table rosters enable row level security;
alter table draft_state enable row level security;
alter table draft_picks enable row level security;
alter table week_lineups enable row level security;
alter table matchups enable row level security;
alter table trades enable row level security;
alter table league_log enable row level security;

create policy "read" on site_state for select using (true);
create policy "read" on bhl_players for select using (true);
create policy "read" on bhl_weeks for select using (true);
create policy "read" on bhl_lines for select using (true);
create policy "read" on leagues for select using (can_see(id));
create policy "read" on teams for select using (can_see(league_id));
create policy "read" on rosters for select using (can_see(league_id));
create policy "read" on draft_state for select using (can_see(league_id));
create policy "read" on draft_picks for select using (can_see(league_id));
create policy "read" on week_lineups for select using (can_see(league_id));
create policy "read" on matchups for select using (can_see(league_id));
create policy "read" on trades for select using (can_see(league_id));
create policy "read" on league_log for select using (can_see(league_id));
