-- Part 11: coins and the shop.
-- Winning a Bid Battle against at least one other player earns $10 (virtual). Coins buy avatar decorations
-- (a frame around your team pictures, shown on all your teams) and the unlock that lets you change your team logo.
-- Every coin change goes through these functions and is logged in coin_log.

alter table profiles add column if not exists coins int not null default 0 check (coins >= 0),
  add column if not exists logo_unlocked boolean not null default false,
  add column if not exists decoration text;
alter table game_state add column if not exists awarded boolean not null default false;

create table if not exists shop_items (
  id text primary key,
  kind text not null check (kind in ('decoration', 'unlock')),
  name text not null,
  blurb text not null default '',
  price int not null check (price >= 0),
  sort int not null default 0
);
insert into shop_items (id, kind, name, blurb, price, sort) values
  ('logo',       'unlock',     'Custom team logo', 'Upload your own team picture or pick any BHL logo, for all your teams.', 30, 0),
  ('teal',       'decoration', 'Teal Ring',   'A clean teal ring.', 10, 10),
  ('red',        'decoration', 'Red Ring',    'A clean red ring.', 10, 11),
  ('ice',        'decoration', 'Ice',         'A frosty glow.', 20, 20),
  ('gold',       'decoration', 'Gold',        'A polished gold ring.', 25, 21),
  ('flame',      'decoration', 'Flame',       'A flickering red and orange glow.', 30, 30),
  ('spin',       'decoration', 'BFL Spin',    'The teal-to-red ring from the BFL logo, always turning.', 40, 40),
  ('champion',   'decoration', 'Champion',    'A gold ring with a crown on top.', 50, 50)
on conflict (id) do update set kind = excluded.kind, name = excluded.name, blurb = excluded.blurb, price = excluded.price, sort = excluded.sort;

create table if not exists purchases (
  user_id uuid not null references profiles on delete cascade,
  item_id text not null references shop_items,
  at timestamptz not null default now(),
  primary key (user_id, item_id)
);
create table if not exists coin_log (
  id bigserial primary key,
  user_id uuid not null references profiles on delete cascade,
  delta int not null,
  reason text not null,
  at timestamptz not null default now()
);
create index if not exists coin_log_user on coin_log (user_id, at desc);

alter table shop_items enable row level security;
alter table purchases enable row level security;
alter table coin_log enable row level security;
drop policy if exists "read" on shop_items; create policy "read" on shop_items for select using (true);
drop policy if exists "read" on purchases;  create policy "read" on purchases for select using (true);
drop policy if exists "read own" on coin_log; create policy "read own" on coin_log for select using (user_id = auth.uid() or is_admin());

-- Pay out when a Bid Battle ends with a winner (only once per game, and only with 2+ players).
create or replace function award_game_win() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'done' and old.status <> 'done' and new.winner is not null and not new.awarded
     and (select count(*) from game_players) >= 2 then
    update profiles set coins = coins + 10 where id = new.winner;
    insert into coin_log (user_id, delta, reason) values (new.winner, 10, 'Won Bid Battle');
    new.awarded := true;
  end if;
  if new.status = 'lobby' and old.status <> 'lobby' then new.awarded := false; end if;
  return new;
end $$;
drop trigger if exists award_game_win on game_state;
create trigger award_game_win before update on game_state for each row execute function award_game_win();
revoke execute on function award_game_win() from public, anon, authenticated;

create or replace function buy_item(p_item text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u profiles := me(); it shop_items;
begin
  select * into it from shop_items where id = p_item;
  if it.id is null then raise exception 'That item isn''t in the shop.'; end if;
  if exists (select 1 from purchases where user_id = u.id and item_id = it.id) then raise exception 'You already own %.', it.name; end if;
  select * into u from profiles where id = u.id for update;
  if u.coins < it.price then raise exception 'You need $% more. Win a Bid Battle to earn $10.', it.price - u.coins; end if;
  update profiles set coins = coins - it.price,
    logo_unlocked = logo_unlocked or it.id = 'logo',
    decoration = case when it.kind = 'decoration' then it.id else decoration end
  where id = u.id;
  insert into purchases (user_id, item_id) values (u.id, it.id);
  insert into coin_log (user_id, delta, reason) values (u.id, -it.price, 'Bought ' || it.name);
  return jsonb_build_object('coins', u.coins - it.price);
end $$;

create or replace function equip_decoration(p_item text) returns void
language plpgsql security definer set search_path = public as $$
declare u profiles := me();
begin
  if p_item is not null and not exists (select 1 from purchases where user_id = u.id and item_id = p_item
      and item_id in (select id from shop_items where kind = 'decoration')) then
    raise exception 'Buy that decoration in the shop first.';
  end if;
  update profiles set decoration = p_item where id = u.id;
end $$;

-- Changing a team logo now needs the shop unlock (removing one is always allowed).
create or replace function set_team_logo(p_team int, p_logo text) returns void
language plpgsql security definer set search_path = public as $$
declare T teams := my_team(p_team);
begin
  if p_logo is not null and p_logo <> '' then
    if not (select logo_unlocked from profiles where id = auth.uid()) and not is_admin() then
      raise exception 'Changing your team logo is a shop unlock. Open the shop from your coins in the top right.';
    end if;
    if length(p_logo) >= 200000 or not (p_logo like 'data:image/%' or p_logo like 'https://%') then
      raise exception 'That image is too large or not an image.';
    end if;
  end if;
  update teams set logo = nullif(p_logo, '') where id = T.id;
end $$;

-- New accounts start with no coins, no unlocks and no decoration.
drop policy if exists "create own profile" on profiles;
create policy "create own profile" on profiles for insert
  with check (id = auth.uid() and not kicked and not is_admin and coins = 0 and not logo_unlocked and decoration is null);
