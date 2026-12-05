begin;

-- Maintenance mode: one switch the owner flips from Settings > Maintenance.
--
-- While it is on, middleware.ts answers every shopper page with the
-- maintenance page (HTTP 503, so search engines keep the shop's listings and
-- come back later) and the trigger below refuses any order a shopper tries to
-- place from a tab that was already open. The staff portal, counter sales,
-- the AI connector and every /api route keep working: closing the shop to
-- customers must never lock staff out of running it.
--
-- The row is public-readable because the middleware reads it with the
-- publishable key before any session exists, exactly as delivery_settings is.
create table public.store_settings (
  id uuid primary key default extensions.gen_random_uuid(),
  maintenance_mode boolean not null default false,
  -- Shown on the maintenance page. Empty means the built-in wording.
  maintenance_message text not null default ''
    check (char_length(maintenance_message) <= 300),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- One row site-wide, the way delivery_settings and hero_banner_settings say
-- it: a unique index on a constant.
create unique index store_settings_singleton
  on public.store_settings ((true));

create trigger store_settings_set_updated_at
  before update on public.store_settings
  for each row execute function private.set_updated_at();

alter table public.store_settings enable row level security;

grant select on public.store_settings to anon, authenticated;
grant insert, update on public.store_settings to authenticated;

create policy store_settings_public_read
on public.store_settings for select
to anon, authenticated
using (true);

create policy store_settings_manager_write
on public.store_settings for all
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

-- The shop starts open.
insert into public.store_settings (maintenance_mode, maintenance_message)
values (false, '');

-- A browser tab that loaded the storefront before the switch was flipped
-- still holds the checkout code, so the page gate alone is not enough.
-- Staff (counter sales, the connector) are never refused.
create or replace function private.refuse_shopper_orders_in_maintenance()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if coalesce(
       (select s.maintenance_mode from public.store_settings s limit 1),
       false
     )
     and not private.is_staff()
  then
    raise exception using
      errcode = '55000',
      message = 'The shop is closed for maintenance right now. Please try again a little later.';
  end if;
  return new;
end;
$function$;

revoke all on function private.refuse_shopper_orders_in_maintenance()
  from public, anon, authenticated;

create trigger orders_refuse_shoppers_in_maintenance
  before insert on public.orders
  for each row execute function private.refuse_shopper_orders_in_maintenance();

commit;
