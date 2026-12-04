-- Multi-league rebuild, part 7: season totals per player (the site reads this for rankings and My team).
create or replace view player_totals with (security_invoker = true) as
  select season_num, player_id, count(*)::int as gp, round(sum(pts), 2) as pts
  from bhl_lines group by season_num, player_id;
grant select on player_totals to anon, authenticated;
