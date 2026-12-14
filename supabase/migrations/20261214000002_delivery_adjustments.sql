-- Delivery adjustments: a customer placed the pin in the wrong spot, so the delivery fee they paid was
-- too low and the difference is charged afterwards from Caja. The adjustment is credited in full to the
-- driver (his day sheet and the daily close) and followed on its own, apart from the delivery it fixes.
create table if not exists public.delivery_adjustments (
  id           uuid primary key default gen_random_uuid(),
  store_id     uuid not null references public.stores(id) on delete cascade,
  order_id     uuid not null references public.orders(id) on delete cascade,
  delivery_id  uuid references public.deliveries(id) on delete set null,
  driver_id    uuid not null references public.delivery_drivers(id) on delete cascade,
  -- the difference charged to the customer, in dollars
  amount       numeric(10,2) not null check (amount > 0),
  -- what the delivery had cost and the zone it really is, as the cashier wrote them
  paid_fee     numeric(10,2),
  real_zone    text,
  reason       text,
  created_by   text,
  created_at   timestamptz not null default now(),
  -- the message to the customer went out
  sent_at      timestamptz,
  -- the customer paid the difference, and how
  paid_at      timestamptz,
  paid_by      text,
  paid_method  text,
  -- the driver's daily close that took it (null until then)
  closed_on    date
);

create index if not exists delivery_adjustments_store_idx on public.delivery_adjustments (store_id, created_at desc);
create index if not exists delivery_adjustments_driver_idx on public.delivery_adjustments (driver_id, created_at desc);
create index if not exists delivery_adjustments_order_idx on public.delivery_adjustments (order_id);

alter table public.delivery_adjustments enable row level security;
drop policy if exists "owner read" on public.delivery_adjustments;
create policy "owner read" on public.delivery_adjustments for select to authenticated
  using (store_id in (select id from public.stores where owner_id = auth.uid()));

-- written by the Caja API and the daily close (service role); the owner only reads it
revoke all on table public.delivery_adjustments from anon, authenticated;
grant select on table public.delivery_adjustments to authenticated;
grant select, insert, update, delete on table public.delivery_adjustments to service_role;
