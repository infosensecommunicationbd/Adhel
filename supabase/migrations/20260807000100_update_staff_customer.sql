-- Staff can now edit a customer's contact details. Keyed by the stable row id
-- (not phone) so storefront accounts without a phone are editable too. The
-- shared walk-in identity stays read-only, and a phone move onto a number
-- another customer already uses is refused because phone is how counter sales
-- find people.
create function private.update_staff_customer(
  p_customer_id uuid,
  p_full_name text,
  p_phone text,
  p_email text,
  p_address_line_1 text,
  p_city text
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_actor_id uuid := (select auth.uid());
  v_name text := btrim(coalesce(p_full_name, ''));
  v_phone text := nullif(btrim(coalesce(p_phone, '')), '');
  v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_address text := btrim(coalesce(p_address_line_1, ''));
  v_city text := btrim(coalesce(p_city, ''));
  v_current_phone text;
begin
  if v_actor_id is null
    or not private.has_any_role(
      array['admin'::public.app_role, 'manager'::public.app_role]
    )
  then
    raise exception using
      errcode = '42501',
      message = 'Only an administrator or manager can edit customers';
  end if;

  if v_name = '' then
    raise exception using errcode = '22023', message = 'Customer name is required';
  end if;

  select phone
  into v_current_phone
  from public.customers
  where id = p_customer_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'Customer was not found';
  end if;

  if v_current_phone = 'walk-in' or v_phone = 'walk-in' then
    raise exception using
      errcode = '22023',
      message = 'The shared walk-in record cannot be edited';
  end if;

  if v_phone is not null
    and exists (
      select 1
      from public.customers
      where phone = v_phone
        and id <> p_customer_id
    )
  then
    raise exception using
      errcode = '23505',
      message = 'Another customer already uses this phone number';
  end if;

  update public.customers
  set
    full_name = v_name,
    phone = v_phone,
    email = v_email,
    updated_at = now()
  where id = p_customer_id;

  -- The default address follows the form when one is supplied; both halves
  -- blank leaves saved addresses untouched.
  if v_address <> '' and v_city <> '' then
    if exists (
      select 1
      from public.customer_addresses
      where customer_id = p_customer_id
        and is_default
    ) then
      update public.customer_addresses
      set
        recipient_name = v_name,
        phone = coalesce(v_phone, phone),
        address_line_1 = v_address,
        city = v_city
      where customer_id = p_customer_id
        and is_default;
    else
      insert into public.customer_addresses (
        customer_id,
        label,
        recipient_name,
        phone,
        address_line_1,
        city,
        is_default
      )
      values (
        p_customer_id,
        'Primary',
        v_name,
        coalesce(v_phone, ''),
        v_address,
        v_city,
        true
      );
    end if;
  end if;

  return jsonb_build_object(
    'customer_id', p_customer_id,
    'full_name', v_name,
    'phone', v_phone
  );
end;
$function$;

create function public.update_staff_customer(
  customer_id uuid,
  full_name text,
  phone text,
  email text,
  address_line_1 text,
  city text
)
returns jsonb
language sql
set search_path to ''
as $function$
  select private.update_staff_customer(
    customer_id,
    full_name,
    phone,
    email,
    address_line_1,
    city
  );
$function$;

revoke execute on function private.update_staff_customer(uuid, text, text, text, text, text) from public;
revoke execute on function public.update_staff_customer(uuid, text, text, text, text, text) from public;
grant execute on function private.update_staff_customer(uuid, text, text, text, text, text) to authenticated;
grant execute on function public.update_staff_customer(uuid, text, text, text, text, text) to authenticated, service_role;
