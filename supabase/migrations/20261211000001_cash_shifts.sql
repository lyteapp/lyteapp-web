-- Cash control: each shift of the register keeps the opening float the cashier put in when
-- the store was opened, and the cash counted at the close, against what the sales say it
-- should be. Written by the Caja API (service role); the owner reads it from the dashboard.
create table if not exists public.cash_shifts (
  id             uuid primary key default gen_random_uuid(),
  store_id       uuid not null references public.stores(id) on delete cascade,
  opened_at      timestamptz not null default now(),
  opened_by      text,
  opening_float  numeric(12,2),
  closed_at      timestamptz,
  closed_by      text,
  -- everything the cashier counted in the register at the close, float included
  closing_cash   numeric(12,2),
  -- float + cash sales of the shift, worked out when it closed
  expected_cash  numeric(12,2),
  cash_usd       numeric(12,2),
  cash_bs        numeric(12,2),
  created_at     timestamptz not null default now()
);

create index if not exists cash_shifts_store_opened_idx on public.cash_shifts (store_id, opened_at desc);

alter table public.cash_shifts enable row level security;
drop policy if exists "owner read" on public.cash_shifts;
create policy "owner read" on public.cash_shifts for select to authenticated
  using (store_id in (select id from public.stores where owner_id = auth.uid()));

grant select on table public.cash_shifts to authenticated;
grant select, insert, update, delete on table public.cash_shifts to service_role;

-- only the read: Supabase's defaults also hand out TRUNCATE and the rest, which RLS does not stop
revoke all on table public.cash_shifts from anon, authenticated;
grant select on table public.cash_shifts to authenticated;
