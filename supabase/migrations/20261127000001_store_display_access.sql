-- The key (clave) that lets staff open the mobile order display
-- (/display/<store>) on their phones, set by the owner from the dashboard
-- (Pedidos → Display móvil). Only a salted hash of it is kept, never the key
-- itself. Private like store_bank_credentials: row level security on, NO
-- policies, no access for anon / authenticated — only the server (service
-- role) reads or writes it. (stores.checkout_settings is NOT a place for
-- this: stores has a public read policy.)
--   key_version     bumps when the key changes: every phone signed in with the
--                   old key is signed out
--   failed_attempts / locked_until   a wrong key 5 times in a row blocks new
--                   sign-ins for a few minutes (phones already signed in are
--                   not affected)
create table if not exists public.store_display_access (
  store_id        uuid primary key references public.stores(id) on delete cascade,
  key_hash        text not null,
  key_salt        text not null,
  key_version     integer not null default 1,
  failed_attempts integer not null default 0,
  locked_until    timestamptz,
  updated_at      timestamptz not null default now(),
  updated_by      uuid
);

alter table public.store_display_access enable row level security;
revoke all on public.store_display_access from anon, authenticated;
grant select, insert, update, delete on public.store_display_access to service_role;
