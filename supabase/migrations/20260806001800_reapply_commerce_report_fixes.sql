begin;

/* Migrations 012 and 014 were published before their COD-expiry and monthly
   accounting corrections were finalized. Supabase records applied migration
   versions and will not re-run edited historical files, so repeat the final
   function definitions and data repair under a new version. */

create or replace function public.place_order(
  items jsonb,
  customer_name text,
  email text,
  phone text,
  shipping_address jsonb,
  payment_method text,
  notes text,
  idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
  v_order_id uuid;
begin
  if payment_method is distinct from 'cash_on_delivery' then
    raise exception using
      errcode = '22023',
      message = 'Storefront checkout currently supports cash on delivery only';
  end if;

  if lower(btrim(coalesce(shipping_address ->> 'city', ''))) <> 'dhaka' then
    raise exception using
      errcode = '22023',
      message = 'Storefront delivery is currently available in Dhaka only';
  end if;

  v_result := private.place_order(
    items,
    customer_name,
    email,
    phone,
    shipping_address,
    payment_method,
    notes,
    idempotency_key
  );

  v_order_id := (v_result ->> 'order_id')::uuid;
  if v_order_id is null then
    raise exception using
      errcode = 'P0002',
      message = 'Checkout did not return an order';
  end if;

  update public.orders
  set reservation_expires_at = null
  where id = v_order_id;

  update public.inventory_reservations
  set expires_at = null
  where order_id = v_order_id
    and status in ('active', 'partially_fulfilled');

  v_result := jsonb_set(
    v_result,
    '{reservation_expires_at}',
    'null'::jsonb,
    true
  );

  update public.commerce_operations
  set result = v_result
  where id = (v_result ->> 'operation_id')::uuid
    and operation_type = 'place_order'
    and status = 'completed';

  return v_result;
end;
$$;

revoke all on function public.place_order(
  jsonb, text, text, text, jsonb, text, text, uuid
) from public, anon;
grant execute on function public.place_order(
  jsonb, text, text, text, jsonb, text, text, uuid
) to authenticated;

-- Clear deadlines already stored by the original private.place_order body.
-- Scope the repair to active storefront orders so staff POS reservation policy
-- and terminal history remain untouched.
update public.orders o
set reservation_expires_at = null
where o.order_source = 'storefront'
  and o.status not in ('cancelled', 'refunded')
  and exists (
    select 1
    from public.payment_intents pi
    where pi.order_id = o.id
      and pi.provider = 'cash_on_delivery'
  );

update public.inventory_reservations reservation
set expires_at = null
where reservation.status in ('active', 'partially_fulfilled')
  and exists (
    select 1
    from public.orders o
    join public.payment_intents pi on pi.order_id = o.id
    where o.id = reservation.order_id
      and o.order_source = 'storefront'
      and o.status not in ('cancelled', 'refunded')
      and pi.provider = 'cash_on_delivery'
  );

update public.commerce_operations operation
set result = jsonb_set(
  operation.result,
  '{reservation_expires_at}',
  'null'::jsonb,
  true
)
where operation.operation_type = 'place_order'
  and operation.status = 'completed'
  and exists (
    select 1
    from public.payment_intents pi
    where pi.order_id::text = operation.result ->> 'order_id'
      and pi.provider = 'cash_on_delivery'
  );

create or replace function private.expire_abandoned_customer_orders(
  p_limit integer default 100
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 100), 1), 500);
  v_order record;
  v_reservation record;
  v_balance public.inventory_balances%rowtype;
  v_operation_id uuid;
  v_movement_id uuid;
  v_actor_id uuid;
  v_idempotency_key uuid;
  v_remaining numeric(14, 3);
  v_previous_available numeric(14, 3);
  v_expired_orders integer := 0;
  v_released_reservations integer := 0;
  v_order_ids jsonb := '[]'::jsonb;
