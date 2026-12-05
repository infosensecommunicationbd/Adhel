begin;

-- Storefront availability must describe stock at the exact location checkout
-- reserves from. Keeping this choice in one helper prevents catalog and cart
-- reads from drifting away from the MAIN-first rule used by place_order and
-- create_staff_sale.
create or replace function private.default_fulfillment_location_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select l.id
  from public.inventory_locations l
  where l.is_active
  order by case when l.code = 'MAIN' then 0 else 1 end, l.created_at
  limit 1;
$$;

revoke all on function private.default_fulfillment_location_id()
from public, anon, authenticated;

create or replace function private.get_storefront_catalog()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'product_id', entry.product_id,
        'variant_id', entry.variant_id,
        'sku', entry.sku,
        'product_name', entry.product_name,
        'description', entry.description,
        'variant_name', entry.variant_name,
        'unit_name', entry.unit_name,
        'brand', entry.brand,
        'image_url', entry.image_url,
        'category_name', entry.category_name,
        'price', entry.price,
        'compare_at_price', entry.compare_at_price,
        'is_featured', entry.is_featured,
        'available', entry.available
      )
      order by entry.category_sort, entry.product_name, entry.variant_name
    ),
    '[]'::jsonb
  )
  from (
    select
      p.id as product_id,
      v.id as variant_id,
      v.sku,
      p.name as product_name,
      p.description,
      v.name as variant_name,
      v.unit_name,
      p.brand,
      p.image_url,
      c.name as category_name,
      coalesce(c.sort_order, 2147483647) as category_sort,
      v.price,
      v.compare_at_price,
      p.is_featured,
      coalesce(ib.available, 0) as available
    from public.product_variants v
    join public.products p on p.id = v.product_id
    left join public.categories c on c.id = p.category_id
    left join public.inventory_balances ib
      on ib.variant_id = v.id
     and ib.location_id = private.default_fulfillment_location_id()
    where p.status = 'active'
      and v.status = 'active'
  ) entry;
$$;

revoke all on function private.get_storefront_catalog()
from public, anon, authenticated;

create or replace function private.get_my_cart()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'cart_id', c.id,
    'currency', coalesce(c.currency, 'BDT'),
    'lines',
      coalesce(
        jsonb_agg(
          jsonb_build_object(
            'variant_id', v.id,
            'product_id', p.id,
            'name', p.name,
            'variant', v.name,
            'sku', v.sku,
            'quantity', ci.quantity,
            'price', v.price,
            'available', coalesce(ib.available, 0)
          )
          order by ci.created_at
        ) filter (where ci.id is not null),
        '[]'::jsonb
      )
  )
  from (
    select *
    from public.shopping_carts
    where user_id = (select auth.uid())
      and status = 'active'
    limit 1
  ) c
  left join public.shopping_cart_items ci on ci.cart_id = c.id
  left join public.product_variants v on v.id = ci.variant_id
  left join public.products p on p.id = v.product_id
  left join public.inventory_balances ib
    on ib.variant_id = v.id
   and ib.location_id = private.default_fulfillment_location_id()
  group by c.id, c.currency;
$$;

revoke all on function private.get_my_cart() from public, anon;
grant execute on function private.get_my_cart() to authenticated;

-- The storefront currently supports cash on delivery only. Make the public
-- checkout boundary authoritative, while leaving create_staff_sale and its
-- staff-only payment methods unchanged. SECURITY DEFINER lets this wrapper
-- delegate without exposing private.place_order directly to authenticated
-- database roles.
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

  /* Cash-on-delivery is an accepted order, not an abandoned online-payment
     attempt. Its stock stays reserved until staff fulfil or cancel it, so the
     20-minute provider-confirmation deadline created by the legacy function
     must be removed from both the order and its reservation rows. */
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

  /* Keep idempotent checkout retries byte-for-byte consistent with the first
     response rather than returning the legacy 20-minute timestamp later. */
  update public.commerce_operations
  set result = v_result
  where id = (v_result ->> 'operation_id')::uuid
    and operation_type = 'place_order'
    and status = 'completed';

  return v_result;
end;
$$;

revoke all on function private.place_order(
  jsonb, text, text, text, jsonb, text, text, uuid
) from public, anon, authenticated;

revoke all on function public.place_order(
  jsonb, text, text, text, jsonb, text, text, uuid
) from public, anon;
grant execute on function public.place_order(
  jsonb, text, text, text, jsonb, text, text, uuid
) to authenticated;

