-- Part 14: doubled the prices of the five fanciest decorations.
update shop_items set price = 60  where id = 'flame';     -- Inferno
update shop_items set price = 70  where id = 'electric';  -- Overcharged
update shop_items set price = 80  where id = 'spin';      -- BFL Spin
update shop_items set price = 100 where id = 'champion';  -- Champion
update shop_items set price = 120 where id = 'galaxy';    -- Galaxy
