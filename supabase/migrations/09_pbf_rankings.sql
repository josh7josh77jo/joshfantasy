-- Part 9: Pro Blockey Focus rankings (problockeyfocus.com/rankings), refreshed twice a day by bhl-engine.
-- Positional grades for skaters (C, W, D) with at least 6 games and 500 touches; shown next to fantasy points.
alter table bhl_players add column if not exists pbf_grade numeric, add column if not exists pbf_off numeric,
  add column if not exists pbf_def numeric, add column if not exists pbf_poss numeric,
  add column if not exists pbf_pos text, add column if not exists pbf_rank int;
alter table site_state add column if not exists pbf_at timestamptz, add column if not exists pbf_season int, add column if not exists pbf_count int;

-- Replace all grades with the latest list (players not on it have none).
create or replace function engine_pbf(p jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare x jsonb; n int := 0;
begin
  if jsonb_typeof(p -> 'players') <> 'array' or jsonb_array_length(p -> 'players') < 20 then return 0; end if;
  update bhl_players set pbf_grade = null, pbf_off = null, pbf_def = null, pbf_poss = null, pbf_pos = null, pbf_rank = null where true;
  for x in select value from jsonb_array_elements(p -> 'players') loop
    update bhl_players set pbf_grade = (x ->> 'grade')::numeric, pbf_off = (x ->> 'off')::numeric, pbf_def = (x ->> 'def')::numeric,
      pbf_poss = (x ->> 'poss')::numeric, pbf_pos = x ->> 'pos', pbf_rank = (x ->> 'rank')::int
    where name_key = lower(x ->> 'name') or (uuid is not null and replace(uuid, '-', '') = replace(coalesce(x ->> 'uuid', ''), '-', ''));
    if found then n := n + 1; end if;
  end loop;
  update site_state set pbf_at = now(), pbf_season = (p ->> 'season')::int, pbf_count = (select count(*) from bhl_players where pbf_grade is not null) where id = 1;
  return n;
end $$;
revoke execute on function engine_pbf(jsonb) from public, anon, authenticated;
