-- The staff Orders screen gets a status dropdown, so corrections must be able
-- to move backwards too. Moves among pending_payment/paid/processing are
-- stock-neutral (reservations persist across them). fulfilled -> processing
-- reverses the fulfilment: goods come back on-hand and are re-reserved for
-- the order, through apply_inventory_change so the audit trail is complete.
create or replace function private.update_order_status(p_order_id uuid, p_status order_status, p_note text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_order public.orders%rowtype;
  v_reservation public.inventory_reservations%rowtype;
  v_remaining numeric;
begin
  if not private.is_staff() then
    raise exception using errcode = '42501', message = 'A staff role is required';
  end if;

  select *
  into v_order
  from public.orders
  where id = p_order_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'Order was not found';
  end if;

  if v_order.status = p_status then
    return jsonb_build_object(
      'order_id', v_order.id,
      'order_number', v_order.order_number,
      'status', v_order.status,
      'idempotent', true
    );
  end if;

  if p_status = 'cancelled' then
    return private.cancel_order(
      p_order_id,
      coalesce(nullif(btrim(coalesce(p_note, '')), ''), 'Cancelled by staff'),
      extensions.gen_random_uuid()
    );
  end if;

  if not (
    (v_order.status = 'pending_payment' and p_status in ('paid', 'processing'))
    or (v_order.status = 'paid' and p_status in ('processing', 'pending_payment'))
    or (v_order.status = 'processing' and p_status in ('fulfilled', 'paid', 'pending_payment'))
    or (v_order.status = 'partially_fulfilled' and p_status = 'fulfilled')
    or (v_order.status = 'fulfilled' and p_status = 'processing')
  ) then
    raise exception using errcode = '55000', message = 'The order status transition is not allowed';
  end if;

  if p_status = 'paid'
    and not private.has_any_role(
      array['admin'::public.app_role, 'manager'::public.app_role]
    )
  then
    raise exception using
      errcode = '42501',
      message = 'A manager role is required to confirm payment manually';
  end if;

  if v_order.status = 'fulfilled' and p_status = 'processing' then
    for v_reservation in
      select *
      from public.inventory_reservations
      where order_id = p_order_id
        and fulfilled_quantity > 0
      for update
    loop
      perform private.apply_inventory_change(
        v_reservation.variant_id,
        v_reservation.location_id,
        'return_in',
        v_reservation.fulfilled_quantity,
        v_reservation.fulfilled_quantity,
        v_reservation.fulfilled_quantity,
        0,
        0,
        'order',
        p_order_id,
        'Order reverted to preparing — stock re-reserved',
        extensions.gen_random_uuid(),
        false
      );

      update public.order_items
      set
        reserved_quantity = reserved_quantity + v_reservation.fulfilled_quantity,
        fulfilled_quantity = fulfilled_quantity - v_reservation.fulfilled_quantity
      where id = v_reservation.order_item_id;

      update public.inventory_reservations
      set fulfilled_quantity = 0, status = 'active'
      where id = v_reservation.id;
    end loop;
  end if;

  if p_status = 'fulfilled' then
    for v_reservation in
      select *
      from public.inventory_reservations
      where order_id = p_order_id
        and status in ('active', 'partially_fulfilled')
      for update
    loop
      v_remaining := (
        v_reservation.quantity
        - v_reservation.released_quantity
        - v_reservation.fulfilled_quantity
      );
      if v_remaining > 0 then
        perform private.fulfill_reservation(
          v_reservation.id,
          v_remaining,
          extensions.gen_random_uuid()
        );
      end if;
    end loop;

    update public.payment_intents
    set status = 'paid'
    where order_id = p_order_id
      and provider = 'cash_on_delivery'
      and status = 'pending';
  elsif p_status = 'paid' then
    update public.payment_intents
    set status = 'paid'
    where order_id = p_order_id
      and status in ('created', 'pending', 'authorized');
  end if;

  update public.orders
  set status = p_status
  where id = p_order_id;

  insert into public.order_status_events (order_id, status, note, actor_id)
  values (
    p_order_id,
    p_status,
    nullif(btrim(coalesce(p_note, '')), ''),
    (select auth.uid())
  );

  return jsonb_build_object(
    'order_id', v_order.id,
    'order_number', v_order.order_number,
    'status', p_status,
    'idempotent', false
  );
end;
$function$;