begin
  for v_order in
    select
      o.id,
      o.order_number,
      c.user_id as customer_user_id
    from public.orders o
    join public.customers c on c.id = o.customer_id
    where o.order_source = 'storefront'
      and o.status = 'pending_payment'
      and o.reservation_expires_at is not null
      and o.reservation_expires_at <= now()
      and exists (
        select 1
        from public.payment_intents expirable_intent
        where expirable_intent.order_id = o.id
          and expirable_intent.provider in ('bkash', 'nagad', 'card')
          and expirable_intent.status in ('created', 'pending', 'failed', 'cancelled')
      )
      and not exists (
        select 1
        from public.payment_intents pi
        where pi.order_id = o.id
          and (
            pi.provider = 'cash_on_delivery'
            or pi.status in ('authorized', 'paid', 'refunded')
          )
      )
      and not exists (
        select 1
        from public.order_items oi
        where oi.order_id = o.id
          and oi.fulfilled_quantity > 0
      )
      and not exists (
        select 1
        from public.inventory_reservations live_reservation
        where live_reservation.order_id = o.id
          and live_reservation.status in ('active', 'partially_fulfilled')
          and (
            live_reservation.quantity
            - live_reservation.released_quantity
            - live_reservation.fulfilled_quantity
          ) > 0
          and (
            live_reservation.expires_at is null
            or live_reservation.expires_at > now()
          )
      )
    order by o.reservation_expires_at, o.id
    for update of o skip locked
    limit v_limit
  loop
    -- Serialize provider-state changes with expiration. A payment integration
    -- must not be able to authorize a payment between the candidate check and
    -- cancellation of its order.
    perform 1
    from public.payment_intents pi
    where pi.order_id = v_order.id
    for update;

    if exists (
      select 1
      from public.payment_intents pi
      where pi.order_id = v_order.id
        and (
          pi.provider = 'cash_on_delivery'
          or pi.status in ('authorized', 'paid', 'refunded')
        )
    ) then
      continue;
    end if;

    if not exists (
      select 1
      from public.payment_intents expirable_intent
      where expirable_intent.order_id = v_order.id
        and expirable_intent.provider in ('bkash', 'nagad', 'card')
        and expirable_intent.status in ('created', 'pending', 'failed', 'cancelled')
    ) then
      continue;
    end if;

    v_actor_id := v_order.customer_user_id;
    if v_actor_id is null then
      select p.id
      into v_actor_id
      from public.profiles p
      where p.is_active
        and p.role in ('admin', 'manager')
      order by case when p.role = 'admin' then 0 else 1 end, p.created_at
      limit 1;
    end if;

    if v_actor_id is null then
      raise exception using
        errcode = '23503',
        message = format(
          'Expired order %s has no customer or staff profile for its inventory audit',
          v_order.order_number
        );
    end if;

    for v_reservation in
      select r.*
      from public.inventory_reservations r
      where r.order_id = v_order.id
        and r.status in ('active', 'partially_fulfilled')
        and r.expires_at is not null
        and r.expires_at <= now()
      order by r.id
      for update
    loop
      v_remaining := (
        v_reservation.quantity
        - v_reservation.released_quantity
        - v_reservation.fulfilled_quantity
      );

      if v_remaining <= 0 then
        continue;
      end if;

      select *
      into v_balance
      from public.inventory_balances ib
      where ib.variant_id = v_reservation.variant_id
        and ib.location_id = v_reservation.location_id
      for update;

      if not found or v_balance.reserved < v_remaining then
        raise exception using
          errcode = '23514',
          message = format(
            'Reservation %s cannot expire because its reserved balance is inconsistent',
            v_reservation.id
          );
      end if;

      v_idempotency_key := md5(
        'expire-reservation:' || v_reservation.id::text
      )::uuid;
      v_operation_id := extensions.gen_random_uuid();
      v_movement_id := extensions.gen_random_uuid();
      v_previous_available := (
        v_balance.on_hand - v_balance.reserved - v_balance.damaged
      );

      insert into public.inventory_operations (
        id,
        idempotency_key,
        actor_id,
        operation_type,
        request_hash,
        status,
        result,
        completed_at
      )
      values (
        v_operation_id,
        v_idempotency_key,
        v_actor_id,
        'reservation_release',
        encode(
          extensions.digest(
            convert_to(
              jsonb_build_object(
                'reservation_id', v_reservation.id,
                'quantity', v_remaining,
                'reason', 'reservation_expired'
              )::text,
              'UTF8'
            ),
            'sha256'
          ),
          'hex'
        ),
        'completed',
        jsonb_build_object(
          'reservation_id', v_reservation.id,
          'order_id', v_order.id,
          'released_quantity', v_remaining,
          'reason', 'reservation_expired'
        ),
        now()
      );

      update public.inventory_balances
      set
        reserved = reserved - v_remaining,
        version = version + 1,
        updated_at = now()
      where id = v_balance.id;

      insert into public.stock_movements (
        id,
        operation_id,
        variant_id,
        location_id,
        movement_type,
        quantity,
        on_hand_delta,
        reserved_delta,
        damaged_delta,
        in_transit_delta,
        previous_on_hand,
        new_on_hand,
        previous_reserved,
        new_reserved,
        previous_damaged,
        new_damaged,
        previous_in_transit,
        new_in_transit,
        previous_available,
        new_available,
        actor_id,
        reference_type,
        reference_id,
        note,
        idempotency_key
      )
      values (
        v_movement_id,
        v_operation_id,
        v_reservation.variant_id,
        v_reservation.location_id,
        'reservation_release',
        -v_remaining,
        0,
        -v_remaining,
        0,
        0,
        v_balance.on_hand,
        v_balance.on_hand,
        v_balance.reserved,
        v_balance.reserved - v_remaining,
        v_balance.damaged,
        v_balance.damaged,
        v_balance.in_transit,
        v_balance.in_transit,
        v_previous_available,
        v_previous_available + v_remaining,
        v_actor_id,
        'order_expiration',
        v_order.id,
        'Expired storefront reservation released automatically',
        v_idempotency_key
      );

      update public.inventory_reservations
      set
        released_quantity = released_quantity + v_remaining,
        status = 'expired'
      where id = v_reservation.id;

      update public.order_items
      set reserved_quantity = reserved_quantity - v_remaining
      where id = v_reservation.order_item_id;

      v_released_reservations := v_released_reservations + 1;
    end loop;

    update public.orders
    set status = 'cancelled'
    where id = v_order.id;

    update public.payment_intents
    set status = 'cancelled'
    where order_id = v_order.id
      and status in ('created', 'pending');

    insert into public.order_status_events (order_id, status, note, actor_id)
    values (
      v_order.id,
      'cancelled',
      'Reservation expired before payment or processing',
      null
    );

    insert into public.audit_events (
      actor_id,
      event_type,
      entity_type,
      entity_id,
      previous_data,
      new_data,
      metadata
    )
    values (
      null,
      'storefront_order_expired',
      'order',
      v_order.id,
      jsonb_build_object('status', 'pending_payment'),
      jsonb_build_object('status', 'cancelled'),
      jsonb_build_object(
        'order_number', v_order.order_number,
        'automated', true
      )
    );

    v_expired_orders := v_expired_orders + 1;
    v_order_ids := v_order_ids || jsonb_build_array(v_order.id);
  end loop;

  return jsonb_build_object(
    'expired_orders', v_expired_orders,
    'released_reservations', v_released_reservations,
    'order_ids', v_order_ids
  );
