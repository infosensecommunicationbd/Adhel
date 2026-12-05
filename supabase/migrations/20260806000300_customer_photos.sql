begin;

-- Customer pictures. The portal's customer list is aggregated from orders by
-- display name, so photos are keyed by that name; the shared walk-in row
-- answers to the name "Walk-in". Two narrow staff-gated functions instead of
-- opening the customers table to direct writes.
alter table public.customers
  add column if not exists photo_url text;

comment on column public.customers.photo_url is
  'Public URL of the customer''s photo in the product-images bucket (customers/ prefix).';

create or replace function public.set_customer_photo(
  customer_name text,
  new_photo_url text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role public.app_role;
  v_updated integer;
begin
  select role into v_role
  from public.profiles
  where id = (select auth.uid())
    and is_active;

  if v_role is null or v_role not in ('admin', 'manager', 'staff') then
    raise exception using
      errcode = '42501',
      message = 'Staff access is required to set a customer photo';
  end if;

  if btrim(coalesce(customer_name, '')) = '' then
    raise exception using
      errcode = '22023',
      message = 'A customer name is required';
  end if;

  update public.customers
  set photo_url = nullif(btrim(coalesce(new_photo_url, '')), '')
  where full_name = btrim(customer_name)
     or (btrim(customer_name) = 'Walk-in' and phone = 'walk-in');

  get diagnostics v_updated = row_count;

  return jsonb_build_object('updated', v_updated);
end;
$$;

create or replace function public.get_customer_photos()
returns table (full_name text, phone text, photo_url text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role public.app_role;
begin
  select role into v_role
  from public.profiles
  where id = (select auth.uid())
    and is_active;

  if v_role is null or v_role not in ('admin', 'manager', 'staff') then
    raise exception using
      errcode = '42501',
      message = 'Staff access is required to read customer photos';
  end if;

  return query
  select
    coalesce(c.full_name, case when c.phone = 'walk-in' then 'Walk-in' end) as full_name,
    c.phone,
    c.photo_url
  from public.customers c
  where c.photo_url is not null;
end;
$$;

revoke all on function public.set_customer_photo(text, text) from public, anon;
grant execute on function public.set_customer_photo(text, text) to authenticated;

revoke all on function public.get_customer_photos() from public, anon;
grant execute on function public.get_customer_photos() to authenticated;

commit;
