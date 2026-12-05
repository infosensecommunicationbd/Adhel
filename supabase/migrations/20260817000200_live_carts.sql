-- A live mirror of the staff portal's open sale cart, one row per staff
-- account. The portal upserts a snapshot whenever the sale changes and
-- flips is_open off when the sale closes; the phone scanner app subscribes
-- and renders the cart in real time. Display data only — the portal's own
-- state stays the source of truth and sale submission never reads this.

begin;

create table public.live_carts (
  staff_id uuid primary key default auth.uid() references public.profiles (id)
    on delete cascade,
  lines jsonb not null default '[]'::jsonb,
  total numeric(12, 2) not null default 0,
  is_open boolean not null default false,
  updated_at timestamptz not null default now()
);

alter table public.live_carts enable row level security;

revoke all on public.live_carts from public, anon, authenticated;
grant select, insert, update, delete on public.live_carts to authenticated;

create policy live_carts_staff_read
on public.live_carts for select
to authenticated
using ((select private.is_staff()));

create policy live_carts_own_write
on public.live_carts for all
to authenticated
using (
  (select private.is_staff())
  and staff_id = (select auth.uid())
)
with check (
  (select private.is_staff())
  and staff_id = (select auth.uid())
);

alter table public.live_carts replica identity full;

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'live_carts'
  ) then
    alter publication supabase_realtime add table public.live_carts;
  end if;
end;
$$;

commit;
