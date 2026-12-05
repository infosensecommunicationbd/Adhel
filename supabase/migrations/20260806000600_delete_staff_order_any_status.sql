-- Deleting an order no longer requires cancelling it first. The function
-- unwinds the stock itself with reversing ledger entries — unshipped
-- reservations are released, handed-over goods return to the shelf — then
-- removes the order record. Orders with recorded returns still refuse, and
-- the stock ledger is only appended to, never rewritten.
create or replace function private.delete_staff_order(p_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_actor_id uuid := (select auth.uid());
  v_order public.orders%rowtype;
  v_reservation public.inventory_reservations%rowtype;
  v_active numeric;
begin
  if v_actor_id is null
    or not private.has_any_role(array['admin'::public.app_role])
  then
    raise exception using
      errcode = '42501',
      message = 'Only an administrator can delete orders';
  end if;

  select * into v_order
  from public.orders
  where id = p_order_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'Order was not found';
  end if;

  if exists (select 1 from public.returns where order_id = p_order_id) then
    raise exception using
      errcode = '55000',
      message = 'The order has a recorded return and cannot be deleted';
  end if;

  -- Put the stock back with reversing entries before the order goes:
  -- handed-over goods return to the shelf, unshipped reservations release.
  for v_reservation in
    select * from public.inventory_reservations
    where order_id = p_order_id
    for update
  loop
    if v_reservation.fulfilled_quantity > 0 then
      perform private.apply_inventory_change(
        v_reservation.variant_id,
        v_reservation.location_id,
        'return_in',
        v_reservation.fulfilled_quantity,
        v_reservation.fulfilled_quantity,
        0, 0, 0,
        'order', p_order_id,
        'Order deleted — handed-over goods returned to shelf',
        extensions.gen_random_uuid(),
        false
      );
    end if;

    v_active := v_reservation.quantity
      - v_reservation.released_quantity
      - v_reservation.fulfilled_quantity;
    if v_active > 0 then
      perform private.apply_inventory_change(
        v_reservation.variant_id,
        v_reservation.location_id,
        'reservation_release',
        -v_active,
        0, -v_active, 0, 0,
        'order', p_order_id,
        'Order deleted — reservation released',
        extensions.gen_random_uuid(),
        false
      );
    end if;
  end loop;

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
