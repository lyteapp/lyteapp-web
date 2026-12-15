-- Charging for LyteApp: each store's subscription (plan, start, next due date, status, payment
-- reference), the payments received, and how much each store is using the app. Written by the
-- platform admin API (service role); the owner only reads their own subscription.

create table if not exists public.store_subscriptions (
  store_id      uuid primary key references public.stores(id) on delete cascade,
  plan          text not null default 'free',
  status        text not null default 'active' check (status in ('active', 'disabled', 'suspended')),
  started_at    date not null default current_date,
  next_due_at   date,
  -- the reference of the last payment received
  payment_ref   text,
  last_paid_at  date,
  -- what this store pays per month when it is not the plan's price (a discount, an agreed price)
  price_usd     numeric(10,2),
  notes         text,
  updated_at    timestamptz not null default now(),
  updated_by    text
);

create table if not exists public.subscription_payments (
  id          uuid primary key default gen_random_uuid(),
  store_id    uuid not null references public.stores(id) on delete cascade,
  paid_at     date not null default current_date,
  amount_usd  numeric(10,2),
  method      text,
  reference   text,
  months      int not null default 1 check (months between 1 and 24),
  -- the stretch this payment covers
  period_from date,
  period_to   date,
  note        text,
  created_by  text,
  created_at  timestamptz not null default now()
);
create index if not exists subscription_payments_store_idx on public.subscription_payments (store_id, paid_at desc);

-- Every store has a subscription from the day it exists
insert into public.store_subscriptions (store_id, started_at)
  select id, coalesce(created_at::date, current_date) from public.stores
  on conflict (store_id) do nothing;

create or replace function public.ensure_store_subscription() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.store_subscriptions (store_id) values (new.id) on conflict (store_id) do nothing;
  return new;
end $$;

drop trigger if exists stores_ensure_subscription on public.stores;
create trigger stores_ensure_subscription after insert on public.stores
  for each row execute function public.ensure_store_subscription();

-- Use of the app: the last time the owner had the dashboard open, and the days they did
create table if not exists public.store_activity (
  store_id     uuid primary key references public.stores(id) on delete cascade,
  last_seen_at timestamptz not null default now()
);
create table if not exists public.store_activity_days (
  store_id uuid not null references public.stores(id) on delete cascade,
  day      date not null,
  primary key (store_id, day)
);

alter table public.store_subscriptions enable row level security;
alter table public.subscription_payments enable row level security;
alter table public.store_activity enable row level security;
alter table public.store_activity_days enable row level security;

drop policy if exists "owner read" on public.store_subscriptions;
create policy "owner read" on public.store_subscriptions for select to authenticated
  using (store_id in (select id from public.stores where owner_id = auth.uid()));

drop policy if exists "owner all" on public.store_activity;
create policy "owner all" on public.store_activity for all to authenticated
  using (store_id in (select id from public.stores where owner_id = auth.uid()))
  with check (store_id in (select id from public.stores where owner_id = auth.uid()));

drop policy if exists "owner all" on public.store_activity_days;
create policy "owner all" on public.store_activity_days for all to authenticated
  using (store_id in (select id from public.stores where owner_id = auth.uid()))
  with check (store_id in (select id from public.stores where owner_id = auth.uid()));

-- Supabase's defaults also hand out TRUNCATE and the rest, which RLS does not stop: only what each needs
revoke all on table public.store_subscriptions, public.subscription_payments, public.store_activity, public.store_activity_days from anon, authenticated;
grant select on table public.store_subscriptions to authenticated;
grant select, insert, update on table public.store_activity to authenticated;
grant select, insert on table public.store_activity_days to authenticated;
grant select, insert, update, delete on table public.store_subscriptions, public.subscription_payments, public.store_activity, public.store_activity_days to service_role;

-- What each store sells, by day (Caracas time), for the platform admin
create or replace function public.admin_store_metrics()
returns table (
  store_id uuid, orders_today int, orders_7d int, orders_30d int, orders_total int,
  revenue_today numeric, revenue_7d numeric, revenue_30d numeric, last_order_at timestamptz
)
language sql stable security definer set search_path = public as $$
  with b as (
    select (date_trunc('day', now() at time zone 'America/Caracas') at time zone 'America/Caracas') as today_start
  )
  select o.store_id,
    (count(*) filter (where o.created_at >= b.today_start))::int,
    (count(*) filter (where o.created_at >= b.today_start - interval '6 days'))::int,
    (count(*) filter (where o.created_at >= b.today_start - interval '29 days'))::int,
    count(*)::int,
    coalesce(sum(o.total) filter (where o.created_at >= b.today_start), 0),
    coalesce(sum(o.total) filter (where o.created_at >= b.today_start - interval '6 days'), 0),
    coalesce(sum(o.total) filter (where o.created_at >= b.today_start - interval '29 days'), 0),
    max(o.created_at)
  from public.orders o, b
  where coalesce(o.status, '') <> 'cancelled'
  group by o.store_id
$$;
revoke all on function public.admin_store_metrics() from public, anon, authenticated;
grant execute on function public.admin_store_metrics() to service_role;
