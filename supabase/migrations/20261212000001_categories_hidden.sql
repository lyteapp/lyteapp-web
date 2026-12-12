-- A category can be hidden from the store while its products are prepared: neither it nor the
-- products that belong only to it show on the store page (the owner still sees them in the dashboard).
alter table public.categories add column if not exists is_hidden boolean not null default false;
