-- An administrator's delete is unconditional. The previous version refused an
-- order with a recorded return outright, and any refusal from the ledger --
-- an archived product, a retired location, a balance that had drifted --
-- aborted the whole delete, leaving the owner with an order that could not
-- be removed by any route.
--
-- Stock is still put back through the ledger wherever the ledger accepts it,
-- with the same reversing entries as before. A reversal the ledger refuses is
-- skipped, recorded in the result under stock_reversals_skipped, and the
-- delete carries on. The ledger stays append-only: no movement is rewritten.
-- Return records for the order go with it; the stock those returns already
-- moved stays on the shelf, because that is where the goods are.
--
-- Rewritten from the installed body (pg_get_functiondef).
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
  v_returns integer := 0;
  v_skipped jsonb := '[]'::jsonb;
  v_reason text;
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

  -- Put the stock back with reversing entries before the order goes:
  -- handed-over goods return to the shelf, unshipped reservations release.
  -- Each reversal is its own subtransaction so one refusal cannot block the
  -- delete; what could not be reversed is reported, not hidden.
  for v_reservation in
    select * from public.inventory_reservations
    where order_id = p_order_id
    for update
  loop
    if v_reservation.fulfilled_quantity > 0 then
      begin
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
      exception when others then
        get stacked diagnostics v_reason = message_text;
        v_skipped := v_skipped || jsonb_build_object(
          'variant_id', v_reservation.variant_id,
          'location_id', v_reservation.location_id,
          'movement', 'return_in',
          'quantity', v_reservation.fulfilled_quantity,
          'reason', v_reason
        );
      end;
    end if;

    v_active := v_reservation.quantity
      - v_reservation.released_quantity
      - v_reservation.fulfilled_quantity;
    if v_active > 0 then
      begin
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
      exception when others then
        get stacked diagnostics v_reason = message_text;
        v_skipped := v_skipped || jsonb_build_object(
          'variant_id', v_reservation.variant_id,
          'location_id', v_reservation.location_id,
          'movement', 'reservation_release',
          'quantity', v_active,
          'reason', v_reason
        );
      end;
    end if;
  end loop;

  -- return_items cascade with the return row.
  delete from public.returns where order_id = p_order_id;
  get diagnostics v_returns = row_count;

  delete from public.inventory_reservations where order_id = p_order_id;
  delete from public.payment_intents where order_id = p_order_id;
  -- order_items and order_status_events cascade with the order row.
  delete from public.orders where id = p_order_id;

  return jsonb_build_object(
    'order_id', v_order.id,
    'order_number', v_order.order_number,
    'deleted', true,
    'returns_deleted', v_returns,
    'stock_reversals_skipped', v_skipped
  );
end;
$function$;
