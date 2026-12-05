-- Removes a customer record by phone. The shared walk-in identity is never
-- deletable, and neither is a customer with orders on record — their orders
-- must be deleted first (or the record kept). Addresses cascade with the row.
create function private.delete_staff_customer(p_phone text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_actor_id uuid := (select auth.uid());
  v_phone text := btrim(coalesce(p_phone, ''));
  v_ids uuid[];
  v_name text;
begin
  if v_actor_id is null
    or not private.has_any_role(
      array['admin'::public.app_role, 'manager'::public.app_role]
    )
  then
    raise exception using
      errcode = '42501',
      message = 'Only an administrator or manager can delete customers';
  end if;

  if v_phone = '' or v_phone = 'walk-in' then
    raise exception using
      errcode = '22023',
      message = 'The shared walk-in record cannot be deleted';
  end if;

  select coalesce(array_agg(id), array[]::uuid[]), max(full_name)
  into v_ids, v_name
  from public.customers
  where phone = v_phone;

  if coalesce(array_length(v_ids, 1), 0) = 0 then
    raise exception using errcode = 'P0002', message = 'Customer was not found';
  end if;

  if exists (select 1 from public.orders where customer_id = any(v_ids)) then
    raise exception using
      errcode = '55000',
      message = 'The customer has orders on record — delete their orders first, or keep the record';
  end if;

  delete from public.customers where id = any(v_ids);

  return jsonb_build_object(
    'deleted', true,
    'name', coalesce(v_name, v_phone)
  );
end;
$function$;

create function public.delete_staff_customer(phone text)
returns jsonb
language sql
set search_path to ''
as $function$
  select private.delete_staff_customer(phone);
$function$;

revoke execute on function private.delete_staff_customer(text) from public;
revoke execute on function public.delete_staff_customer(text) from public;
grant execute on function private.delete_staff_customer(text) to authenticated;
grant execute on function public.delete_staff_customer(text) to authenticated, service_role;
