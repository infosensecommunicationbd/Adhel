-- Removes an order outright. Only a cancelled order can go — cancellation has
-- already released or returned its stock, so deletion is stock-neutral — and
-- an order with a recorded return keeps its audit trail and is refused.
-- Stock movements are immutable and deliberately survive; their reference_id
-- simply points at an order that no longer exists.
create function private.delete_staff_order(p_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_actor_id uuid := (select auth.uid());
  v_order public.orders%rowtype;
begin
  if v_actor_id is null
    or not private.has_any_role(array['admin'::public.app_role])
  then
    raise exception using
      errcode = '42501',
      message = 'Only an administrator can delete orders';
  end if;

  select *
  into v_order
  from public.orders
  where id = p_order_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'Order was not found';
  end if;

  if v_order.status <> 'cancelled' then
    raise exception using
      errcode = '55000',
      message = 'Cancel the order first — only a cancelled order can be deleted';
  end if;

  if exists (select 1 from public.returns where order_id = p_order_id) then
    raise exception using
      errcode = '55000',
      message = 'The order has a recorded return and cannot be deleted';
  end if;

  delete from public.inventory_reservations where order_id = p_order_id;
  delete from public.payment_intents where order_id = p_order_id;
  -- order_items and order_status_events cascade with the order row.
  delete from public.orders where id = p_order_id;

  return jsonb_build_object(
    'order_id', v_order.id,
    'order_number', v_order.order_number,
    'deleted', true
  );
end;
$function$;

create function public.delete_staff_order(order_id uuid)
returns jsonb
language sql
set search_path to ''
as $function$
  select private.delete_staff_order(order_id);
$function$;

revoke execute on function private.delete_staff_order(uuid) from public;
revoke execute on function public.delete_staff_order(uuid) from public;
grant execute on function private.delete_staff_order(uuid) to authenticated;
grant execute on function public.delete_staff_order(uuid) to authenticated, service_role;
