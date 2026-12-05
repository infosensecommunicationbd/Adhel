-- The phone scanner companion app inserts one row per barcode scan; the
-- staff portal subscribes to inserts and rings the product up, then deletes
-- the row. The table is a live queue, never a log — rows exist for the
-- seconds between a phone scan and the portal consuming it.

begin;

create table public.scan_events (
  id uuid primary key default gen_random_uuid(),
  code text not null check (char_length(code) between 1 and 128),
  scanned_by uuid not null default auth.uid() references public.profiles (id)
    on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.scan_events enable row level security;

revoke all on public.scan_events from public, anon, authenticated;
grant select, insert, delete on public.scan_events to authenticated;

create policy scan_events_staff_read
on public.scan_events for select
to authenticated
using ((select private.is_staff()));

create policy scan_events_staff_insert
on public.scan_events for insert
to authenticated
with check (
  (select private.is_staff())
  and scanned_by = (select auth.uid())
);

create policy scan_events_staff_delete
on public.scan_events for delete
to authenticated
using ((select private.is_staff()));

alter table public.scan_events replica identity full;

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'scan_events'
  ) then
    alter publication supabase_realtime add table public.scan_events;
  end if;
end;
$$;

commit;
