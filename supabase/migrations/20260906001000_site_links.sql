begin;

-- Site links: the shop's social media addresses and the payment methods it
-- advertises in the storefront footer.
--
-- One jsonb document, the way promo_popup and homepage_content are kept:
-- edited and published behind a single Save in the portal, shape owned by
-- lib/supabase/site-links.ts, which fills any missing key from the defaults.
-- The database checks the envelope; the application checks the fields.
create table public.site_links (
  id uuid primary key default extensions.gen_random_uuid(),
  content jsonb not null default '{}'::jsonb
    check (jsonb_typeof(content) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index site_links_singleton
  on public.site_links ((true));

create trigger site_links_set_updated_at
  before update on public.site_links
  for each row execute function private.set_updated_at();

alter table public.site_links enable row level security;

grant select on public.site_links to anon, authenticated;
grant insert, update on public.site_links to authenticated;

create policy site_links_public_read
on public.site_links for select
to anon, authenticated
using (true);

create policy site_links_manager_write
on public.site_links for all
to authenticated
using (
  (select private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ))
)
with check (
  (select private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ))
);

-- Read. An empty object is the floor: the application maps it to the
-- defaults (cash on delivery and bKash, no social links).
create or replace function private.get_site_links()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select content from public.site_links limit 1),
    '{}'::jsonb
  );
$$;

create or replace function public.get_site_links()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select private.get_site_links();
$$;

-- Write. Replaces the whole document. The row is updated by its id because
-- this database runs the safe-update guard that refuses an UPDATE without a
-- WHERE clause.
create or replace function private.save_site_links(p_content jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid := (select auth.uid());
  v_role public.app_role;
  v_id uuid;
begin
  select role into v_role
  from public.profiles
  where id = v_actor_id
    and is_active;

  if v_role is null or v_role not in ('admin', 'manager') then
    raise exception using
      errcode = '42501',
      message = 'Only an administrator or manager can edit the site links';
  end if;

  if p_content is null or jsonb_typeof(p_content) <> 'object' then
    raise exception using
      errcode = '22023',
      message = 'Site links must be an object';
  end if;

  if pg_column_size(p_content) > 8192 then
    raise exception using
      errcode = '22023',
      message = 'Site links are too large to save';
  end if;

  select id into v_id from public.site_links limit 1;

  if v_id is null then
    insert into public.site_links (content) values (p_content);
  else
    update public.site_links set content = p_content where id = v_id;
  end if;

  return private.get_site_links();
end;
$$;

create or replace function public.save_site_links(content jsonb)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select private.save_site_links(content);
$$;

revoke all on function private.get_site_links() from public;

-- The footer is rendered before a shopper session exists, so the public
-- wrapper is reachable by anon exactly like get_promo_popup.
revoke all on function public.get_site_links() from public;
grant execute on function public.get_site_links() to anon, authenticated;

revoke all on function private.save_site_links(jsonb) from public, anon;
grant execute on function private.save_site_links(jsonb) to authenticated;

revoke all on function public.save_site_links(jsonb) from public, anon;
grant execute on function public.save_site_links(jsonb) to authenticated;

commit;
