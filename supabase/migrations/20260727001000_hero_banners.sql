begin;

-- Hero banner content.
--
-- The homepage hero was hardcoded JSX, so every wording or artwork change
-- needed a deploy. These two tables move the whole banner into the database
-- and the admin panel edits it directly.
--
-- The call-to-action button lives in the settings row rather than on a slide:
-- one button is shared by every slide, by design.
create table public.hero_banner_settings (
  id uuid primary key default extensions.gen_random_uuid(),
  button_text text not null default 'Shop now',
  button_url text not null default '#shop',
  height_desktop integer not null default 560
    check (height_desktop between 200 and 1200),
  height_tablet integer not null default 460
    check (height_tablet between 200 and 1200),
  height_mobile integer not null default 380
    check (height_mobile between 200 and 1200),
  overlay_enabled boolean not null default true,
  overlay_color text not null default '#0f0f0f'
    check (overlay_color ~ '^#[0-9a-fA-F]{6}$'),
  overlay_opacity integer not null default 35
    check (overlay_opacity between 0 and 100),
  autoplay_enabled boolean not null default true,
  autoplay_interval_ms integer not null default 6000
    check (autoplay_interval_ms between 1000 and 30000),
  transition_duration_ms integer not null default 600
    check (transition_duration_ms between 100 and 3000),
  infinite_loop boolean not null default true,
  pause_on_hover boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- One banner configuration exists site-wide. Indexing a constant is the
-- narrowest way to say "at most one row" without inventing a discriminator
-- column the application would then have to carry.
create unique index hero_banner_settings_singleton
  on public.hero_banner_settings ((true));

-- image_path is the storage object key behind image_url. Uploaded artwork
-- needs it so deleting a slide can also delete the file; a slide pointing at
-- an externally hosted image leaves it null and nothing is ever removed.
--
-- text_position is a check constraint rather than an enum because
-- 20260727000100_extensions_and_types.sql is this project's type registry and
-- a type declared from a later migration would not be found there.
create table public.hero_banner_slides (
  id uuid primary key default extensions.gen_random_uuid(),
  image_url text not null,
  image_path text,
  heading text not null,
  description text not null default '',
  text_position text not null default 'center'
    check (text_position in ('left', 'center', 'right')),
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- sort_order is deliberately not unique: reordering swaps two rows in one
-- statement, and a non-deferred unique index would abort it midway.
create index hero_banner_slides_sort
  on public.hero_banner_slides (sort_order, created_at);

create trigger hero_banner_settings_set_updated_at
  before update on public.hero_banner_settings
  for each row execute function private.set_updated_at();

create trigger hero_banner_slides_set_updated_at
  before update on public.hero_banner_slides
  for each row execute function private.set_updated_at();

alter table public.hero_banner_settings enable row level security;
alter table public.hero_banner_slides enable row level security;

grant select on public.hero_banner_settings to anon, authenticated;
grant select on public.hero_banner_slides to anon, authenticated;
grant insert, update, delete on public.hero_banner_settings to authenticated;
grant insert, update, delete on public.hero_banner_slides to authenticated;

create policy hero_banner_settings_public_read
on public.hero_banner_settings for select
to anon, authenticated
using (true);

create policy hero_banner_settings_manager_write
on public.hero_banner_settings for all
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

-- Staff read hidden slides too: the admin panel selects these tables directly
-- so it can show a switched-off slide, while a shopper only ever sees active
-- ones.
create policy hero_banner_slides_public_read
on public.hero_banner_slides for select
to anon, authenticated
using (is_active or (select private.is_staff()));

create policy hero_banner_slides_manager_write
on public.hero_banner_slides for all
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

-- Banner read.
--
-- Settings and slides arrive together because the hero is server-rendered
-- above the fold and should cost one round trip, not two. p_include_hidden is
-- what separates the shopper's view from the editor's.
create or replace function private.hero_banner_config(p_include_hidden boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'settings', (
      select jsonb_build_object(
        'button_text', s.button_text,
        'button_url', s.button_url,
        'height_desktop', s.height_desktop,
        'height_tablet', s.height_tablet,
        'height_mobile', s.height_mobile,
        'overlay_enabled', s.overlay_enabled,
        'overlay_color', s.overlay_color,
        'overlay_opacity', s.overlay_opacity,
        'autoplay_enabled', s.autoplay_enabled,
        'autoplay_interval_ms', s.autoplay_interval_ms,
        'transition_duration_ms', s.transition_duration_ms,
        'infinite_loop', s.infinite_loop,
        'pause_on_hover', s.pause_on_hover
      )
      from public.hero_banner_settings s
      limit 1
    ),
    'slides', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'id', entry.id,
            'image_url', entry.image_url,
            'image_path', entry.image_path,
            'heading', entry.heading,
            'description', entry.description,
            'text_position', entry.text_position,
            'sort_order', entry.sort_order,
            'is_active', entry.is_active
          )
          order by entry.sort_order, entry.created_at
        )
        from public.hero_banner_slides entry
        where p_include_hidden or entry.is_active
      ),
      '[]'::jsonb
    )
  );
