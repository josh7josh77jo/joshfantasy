-- Part 13: changing a team picture needs the custom-logo unlock for everyone (no admin exception),
-- and the decorations were redone as animated effects (styles in css/menu.css), with two new ones.
create or replace function set_team_logo(p_team int, p_logo text) returns void
language plpgsql security definer set search_path = public as $$
declare T teams := my_team(p_team);
begin
  if p_logo is not null and p_logo <> '' then
    if not coalesce((select logo_unlocked from profiles where id = auth.uid()), false) then
      raise exception 'Changing your team picture needs the Custom team logo unlock. Buy it in the shop with coins.';
    end if;
    if length(p_logo) >= 200000 or not (p_logo like 'data:image/%' or p_logo like 'https://%') then
      raise exception 'That image is too large or not an image.';
    end if;
  end if;
  update teams set logo = nullif(p_logo, '') where id = T.id;
end $$;

insert into shop_items (id, kind, name, blurb, price, sort) values
  ('teal',     'decoration', 'Neon Teal', 'A glowing teal neon ring that pulses.', 10, 10),
  ('red',      'decoration', 'Neon Red',  'A glowing red neon ring that pulses.', 10, 11),
  ('ice',      'decoration', 'Frostbite', 'An icy ring with a frost shimmer sweeping around it and a snowflake.', 20, 20),
  ('gold',     'decoration', 'Gilded',    'Polished gold with a shine that travels around the frame.', 25, 21),
  ('flame',    'decoration', 'Inferno',   'A ring of fire with flickering flames and rising embers.', 30, 30),
  ('electric', 'decoration', 'Overcharged', 'Crackling electric blue with lightning flashes.', 35, 35),
  ('spin',     'decoration', 'BFL Spin',  'Teal and red rings chasing each other around your picture.', 40, 40),
  ('champion', 'decoration', 'Champion',  'Shimmering gold, a floating crown and twinkling stars.', 50, 50),
  ('galaxy',   'decoration', 'Galaxy',    'A swirling purple and blue nebula full of stars.', 60, 60)
on conflict (id) do update set name = excluded.name, blurb = excluded.blurb, price = excluded.price, sort = excluded.sort;
