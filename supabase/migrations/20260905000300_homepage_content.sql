begin;

-- Editable homepage blocks.
--
-- The ordering steps, the promise banner, the delivery offer banner, the
-- questions, and the contact band were hardcoded JSX, so every wording or
-- picture change needed a deploy. One jsonb document now holds all of them
-- and the staff portal edits it directly, the way the hero banner is edited.
--
-- One document rather than five tables: the blocks are edited and published
-- together behind a single Save, and their shape is owned by
-- lib/supabase/homepage-content.ts, which fills any missing key from the
-- built-in wording. The database checks the envelope; the application checks
-- the words.
create table public.homepage_content (
  id uuid primary key default extensions.gen_random_uuid(),
  content jsonb not null default '{}'::jsonb
    check (jsonb_typeof(content) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- At most one row, the same way hero_banner_settings is kept to one.
create unique index homepage_content_singleton
  on public.homepage_content ((true));

create trigger homepage_content_set_updated_at
  before update on public.homepage_content
  for each row execute function private.set_updated_at();

alter table public.homepage_content enable row level security;

grant select on public.homepage_content to anon, authenticated;
grant insert, update on public.homepage_content to authenticated;

create policy homepage_content_public_read
on public.homepage_content for select
to anon, authenticated
using (true);

create policy homepage_content_manager_write
on public.homepage_content for all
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
-- built-in wording, so a shop that never saved anything renders unchanged.
create or replace function private.get_homepage_content()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select content from public.homepage_content limit 1),
    '{}'::jsonb
  );
$$;

-- Definer rather than invoker, for the reason given on the hero banner
-- wrappers: anon and authenticated hold no usage on schema private, so an
-- invoker wrapper could not reach the function it delegates to.
create or replace function public.get_homepage_content()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select private.get_homepage_content();
$$;

-- Write. Replaces the whole document in one statement so a shopper never
-- loads half an edit. The envelope is checked here — an object, with each
-- known block an object, within a size a page of copy cannot reach — and the
-- fields inside are checked by the editor and the connector before they get
-- here, both through validateHomepageContent.
create or replace function private.save_homepage_content(p_content jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid := (select auth.uid());
  v_role public.app_role;
  v_block text;
begin
  select role into v_role
  from public.profiles
  where id = v_actor_id
    and is_active;

  if v_role is null or v_role not in ('admin', 'manager') then
    raise exception using
      errcode = '42501',
      message = 'Only an administrator or manager can edit the homepage content';
  end if;

  if p_content is null or jsonb_typeof(p_content) <> 'object' then
    raise exception using
      errcode = '22023',
      message = 'Homepage content must be an object';
  end if;

  foreach v_block in array array['steps', 'promise', 'offer', 'faq', 'contact']
  loop
    if p_content ? v_block and jsonb_typeof(p_content -> v_block) <> 'object' then
      raise exception using
        errcode = '22023',
        message = format('Homepage block "%s" must be an object', v_block);
    end if;
  end loop;

  if pg_column_size(p_content) > 65536 then
    raise exception using
      errcode = '22023',
      message = 'Homepage content is too large to save';
  end if;

  if exists (select 1 from public.homepage_content) then
    update public.homepage_content set content = p_content;
  else
    insert into public.homepage_content (content) values (p_content);
  end if;

  return private.get_homepage_content();
end;
$$;

create or replace function public.save_homepage_content(content jsonb)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select private.save_homepage_content(content);
$$;

revoke all on function private.get_homepage_content() from public;

-- The storefront reads the blocks before a shopper session exists, so the
-- public wrapper is reachable by anon exactly like get_hero_banner_config.
revoke all on function public.get_homepage_content() from public;
grant execute on function public.get_homepage_content() to anon, authenticated;

revoke all on function private.save_homepage_content(jsonb) from public, anon;
grant execute on function private.save_homepage_content(jsonb) to authenticated;

revoke all on function public.save_homepage_content(jsonb) from public, anon;
grant execute on function public.save_homepage_content(jsonb) to authenticated;

-- Pictures for these blocks share the hero-banners bucket under their own
-- prefix: same size ceiling, same MIME allow-list, and staff already hold
-- write access to it. The bucket policies are prefix-agnostic.

-- Realtime, so a save in the portal reaches an open storefront tab. Full
-- replica identity for the same reason it is set on the banner tables.
alter table public.homepage_content replica identity full;

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'homepage_content'
  ) then
    alter publication supabase_realtime add table public.homepage_content;
  end if;
end;
$$;

commit;