$$;

create or replace function private.get_hero_banner_config()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select private.hero_banner_config(false);
$$;

-- The public wrappers are definer rather than invoker.
--
-- Migration 20260727000100 revokes usage on schema private from anon and
-- authenticated, so a wrapper that ran as its caller could not reach the
-- function it delegates to and every call would fail on schema permission.
-- Running as the owner is what makes the delegation legal; the security of the
-- pair is unchanged, because the private function still decides what a caller
-- may see and still checks the caller's role through auth.uid(), which reads
-- the request's claims and is unaffected by the definer switch.
create or replace function public.get_hero_banner_config()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select private.get_hero_banner_config();
$$;

-- Banner write.
--
-- The admin edits the whole banner behind a single Save button, so this
-- replaces the entire slide set in one transaction. Saving slide by slide from
-- the client would let a shopper load a half-updated banner.
--
-- sort_order comes from the payload's array position, never from the client,
-- which keeps the order gap-free no matter how the editor reordered it.
create or replace function private.save_hero_banner_config(
  p_settings jsonb,
  p_slides jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid := (select auth.uid());
  v_role public.app_role;
  v_settings_id uuid;
  v_keep uuid[];
begin
  select role into v_role
  from public.profiles
  where id = v_actor_id
    and is_active;

  if v_role is null or v_role not in ('admin', 'manager') then
    raise exception using
      errcode = '42501',
      message = 'Only an administrator or manager can edit the hero banner';
  end if;

  if p_settings is null or jsonb_typeof(p_settings) <> 'object' then
    raise exception using
      errcode = '22023',
      message = 'Hero banner settings are required';
  end if;

  if p_slides is null or jsonb_typeof(p_slides) <> 'array' then
    raise exception using
      errcode = '22023',
      message = 'Hero banner slides must be a list';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_slides) as slide
    where btrim(coalesce(slide.value ->> 'heading', '')) = ''
       or btrim(coalesce(slide.value ->> 'image_url', '')) = ''
  ) then
    raise exception using
      errcode = '22023',
      message = 'Every slide needs a background image and a heading';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_slides) as slide
    where coalesce(slide.value ->> 'text_position', 'center')
      not in ('left', 'center', 'right')
  ) then
    raise exception using
      errcode = '22023',
      message = 'Text position must be left, center, or right';
  end if;

  select id into v_settings_id
  from public.hero_banner_settings
  limit 1;

  if v_settings_id is null then
    insert into public.hero_banner_settings
    default values
    returning id into v_settings_id;
  end if;

  -- Every key is optional: an absent one keeps the stored value, so a partial
  -- payload can never blank a setting the editor did not touch.
  update public.hero_banner_settings set
    button_text = coalesce(p_settings ->> 'button_text', button_text),
    button_url = coalesce(p_settings ->> 'button_url', button_url),
    height_desktop = coalesce(
      (p_settings ->> 'height_desktop')::integer, height_desktop
    ),
    height_tablet = coalesce(
      (p_settings ->> 'height_tablet')::integer, height_tablet
    ),
    height_mobile = coalesce(
      (p_settings ->> 'height_mobile')::integer, height_mobile
    ),
    overlay_enabled = coalesce(
      (p_settings ->> 'overlay_enabled')::boolean, overlay_enabled
    ),
    overlay_color = coalesce(p_settings ->> 'overlay_color', overlay_color),
    overlay_opacity = coalesce(
      (p_settings ->> 'overlay_opacity')::integer, overlay_opacity
    ),
    autoplay_enabled = coalesce(
      (p_settings ->> 'autoplay_enabled')::boolean, autoplay_enabled
    ),
    autoplay_interval_ms = coalesce(
      (p_settings ->> 'autoplay_interval_ms')::integer, autoplay_interval_ms
    ),
    transition_duration_ms = coalesce(
      (p_settings ->> 'transition_duration_ms')::integer, transition_duration_ms
    ),
    infinite_loop = coalesce(
      (p_settings ->> 'infinite_loop')::boolean, infinite_loop
    ),
    pause_on_hover = coalesce(
      (p_settings ->> 'pause_on_hover')::boolean, pause_on_hover
    )
  where id = v_settings_id;

  select coalesce(array_agg((slide.value ->> 'id')::uuid), array[]::uuid[])
    into v_keep
  from jsonb_array_elements(p_slides) as slide
  where slide.value ->> 'id' is not null;

  delete from public.hero_banner_slides
  where not (id = any(v_keep));

  insert into public.hero_banner_slides (
    id,
    image_url,
    image_path,
    heading,
    description,
    text_position,
    sort_order,
    is_active
  )
  select
    coalesce((slide.value ->> 'id')::uuid, extensions.gen_random_uuid()),
    btrim(slide.value ->> 'image_url'),
    nullif(btrim(coalesce(slide.value ->> 'image_path', '')), ''),
    btrim(slide.value ->> 'heading'),
    btrim(coalesce(slide.value ->> 'description', '')),
    coalesce(slide.value ->> 'text_position', 'center'),
    (slide.ordinality - 1)::integer,
    coalesce((slide.value ->> 'is_active')::boolean, true)
  from jsonb_array_elements(p_slides) with ordinality as slide(value, ordinality)
  on conflict (id) do update set
    image_url = excluded.image_url,
    image_path = excluded.image_path,
    heading = excluded.heading,
    description = excluded.description,
    text_position = excluded.text_position,
    sort_order = excluded.sort_order,
    is_active = excluded.is_active;

  return private.hero_banner_config(true);