end;
$$;

revoke all on function private.expire_abandoned_customer_orders(integer)
from public, anon, authenticated;
grant execute on function private.expire_abandoned_customer_orders(integer)
to service_role;

create or replace function private.get_monthly_report()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  if not private.is_staff() then
    raise exception using errcode = '42501', message = 'A staff role is required';
  end if;

  with order_item_totals as (
    select
      oi.order_id,
      sum(oi.quantity * oi.unit_cost) as cogs,
      sum(oi.quantity) as units_sold
    from public.order_items oi
    group by oi.order_id
  ),
  order_months as (
    select
      date_trunc(
        'month',
        o.created_at at time zone 'Asia/Dhaka'
      ) as month,
      count(*) as orders,
      sum(o.total) as revenue,
      sum(item_totals.cogs) as cogs,
      sum(item_totals.units_sold) as units_sold
    from public.orders o
    join order_item_totals item_totals on item_totals.order_id = o.id
    where o.status in (
      'paid',
      'processing',
      'partially_fulfilled',
      'fulfilled'
    )
    group by date_trunc(
      'month',
      o.created_at at time zone 'Asia/Dhaka'
    )
  ),
  purchase_months as (
    select
      date_trunc(
        'month',
        receipt.received_at at time zone 'Asia/Dhaka'
      ) as month,
      sum(receipt_item.quantity_received * receipt_item.unit_cost) as purchases
    from public.purchase_order_receipts receipt
    join public.purchase_order_receipt_items receipt_item
      on receipt_item.receipt_id = receipt.id
    where receipt_item.quantity_received > 0
    group by date_trunc(
      'month',
      receipt.received_at at time zone 'Asia/Dhaka'
    )
  )
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'month', to_char(months.month, 'YYYY-MM'),
        'orders', coalesce(order_months.orders, 0),
        'revenue', coalesce(order_months.revenue, 0),
        'cogs', coalesce(order_months.cogs, 0),
        'profit',
          coalesce(order_months.revenue, 0)
          - coalesce(order_months.cogs, 0),
        'units_sold', coalesce(order_months.units_sold, 0),
        'purchases', coalesce(purchase_months.purchases, 0)
      )
      order by months.month desc
    ),
    '[]'::jsonb
  )
  into v_result
  from (
    select month from order_months
    union
    select month from purchase_months
  ) months
  left join order_months on order_months.month = months.month
  left join purchase_months on purchase_months.month = months.month;

  return v_result;
end;
$$;

revoke all on function private.get_monthly_report() from public, anon;
grant execute on function private.get_monthly_report() to authenticated;

commit;
