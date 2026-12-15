-- The owner's global dashboard: what all of their stores (sedes) sell, by day, what is in each one's
-- queue now, and the best sellers across them. Security invoker: the owner's own row policies apply,
-- and each function only looks at the caller's stores.

-- Sales by store and day (Caracas time). What is still owed on CXC is left out when the store
-- turned `cxcInSales` off, like the rest of the dashboard.
create or replace function public.owner_sales_by_day(p_days int default 31)
returns table (store_id uuid, day date, orders int, sold numeric)
language sql stable security invoker set search_path = public as $$
  with w as (
    select ((now() at time zone 'America/Caracas')::date - (greatest(least(p_days, 366), 1) - 1))::timestamp at time zone 'America/Caracas' as from_ts
  )
  select o.store_id,
         (o.created_at at time zone 'America/Caracas')::date,
         count(*)::int,
         coalesce(sum(
           o.total - case
             when coalesce(s.checkout_settings->>'cxcInSales', 'true') = 'false'
                  and coalesce(o.cxc_amount, 0) > 0 and o.cxc_collected_at is null then o.cxc_amount
             else 0 end
         ), 0)
  from public.orders o
  join public.stores s on s.id = o.store_id
  cross join w
  where s.owner_id = auth.uid()
    and coalesce(o.status, '') <> 'cancelled'
    and o.created_at >= w.from_ts
  group by 1, 2
$$;

-- What is waiting in each store's queue right now, and its last order
create or replace function public.owner_live_status()
returns table (store_id uuid, in_queue int, last_order_at timestamptz)
language sql stable security invoker set search_path = public as $$
  select s.id,
         (select count(*) from public.orders o
           where o.store_id = s.id and o.status in ('pending', 'confirmed', 'processing')
             and o.created_at >= now() - interval '2 days')::int,
         (select max(o.created_at) from public.orders o where o.store_id = s.id and coalesce(o.status, '') <> 'cancelled')
  from public.stores s
  where s.owner_id = auth.uid()
$$;

-- Best sellers of all the owner's stores together
create or replace function public.owner_top_products(p_days int default 30)
returns table (product_name text, qty numeric, total numeric)
language sql stable security invoker set search_path = public as $$
  select i.product_name, sum(i.quantity)::numeric, sum(i.subtotal)::numeric
  from public.order_items i
  join public.orders o on o.id = i.order_id
  join public.stores s on s.id = o.store_id
  where s.owner_id = auth.uid()
    and coalesce(o.status, '') <> 'cancelled'
    and o.created_at >= ((now() at time zone 'America/Caracas')::date - (greatest(least(p_days, 366), 1) - 1))::timestamp at time zone 'America/Caracas'
  group by i.product_name
  order by sum(i.subtotal) desc nulls last
  limit 10
$$;

revoke all on function public.owner_sales_by_day(int), public.owner_live_status(), public.owner_top_products(int) from public, anon;
grant execute on function public.owner_sales_by_day(int), public.owner_live_status(), public.owner_top_products(int) to authenticated, service_role;
