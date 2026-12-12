-- Scheduled design changes: while a store has a draft, what the owner changes in the design tools
-- (template, colors, logo, banner, template_config) is kept here instead of on the store, and goes
-- live all at once at publish_at, or when the owner publishes it. Without a draft, nothing changes:
-- the design tools keep saving straight to the store.
create table if not exists public.store_design_drafts (
  store_id    uuid primary key references public.stores(id) on delete cascade,
  -- only the columns changed: template, brand_color, template_config, logo_url, banner_url
  patch       jsonb not null default '{}'::jsonb,
  publish_at  timestamptz,
  updated_at  timestamptz not null default now()
);

alter table public.store_design_drafts enable row level security;
drop policy if exists "owner all" on public.store_design_drafts;
create policy "owner all" on public.store_design_drafts for all to authenticated
  using (store_id in (select id from public.stores where owner_id = auth.uid()))
  with check (store_id in (select id from public.stores where owner_id = auth.uid()));
revoke all on table public.store_design_drafts from anon, authenticated;
grant select, insert, update, delete on table public.store_design_drafts to authenticated;
grant select, insert, update, delete on table public.store_design_drafts to service_role;

-- The store page reads this one column (it already has the store row) to know a draft is due,
-- without an extra query on every visit.
alter table public.stores add column if not exists design_publish_at timestamptz;

create or replace function public.sync_design_publish_at() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    update public.stores set design_publish_at = null where id = old.store_id;
    return old;
  end if;
  update public.stores set design_publish_at = new.publish_at where id = new.store_id;
  return new;
end $$;

drop trigger if exists store_design_drafts_sync on public.store_design_drafts;
create trigger store_design_drafts_sync after insert or update of publish_at or delete on public.store_design_drafts
  for each row execute function public.sync_design_publish_at();

-- Puts the draft on the store and clears it. Without p_force it only does so once publish_at has
-- passed (the store page calls it that way); the owner publishing by hand forces it.
create or replace function public.publish_store_design(p_store uuid, p_force boolean default false) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  d public.store_design_drafts%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role'
     and not exists (select 1 from public.stores where id = p_store and owner_id = auth.uid()) then
    raise exception 'No autorizado';
  end if;
  select * into d from public.store_design_drafts where store_id = p_store for update;
  if not found then return false; end if;
  if not p_force and (d.publish_at is null or d.publish_at > now()) then return false; end if;
  update public.stores s set
    template        = case when d.patch ? 'template'    then d.patch->>'template'    else s.template end,
    brand_color     = case when d.patch ? 'brand_color' then d.patch->>'brand_color' else s.brand_color end,
    template_config = case when d.patch ? 'template_config' then d.patch->'template_config' else s.template_config end,
    logo_url        = case when d.patch ? 'logo_url'    then d.patch->>'logo_url'    else s.logo_url end,
    banner_url      = case when d.patch ? 'banner_url'  then d.patch->>'banner_url'  else s.banner_url end
  where s.id = p_store;
  delete from public.store_design_drafts where store_id = p_store;
  return true;
end $$;

revoke all on function public.publish_store_design(uuid, boolean) from public, anon;
grant execute on function public.publish_store_design(uuid, boolean) to authenticated, service_role;
