-- service_role had lost its write privileges on stores (only SELECT, TRIGGER, REFERENCES,
-- TRUNCATE were left), so every server route that saves store settings with the service key
-- failed with "permission denied": Caja could never open or close the store, even with a
-- valid cashier code. Restore Supabase's default grants for it.
grant select, insert, update, delete on table public.stores to service_role;