-- Keep historical COD operation results consistent with the repaired order
-- and reservation rows below, so an idempotent retry cannot return the legacy
-- provider-confirmation deadline.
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

-- Reservation primitives are implementation details. Complete order
-- operations remain available, but a shopper can no longer independently
-- release or move reserved stock while leaving the order active.
revoke all on function public.reserve_order_item(
  uuid, uuid, numeric, timestamptz, uuid
) from public, anon, authenticated;
revoke all on function public.release_reservation(
  uuid, numeric, text, uuid
) from public, anon, authenticated;
revoke all on function private.reserve_order_item(
  uuid, uuid, numeric, timestamptz, uuid
) from public, anon, authenticated;
revoke all on function private.release_reservation(
  uuid, numeric, text, uuid
) from public, anon, authenticated;

-- Orders need an explicit origin so an automated customer-checkout timeout
-- can never cancel a staff POS sale. Historical rows are backfilled from the
-- idempotent operation that created them; an unknown origin remains staff,
-- which is the safe non-expiring default.
alter table public.orders
  add column if not exists order_source text not null default 'staff';

do $$
begin
  if not exists (
    select 1
    from pg_catalog.pg_constraint
    where conrelid = 'public.orders'::regclass
      and conname = 'orders_order_source_check'
  ) then
    alter table public.orders
      add constraint orders_order_source_check
      check (order_source in ('storefront', 'staff'));
  end if;
end;
$$;

update public.orders o
set order_source = 'storefront'
where exists (
  select 1
  from public.commerce_operations operation
  where operation.operation_type = 'place_order'
    and operation.status = 'completed'
    and operation.result ->> 'order_id' = o.id::text
);

/* Repair COD orders created before this migration as well. Their accepted
   reservations must not continue carrying the legacy provider-confirmation
   deadline merely because the checkout happened before the wrapper above. */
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

create or replace function private.set_order_source()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.order_source := case
    when exists (
      select 1
      from public.profiles p
      where p.id = (select auth.uid())
        and p.role = 'customer'
        and p.is_active
    ) then 'storefront'
    else 'staff'
  end;
  return new;
end;
$$;

revoke all on function private.set_order_source()
from public, anon, authenticated;

drop trigger if exists orders_set_source on public.orders;
create trigger orders_set_source
  before insert on public.orders
  for each row execute function private.set_order_source();

create index if not exists orders_storefront_reservation_expiry_idx
  on public.orders (reservation_expires_at, id)
  where order_source = 'storefront'
    and status = 'pending_payment';

-- Releases and cancels abandoned storefront orders in small, lock-safe
-- batches. It deliberately excludes staff, paid, processing, fulfilled, and
-- partially fulfilled orders, all cash-on-delivery orders, any order with an
-- authorized/paid payment, or a still-live reservation. Repeated calls are
-- idempotent because
-- cancelled orders leave the candidate set and each release uses a stable
-- reservation-derived inventory idempotency key.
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

create or replace function public.expire_abandoned_customer_orders(
  batch_size integer default 100
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.role()) is distinct from 'service_role'
    and not private.is_staff()
  then
    raise exception using
      errcode = '42501',
      message = 'A staff or service role is required';
  end if;

  return private.expire_abandoned_customer_orders(batch_size);
end;
$$;

revoke all on function public.expire_abandoned_customer_orders(integer)
from public, anon;
grant execute on function public.expire_abandoned_customer_orders(integer)
to authenticated, service_role;

-- Some Supabase projects enable pg_cron and others intentionally do not. Only
-- schedule when it is already installed; absence or restricted job-table
-- access must never make the migration fail. The public callable function
-- remains available for an external scheduler in either case.
do $schedule$
declare
  v_job_exists boolean := false;
  v_job_id bigint;
begin
  if exists (
    select 1 from pg_catalog.pg_extension where extname = 'pg_cron'
  ) and to_regclass('cron.job') is not null then
    execute
      'select exists (select 1 from cron.job where jobname = $1)'
      into v_job_exists
      using 'adhel-expire-storefront-reservations';

    if not v_job_exists then
      execute
        'select cron.schedule($1, $2, $3)'
        into v_job_id
        using
          'adhel-expire-storefront-reservations',
          '* * * * *',
          'select private.expire_abandoned_customer_orders(100);';
    end if;
  else
    raise notice 'pg_cron is not enabled; call public.expire_abandoned_customer_orders from an external scheduler';
  end if;
exception
  when insufficient_privilege or undefined_table or undefined_function then
    raise warning 'Could not schedule reservation expiry with pg_cron: %', sqlerrm;
end;
$schedule$;

commit;