end;
$$;

create or replace function public.save_hero_banner_config(
  settings jsonb,
  slides jsonb
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select private.save_hero_banner_config(settings, slides);
$$;

revoke all on function private.hero_banner_config(boolean) from public;

revoke all on function private.get_hero_banner_config() from public;

-- The storefront reads the banner before a shopper session exists, so the
-- public wrapper is reachable by anon exactly like get_storefront_catalog.
revoke all on function public.get_hero_banner_config() from public;
grant execute on function public.get_hero_banner_config() to anon, authenticated;

revoke all on function private.save_hero_banner_config(jsonb, jsonb)
  from public, anon;

grant execute on function private.save_hero_banner_config(jsonb, jsonb)
  to authenticated;

revoke all on function public.save_hero_banner_config(jsonb, jsonb)
  from public, anon;

grant execute on function public.save_hero_banner_config(jsonb, jsonb)
  to authenticated;

-- Banner art gets its own bucket rather than sharing product-images: hero
-- artwork is full-bleed and runs past that bucket's 5 MB ceiling, and deleting
-- a slide hard-deletes its file, which must never happen to a product image an
-- order still refers to.
insert into storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
values (
  'hero-banners',
  'hero-banners',
  true,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy hero_banners_storage_public_read
on storage.objects for select
to anon, authenticated
using (bucket_id = 'hero-banners');

create policy hero_banners_storage_manager_insert
on storage.objects for insert
to authenticated
with check (
  bucket_id = 'hero-banners'
  and (select private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ))
);

create policy hero_banners_storage_manager_update
on storage.objects for update
to authenticated
using (
  bucket_id = 'hero-banners'
  and (select private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ))
)
with check (
  bucket_id = 'hero-banners'
  and (select private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ))
);

create policy hero_banners_storage_manager_delete
on storage.objects for delete
to authenticated
using (
  bucket_id = 'hero-banners'
  and (select private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ))
);

-- Realtime delivery for banner edits, so a save in the admin reaches an open
-- storefront tab. Full replica identity is required for the same reason it is
-- on the catalog tables: without it the anon RLS re-check on an update has too
-- little of the row and the event is dropped.
alter table public.hero_banner_settings replica identity full;
alter table public.hero_banner_slides replica identity full;

do $$
declare
  banner_table text;
begin
  foreach banner_table in array array[
    'hero_banner_settings',
    'hero_banner_slides'
  ]
  loop
    if not exists (
      select 1
      from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = banner_table
    ) then
      execute format(
        'alter publication supabase_realtime add table public.%I',
        banner_table
      );
    end if;
  end loop;
end;
$$;

commit;
