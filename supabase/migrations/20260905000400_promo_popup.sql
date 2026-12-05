begin;

-- The promotional pop-up.
--
-- A picture-only offer that opens in the middle of the homepage when a
-- shopper arrives: two or three slides that change on their own, a close
-- button, and nothing else. Staff set the pictures, a start, and an end from
-- the portal, and the storefront stops showing it the moment the end passes —
-- the schedule is checked on every read, so nothing has to be switched off by
-- hand.
--
-- One jsonb document, the way homepage_content is kept: the pop-up is edited
-- and published behind a single Save, and its shape is owned by
-- lib/supabase/promo-popup.ts, which fills any missing key from the defaults.
-- The database checks the envelope; the application checks the fields.
create table public.promo_popup (
  id uuid primary key default extensions.gen_random_uuid(),
  content jsonb not null default '{}'::jsonb
    check (jsonb_typeof(content) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- At most one row, the same way hero_banner_settings is kept to one.
create unique index promo_popup_singleton
  on public.promo_popup ((true));

create trigger promo_popup_set_updated_at
  before update on public.promo_popup
  for each row execute function private.set_updated_at();

alter table public.promo_popup enable row level security;

grant select on public.promo_popup to anon, authenticated;
grant insert, update on public.promo_popup to authenticated;

create policy promo_popup_public_read
on public.promo_popup for select
to anon, authenticated
using (true);

create policy promo_popup_manager_write
on public.promo_popup for all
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

-- Read. An empty object is the floor: the application maps it to a switched
-- off pop-up, so a shop that never saved one shows nothing.
create or replace function private.get_promo_popup()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select content from public.promo_popup limit 1),
    '{}'::jsonb
  );
$$;

-- Definer rather than invoker, for the reason given on the hero banner
-- wrappers: anon and authenticated hold no usage on schema private, so an
-- invoker wrapper could not reach the function it delegates to.
create or replace function public.get_promo_popup()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select private.get_promo_popup();
$$;

-- Write. Replaces the whole document in one statement so a shopper never
-- loads half an edit. The envelope is checked here — an object, slides a
-- list, within a size three pictures' worth of addresses cannot reach — and
-- the fields inside are checked by the editor and the connector before they
-- get here, both through validatePromoPopup.
create or replace function private.save_promo_popup(p_content jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid := (select auth.uid());
  v_role public.app_role;
begin
  select role into v_role
  from public.profiles
  where id = v_actor_id
    and is_active;

  if v_role is null or v_role not in ('admin', 'manager') then
    raise exception using
      errcode = '42501',
      message = 'Only an administrator or manager can edit the pop-up offer';
  end if;

  if p_content is null or jsonb_typeof(p_content) <> 'object' then
    raise exception using
      errcode = '22023',
      message = 'Pop-up content must be an object';
  end if;

  if p_content ? 'slides' and jsonb_typeof(p_content -> 'slides') <> 'array' then
    raise exception using
      errcode = '22023',
      message = 'Pop-up slides must be a list';
  end if;

  if pg_column_size(p_content) > 16384 then
    raise exception using
      errcode = '22023',
      message = 'Pop-up content is too large to save';
  end if;

  if exists (select 1 from public.promo_popup) then
    update public.promo_popup set content = p_content;
  else
    insert into public.promo_popup (content) values (p_content);
  end if;

  return private.get_promo_popup();
end;
$$;

create or replace function public.save_promo_popup(content jsonb)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select private.save_promo_popup(content);
$$;

revoke all on function private.get_promo_popup() from public;

-- The storefront reads the pop-up before a shopper session exists, so the
-- public wrapper is reachable by anon exactly like get_homepage_content.
revoke all on function public.get_promo_popup() from public;
grant execute on function public.get_promo_popup() to anon, authenticated;

revoke all on function private.save_promo_popup(jsonb) from public, anon;
grant execute on function private.save_promo_popup(jsonb) to authenticated;

revoke all on function public.save_promo_popup(jsonb) from public, anon;
grant execute on function public.save_promo_popup(jsonb) to authenticated;

-- Pop-up pictures share the hero-banners bucket under their own prefix
-- (popup/): same size ceiling, same MIME allow-list, and staff already hold
-- write access to it. The bucket policies are prefix-agnostic.

commit;
