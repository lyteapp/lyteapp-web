-- An order's items can be edited after it was placed (the customer changed their mind about an
-- ingredient): who did it and when stay with the order, so the kitchen and Caja can tell.
alter table public.orders add column if not exists items_modified_by text;
alter table public.orders add column if not exists items_modified_at timestamptz;
