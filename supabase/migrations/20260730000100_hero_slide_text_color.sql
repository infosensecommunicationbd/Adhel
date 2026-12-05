begin;

-- Per-slide text colour.
--
-- The hero heading and description were styled white unconditionally, which
-- only reads against dark artwork. A banner shot on a white background leaves
-- the copy invisible, and the only workaround was to crank overlay_opacity
-- until the artwork was dark enough, which defeats the point of light artwork.
--
-- This is a slide column rather than a banner setting because the slider can
-- mix light and dark artwork, and the correct colour is a property of the
-- image behind the text, not of the banner as a whole.
--
-- 'light' matches the previous hard-coded behaviour, so existing slides keep
-- rendering exactly as before.
alter table public.hero_banner_slides
  add column if not exists text_color text not null default 'light'
    check (text_color in ('light', 'dark'));

-- hero_banner_config gains the column. Both the shopper read and the editor
-- read go through this one function, so they cannot drift apart.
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
            'text_color', entry.text_color,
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

-- The save path validates and persists the new key. An absent text_color
-- defaults to 'light' so an older client that does not send it still saves.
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

  if exists (
    select 1
    from jsonb_array_elements(p_slides) as slide
    where coalesce(slide.value ->> 'text_color', 'light')
      not in ('light', 'dark')
  ) then
    raise exception using
      errcode = '22023',
      message = 'Text colour must be light or dark';
  end if;

  select id into v_settings_id
  from public.hero_banner_settings
  limit 1;

  if v_settings_id is null then
    insert into public.hero_banner_settings
    default values
    returning id into v_settings_id;
  end if;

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
    text_color,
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
    coalesce(slide.value ->> 'text_color', 'light'),
    (slide.ordinality - 1)::integer,
    coalesce((slide.value ->> 'is_active')::boolean, true)
  from jsonb_array_elements(p_slides) with ordinality as slide(value, ordinality)
  on conflict (id) do update set
    image_url = excluded.image_url,
    image_path = excluded.image_path,
    heading = excluded.heading,
    description = excluded.description,
    text_position = excluded.text_position,
    text_color = excluded.text_color,
    sort_order = excluded.sort_order,
    is_active = excluded.is_active;

  return private.hero_banner_config(true);
end;
$$;

commit;
