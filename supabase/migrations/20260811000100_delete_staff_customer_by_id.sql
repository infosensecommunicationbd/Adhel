-- Delete a customer by their stable row id rather than by phone, matching
-- update_staff_customer (migration 20260807000100). Phone was never a workable
-- key here: a storefront account or an imported contact can have none, which
-- left those records permanently undeletable, and a phone-keyed delete removes
-- every row carrying that number instead of the one the staff member picked.
--
-- The guards are unchanged: only an administrator or manager may delete, the
-- shared walk-in identity stays, and a customer with orders on record is
-- refused so the sales history keeps its counterparty. Addresses cascade.
create function private.delete_staff_customer_by_id(p_customer_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_actor_id uuid := (select auth.uid());
  v_phone text;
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

  select phone, full_name
  into v_phone, v_name
  from public.customers
  where id = p_customer_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'Customer was not found';
  end if;

  if v_phone = 'walk-in' then
    raise exception using
      errcode = '22023',
      message = 'The shared walk-in record cannot be deleted';
  end if;

  if exists (select 1 from public.orders where customer_id = p_customer_id) then
    raise exception using
      errcode = '55000',
      message = 'The customer has orders on record — delete their orders first, or keep the record';
  end if;

  delete from public.customers where id = p_customer_id;

  return jsonb_build_object(
    'deleted', true,
    'name', coalesce(nullif(btrim(coalesce(v_name, '')), ''), v_phone, 'Customer')
  );
end;
$function$;

create function public.delete_staff_customer_by_id(customer_id uuid)
returns jsonb
language sql
set search_path to ''
as $function$
  select private.delete_staff_customer_by_id(customer_id);
$function$;

revoke execute on function private.delete_staff_customer_by_id(uuid) from public;
revoke execute on function public.delete_staff_customer_by_id(uuid) from public;
revoke execute on function private.delete_staff_customer_by_id(uuid) from anon;
revoke execute on function public.delete_staff_customer_by_id(uuid) from anon;
grant execute on function private.delete_staff_customer_by_id(uuid) to authenticated;
grant execute on function public.delete_staff_customer_by_id(uuid) to authenticated, service_role;
