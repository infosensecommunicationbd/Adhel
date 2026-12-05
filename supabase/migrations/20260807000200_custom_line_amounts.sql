-- Customers sometimes pay less than the listed price (1 kg alu lists at 50,
-- the customer hands over 45). Sale lines therefore accept an optional
-- per-line "price" (BDT per base unit): when present it replaces the catalog
-- price for that line; when absent nothing changes. Applies to the POS sale
-- (create_staff_sale) and to after-the-fact edits (update_staff_order). The
-- public wrappers keep their signatures — the price rides inside the items
-- jsonb — so no client or grant changes are needed.

create or replace function private.create_staff_sale(
  p_customer_name text,
  p_phone text,
  p_email text,
  p_shipping_address jsonb,
  p_payment_method text,
  p_items jsonb,
  p_notes text,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_customer_id uuid;
  v_location_id uuid;
  v_operation public.commerce_operations%rowtype;
  v_request_hash text;
  v_inserted integer;
  v_items_count integer;
  v_catalog_count integer;
  v_subtotal numeric(14, 2);
  v_delivery_fee numeric(14, 2) := 0;
  v_total numeric(14, 2);
  v_order_id uuid;
  v_order_number text;
  v_order_item_id uuid;
  v_payment_intent_id uuid;
  v_reservation_expires_at timestamptz := now() + interval '2 hours';
  v_item record;
  v_result jsonb;
  v_name text := btrim(coalesce(p_customer_name, ''));
  v_phone text := btrim(coalesce(p_phone, ''));
  v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_status public.order_status := 'pending_payment';
  v_payment_status text := 'created';
  v_address jsonb := coalesce(p_shipping_address, '{}'::jsonb);
begin
  if v_user_id is null or not private.is_staff() then
    raise exception using errcode = '42501', message = 'A staff role is required';
  end if;

  if p_idempotency_key is null then
    raise exception using errcode = '22004', message = 'An idempotency key is required';
  end if;

  if jsonb_typeof(p_items) <> 'array' then
    raise exception using errcode = '22023', message = 'Sale items must be an array';
  end if;

  v_items_count := jsonb_array_length(p_items);
  if v_items_count < 1 or v_items_count > 20 then
    raise exception using
      errcode = '22023',
      message = 'A sale must contain between 1 and 20 lines';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_items) item
    where btrim(coalesce(item ->> 'sku', '')) = ''
      or coalesce((item ->> 'quantity')::numeric, 0) <= 0
      or (item ->> 'quantity')::numeric > 999
  ) then
    raise exception using errcode = '22023', message = 'Every sale line needs a valid SKU and quantity';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_items) item
    where item ? 'price'
      and (
        (item ->> 'price') is null
        or (item ->> 'price')::numeric < 0
        or (item ->> 'price')::numeric > 999999
      )
  ) then
    raise exception using
      errcode = '22023',
      message = 'A line price must be between 0 and 999,999';
  end if;

  if (
    select count(distinct lower(item ->> 'sku'))
    from jsonb_array_elements(p_items) item
  ) <> v_items_count then
    raise exception using errcode = '22023', message = 'Duplicate SKUs are not allowed in a sale';
  end if;

  if p_payment_method not in ('cash_on_delivery', 'bkash', 'nagad', 'card', 'due') then
    raise exception using errcode = '22023', message = 'Unsupported payment method';
  end if;

  /* A due must be traceable to a person; everything else may stay walk-in. */
  if p_payment_method = 'due' and v_phone = '' then
    raise exception using
      errcode = '22023',
      message = 'A customer phone number is required for a due sale';
  end if;

  if v_name = '' then
    v_name := 'Walk-in';
  end if;
  if v_phone = '' then
    v_phone := 'walk-in';
  end if;

  if btrim(coalesce(v_address ->> 'address_line_1', '')) = '' then
    v_address := v_address || jsonb_build_object('address_line_1', 'In-store pickup');
  end if;
  if btrim(coalesce(v_address ->> 'city', '')) = '' then
    v_address := v_address || jsonb_build_object('city', 'Dhaka');
  end if;

  v_request_hash := encode(
    extensions.digest(
      convert_to(
        jsonb_build_object(
          'items', p_items,
          'customer_name', v_name,
          'email', v_email,
          'phone', v_phone,
          'shipping_address', v_address,
          'payment_method', p_payment_method,
          'notes', p_notes
        )::text,
        'UTF8'
      ),
      'sha256'
    ),
    'hex'
  );

  insert into public.commerce_operations (
    idempotency_key,
    actor_id,
    operation_type,
    request_hash
  )
  values (
    p_idempotency_key,
    v_user_id,
    'staff_sale',
    v_request_hash
  )
  on conflict (idempotency_key) do nothing;

  get diagnostics v_inserted = row_count;

  select *
  into v_operation
  from public.commerce_operations
  where idempotency_key = p_idempotency_key
  for update;

  if v_operation.request_hash <> v_request_hash then
    raise exception using
      errcode = '23505',
      message = 'The idempotency key was already used for a different sale';
  end if;

  if v_inserted = 0 then
    if v_operation.status <> 'completed' or v_operation.result is null then
      raise exception using errcode = '40001', message = 'The sale is still processing';
    end if;
    return v_operation.result || jsonb_build_object('idempotent', true);
  end if;

  select id
  into v_customer_id
  from public.customers
  where phone = v_phone
  order by created_at
  limit 1
  for update;

  if v_customer_id is null then
    insert into public.customers (full_name, phone, email)
    values (v_name, v_phone, v_email)
    returning id into v_customer_id;
  else
    update public.customers
    set
      full_name = case
        when v_name = 'Walk-in' then full_name
        else v_name
      end,
      email = coalesce(v_email, email),
      updated_at = now()
    where id = v_customer_id;
  end if;

  select id
  into v_location_id
  from public.inventory_locations
  where is_active
  order by case when code = 'MAIN' then 0 else 1 end, created_at
  limit 1;

  if v_location_id is null then
    raise exception using errcode = 'P0002', message = 'No active fulfillment location is available';
  end if;

  select count(*), sum(
    round(coalesce((item ->> 'price')::numeric, v.price), 2)
      * (item ->> 'quantity')::numeric
  )
  into v_catalog_count, v_subtotal
  from jsonb_array_elements(p_items) item
  join public.product_variants v on lower(v.sku) = lower(item ->> 'sku')
  join public.products p on p.id = v.product_id
  where v.status = 'active'
    and p.status = 'active';

  if v_catalog_count <> v_items_count then
    raise exception using errcode = 'P0002', message = 'One or more products are unavailable';
  end if;

  v_total := v_subtotal;
  v_order_number := 'POS-' || to_char(now(), 'YYYY') || '-' ||
    lpad(nextval('public.order_number_sequence')::text, 6, '0');

  /* Cash is settled on the spot; a due leaves with the goods but stays
     unpaid until record_due_payment clears it. */
  if p_payment_method = 'cash_on_delivery' then
    v_status := 'processing';
    v_payment_status := 'paid';
  elsif p_payment_method = 'due' then
    v_status := 'processing';
    v_payment_status := 'created';
  end if;

  /* reserve_order_item only reserves for draft/pending_payment/paid orders,
     so an order headed for 'processing' is created as 'paid' first and moves
     to its real status after its stock is reserved. */
  insert into public.orders (
    order_number,
    customer_id,
    fulfillment_location_id,
    status,
    subtotal,
    delivery_fee,
    total,
    shipping_address,
    reservation_expires_at,
    notes
  )
  values (
    v_order_number,
    v_customer_id,
    v_location_id,
    case when v_status = 'processing' then 'paid'::public.order_status else v_status end,
    v_subtotal,
    v_delivery_fee,
    v_total,
    v_address || jsonb_build_object(
      'recipient_name', v_name,
      'phone', case when v_phone = 'walk-in' then '' else v_phone end
    ),
    v_reservation_expires_at,
    coalesce(
      nullif(btrim(coalesce(p_notes, '')), ''),
      'Staff counter sale'
    )
  )
  returning id into v_order_id;

  for v_item in
    select
      v.id as variant_id,
      p.name as product_name,
      v.name as variant_name,
      v.sku,
      (item ->> 'quantity')::numeric as quantity,
      round(coalesce((item ->> 'price')::numeric, v.price), 2) as sale_price,
      v.weighted_average_cost
    from jsonb_array_elements(p_items) item
    join public.product_variants v on lower(v.sku) = lower(item ->> 'sku')
    join public.products p on p.id = v.product_id
  loop
    insert into public.order_items (
      order_id,
      variant_id,
      product_name,
      variant_name,
      sku,
      quantity,
      unit_price,
      unit_cost
    )
    values (
      v_order_id,
      v_item.variant_id,
      v_item.product_name,
      v_item.variant_name,
      v_item.sku,
      v_item.quantity,
      v_item.sale_price,
      v_item.weighted_average_cost
    )
    returning id into v_order_item_id;

    perform private.reserve_order_item(
      v_order_item_id,
      v_location_id,
      v_item.quantity,
      v_reservation_expires_at,
      extensions.gen_random_uuid()
    );
  end loop;

  /* Stock is reserved; a cash or due sale can now move to its real status. */
  if v_status = 'processing' then
    update public.orders set status = 'processing' where id = v_order_id;
  end if;

  insert into public.payment_intents (
    order_id,
    provider,
    status,
    amount,
    idempotency_key
  )
  values (
    v_order_id,
    p_payment_method,
    v_payment_status,
    v_total,
    extensions.gen_random_uuid()
  )
  returning id into v_payment_intent_id;

  insert into public.order_status_events (order_id, status, note, actor_id)
  values (
    v_order_id,
    v_status,
    case
      when p_payment_method = 'cash_on_delivery' then 'Cash counter sale recorded by staff'
      when p_payment_method = 'due' then 'Sold on due — payment to collect'
      else 'Staff sale recorded — awaiting payment confirmation'
    end,
    v_user_id
  );

  v_result := jsonb_build_object(
    'operation_id', v_operation.id,
    'order_id', v_order_id,
    'order_number', v_order_number,
    'status', v_status,
    'subtotal', v_subtotal,
    'delivery_fee', v_delivery_fee,
    'total', v_total,
    'currency', 'BDT',
    'payment_method', p_payment_method,
    'payment_intent_id', v_payment_intent_id,
    'customer_id', v_customer_id,
    'reservation_expires_at', v_reservation_expires_at,
    'idempotent', false
  );

  update public.commerce_operations
  set
    status = 'completed',
    result = v_result,
    completed_at = now()
  where id = v_operation.id;

  return v_result;
end;
$$;

create or replace function private.update_staff_order(
  p_order_id uuid,
  p_customer_name text,
  p_phone text,
  p_address_line text,
  p_city text,
  p_notes text,
  p_items jsonb,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_actor_id uuid := (select auth.uid());
  v_order public.orders%rowtype;
  v_operation public.commerce_operations%rowtype;
  v_request_hash text;
  v_inserted integer;
  v_items_count integer;
  v_reserved_mode boolean;
  v_expires timestamptz;
  v_item record;
  v_line record;
  v_new_qty numeric;
  v_new_price numeric;
  v_delta numeric;
  v_order_item_id uuid;
  v_subtotal numeric(14, 2);
  v_total numeric(14, 2);
  v_name text := btrim(coalesce(p_customer_name, ''));
  v_phone text := btrim(coalesce(p_phone, ''));
  v_address_line text := btrim(coalesce(p_address_line, ''));
  v_city text := btrim(coalesce(p_city, ''));
  v_notes text := btrim(coalesce(p_notes, ''));
  v_customer_id uuid;
  v_customer_phone text;
  v_addr_patch jsonb := '{}'::jsonb;
  v_result jsonb;
begin
  if v_actor_id is null
    or not private.has_any_role(
      array['admin'::public.app_role, 'manager'::public.app_role]
    )
  then
    raise exception using
      errcode = '42501',
      message = 'Only an administrator or manager can edit orders';
  end if;

  if p_idempotency_key is null then
    raise exception using errcode = '22004', message = 'An idempotency key is required';
  end if;

  if jsonb_typeof(p_items) <> 'array' then
    raise exception using errcode = '22023', message = 'Order items must be an array';
  end if;

  v_items_count := jsonb_array_length(p_items);
  if v_items_count < 1 or v_items_count > 20 then
    raise exception using
      errcode = '22023',
      message = 'An order must contain between 1 and 20 lines';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_items) item
    where btrim(coalesce(item ->> 'sku', '')) = ''
      or coalesce((item ->> 'quantity')::numeric, 0) <= 0
      or (item ->> 'quantity')::numeric > 999
  ) then
    raise exception using errcode = '22023', message = 'Every line needs a valid SKU and quantity';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_items) item
    where item ? 'price'
      and (
        (item ->> 'price') is null
        or (item ->> 'price')::numeric < 0
        or (item ->> 'price')::numeric > 999999
      )
  ) then
    raise exception using
      errcode = '22023',
      message = 'A line price must be between 0 and 999,999';
  end if;

  if (
    select count(distinct lower(item ->> 'sku'))
    from jsonb_array_elements(p_items) item
  ) <> v_items_count then
    raise exception using errcode = '22023', message = 'Duplicate SKUs are not allowed in an order';
  end if;

  v_request_hash := encode(
    extensions.digest(
      convert_to(
        jsonb_build_object(
          'order_id', p_order_id,
          'items', p_items,
          'customer_name', v_name,
          'phone', v_phone,
          'address_line', v_address_line,
          'city', v_city,
          'notes', v_notes
        )::text,
        'UTF8'
      ),
      'sha256'
    ),
    'hex'
  );

  insert into public.commerce_operations (
    idempotency_key,
    actor_id,
    operation_type,
    request_hash
  )
  values (
    p_idempotency_key,
    v_actor_id,
    'staff_order_edit',
    v_request_hash
  )
  on conflict (idempotency_key) do nothing;

  get diagnostics v_inserted = row_count;

  select *
  into v_operation
  from public.commerce_operations
  where idempotency_key = p_idempotency_key
  for update;

  if v_operation.request_hash <> v_request_hash then
    raise exception using
      errcode = '23505',
      message = 'The idempotency key was already used for a different edit';
  end if;

  if v_inserted = 0 then
    if v_operation.status <> 'completed' or v_operation.result is null then
      raise exception using errcode = '40001', message = 'The edit is still processing';
    end if;
    return v_operation.result || jsonb_build_object('idempotent', true);
  end if;

  select *
  into v_order
  from public.orders
  where id = p_order_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'Order was not found';
  end if;

  if v_order.status not in ('pending_payment', 'paid', 'processing', 'fulfilled') then
    raise exception using
      errcode = '55000',
      message = 'A cancelled or refunded order cannot be edited';
  end if;

  v_reserved_mode := v_order.status in ('pending_payment', 'paid', 'processing');
  v_expires := coalesce(v_order.reservation_expires_at, now() + interval '2 hours');

  -- Every incoming SKU must resolve to either a line already on the order or
  -- an active catalog variant, otherwise the edit is rejected up front.
  if exists (
    select 1
    from jsonb_array_elements(p_items) item
    where not exists (
        select 1 from public.order_items oi
        where oi.order_id = p_order_id
          and lower(oi.sku) = lower(item ->> 'sku')
      )
      and not exists (
        select 1
        from public.product_variants v
        join public.products p on p.id = v.product_id
        where lower(v.sku) = lower(item ->> 'sku')
          and v.status = 'active'
          and p.status = 'active'
      )
  ) then
    raise exception using errcode = 'P0002', message = 'One or more products are unavailable';
  end if;

  -- Existing lines: apply quantity changes, price corrections, and removals.
  for v_item in
    select oi.*
    from public.order_items oi
    where oi.order_id = p_order_id
    order by oi.created_at
  loop
    select
      coalesce((item ->> 'quantity')::numeric, 0),
      case when item ? 'price' then round((item ->> 'price')::numeric, 2) end
    into v_new_qty, v_new_price
    from jsonb_array_elements(p_items) item
    where lower(item ->> 'sku') = lower(v_item.sku)
    limit 1;

    v_new_qty := coalesce(v_new_qty, 0);
    v_delta := v_new_qty - v_item.quantity;

    if v_delta > 0 then
      if v_reserved_mode then
        perform private.apply_inventory_change(
          v_item.variant_id,
          v_order.fulfillment_location_id,
          'reservation',
          v_delta, 0, v_delta, 0, 0,
          'order', v_order.id,
          'Order edited — quantity increased',
          extensions.gen_random_uuid(),
          false
        );
        insert into public.inventory_reservations (
          order_id, order_item_id, variant_id, location_id, quantity, expires_at
        )
        values (
          v_order.id, v_item.id, v_item.variant_id,
          v_order.fulfillment_location_id, v_delta, v_expires
        )
        on conflict (order_item_id, location_id)
        do update set
          quantity = public.inventory_reservations.quantity + excluded.quantity,
          expires_at = greatest(public.inventory_reservations.expires_at, excluded.expires_at),
          status = 'active';
        update public.order_items
        set quantity = v_new_qty, reserved_quantity = reserved_quantity + v_delta
        where id = v_item.id;
      else
        perform private.apply_inventory_change(
          v_item.variant_id,
          v_order.fulfillment_location_id,
          'sale',
          -v_delta, -v_delta, 0, 0, 0,
          'order', v_order.id,
          'Order edited — quantity increased after fulfilment',
          extensions.gen_random_uuid(),
          false
        );
        update public.inventory_reservations
        set quantity = quantity + v_delta, fulfilled_quantity = fulfilled_quantity + v_delta
        where order_item_id = v_item.id
          and location_id = v_order.fulfillment_location_id;
        update public.order_items
        set quantity = v_new_qty, fulfilled_quantity = fulfilled_quantity + v_delta
        where id = v_item.id;
      end if;
    elsif v_delta < 0 then
      if v_reserved_mode then
        if v_item.reserved_quantity < -v_delta then
          raise exception using
            errcode = '55000',
            message = 'The order has already allocated more stock than the new quantity';
        end if;
        perform private.apply_inventory_change(
          v_item.variant_id,
          v_order.fulfillment_location_id,
          'reservation_release',
          v_delta, 0, v_delta, 0, 0,
          'order', v_order.id,
          'Order edited — quantity reduced',
          extensions.gen_random_uuid(),
          false
        );
        update public.inventory_reservations
        set
          released_quantity = released_quantity - v_delta,
          status = case
            when released_quantity - v_delta + fulfilled_quantity >= quantity
              then 'released'::public.reservation_status
            else status
          end
        where order_item_id = v_item.id
          and location_id = v_order.fulfillment_location_id;
        update public.order_items
        set quantity = v_new_qty, reserved_quantity = reserved_quantity + v_delta
        where id = v_item.id;
      else
        if v_item.fulfilled_quantity < -v_delta then
          raise exception using
            errcode = '55000',
            message = 'The order has fulfilled less than the reduction requires';
        end if;
        perform private.apply_inventory_change(
          v_item.variant_id,
          v_order.fulfillment_location_id,
          'return_in',
          -v_delta, -v_delta, 0, 0, 0,
          'order', v_order.id,
          'Order edited — goods returned to shelf',
          extensions.gen_random_uuid(),
          false
        );
        update public.inventory_reservations
        set quantity = quantity + v_delta, fulfilled_quantity = fulfilled_quantity + v_delta
        where order_item_id = v_item.id
          and location_id = v_order.fulfillment_location_id;
        update public.order_items
        set quantity = v_new_qty, fulfilled_quantity = fulfilled_quantity + v_delta
        where id = v_item.id;
      end if;
    end if;

    -- A negotiated price rides with the surviving line; removals ignore it.
    if v_new_qty > 0
      and v_new_price is not null
      and v_new_price is distinct from v_item.unit_price
    then
      update public.order_items
      set unit_price = v_new_price
      where id = v_item.id;
    end if;

    if v_new_qty = 0 then
      delete from public.inventory_reservations where order_item_id = v_item.id;
      delete from public.order_items where id = v_item.id;
    end if;
  end loop;

  -- New lines: today's catalog price unless the edit names its own price,
  -- stock allocated to match the order's stage.
  for v_line in
    select
      v.id as variant_id,
      p.name as product_name,
      v.name as variant_name,
      v.sku,
      (item ->> 'quantity')::numeric as quantity,
      round(coalesce((item ->> 'price')::numeric, v.price), 2) as price,
      v.weighted_average_cost
    from jsonb_array_elements(p_items) item
    join public.product_variants v on lower(v.sku) = lower(item ->> 'sku')
    join public.products p on p.id = v.product_id
    where v.status = 'active'
      and p.status = 'active'
      and not exists (
        select 1 from public.order_items oi
        where oi.order_id = p_order_id
          and lower(oi.sku) = lower(item ->> 'sku')
      )
  loop
    insert into public.order_items (
      order_id, variant_id, product_name, variant_name, sku,
      quantity, unit_price, unit_cost
    )
    values (
      v_order.id, v_line.variant_id, v_line.product_name, v_line.variant_name,
      v_line.sku, v_line.quantity, v_line.price, v_line.weighted_average_cost
    )
    returning id into v_order_item_id;

    if v_reserved_mode then
      perform private.apply_inventory_change(
        v_line.variant_id,
        v_order.fulfillment_location_id,
        'reservation',
        v_line.quantity, 0, v_line.quantity, 0, 0,
        'order', v_order.id,
        'Order edited — line added',
        extensions.gen_random_uuid(),
        false
      );
      insert into public.inventory_reservations (
        order_id, order_item_id, variant_id, location_id, quantity, expires_at
      )
      values (
        v_order.id, v_order_item_id, v_line.variant_id,
        v_order.fulfillment_location_id, v_line.quantity, v_expires
      );
      update public.order_items
      set reserved_quantity = v_line.quantity
      where id = v_order_item_id;
    else
      perform private.apply_inventory_change(
        v_line.variant_id,
        v_order.fulfillment_location_id,
        'sale',
        -v_line.quantity, -v_line.quantity, 0, 0, 0,
        'order', v_order.id,
        'Order edited — line added after fulfilment',
        extensions.gen_random_uuid(),
        false
      );
      insert into public.inventory_reservations (
        order_id, order_item_id, variant_id, location_id, quantity,
        fulfilled_quantity, status, expires_at
      )
      values (
        v_order.id, v_order_item_id, v_line.variant_id,
        v_order.fulfillment_location_id, v_line.quantity,
        v_line.quantity, 'fulfilled', now()
      );
      update public.order_items
      set fulfilled_quantity = v_line.quantity
      where id = v_order_item_id;
    end if;
  end loop;

  -- Money follows the lines that remain.
  select coalesce(sum(quantity * unit_price), 0)
  into v_subtotal
  from public.order_items
  where order_id = p_order_id;

  v_total := v_subtotal + v_order.delivery_fee + v_order.tax - v_order.discount;

  -- Customer correction. A phone re-resolves the customer record exactly like
  -- create_staff_sale; a bare name only updates a personal (non walk-in)
  -- record so the shared Walk-in identity is never renamed.
  if v_phone <> '' then
    select id
    into v_customer_id
    from public.customers
    where phone = v_phone
    order by created_at
    limit 1
    for update;

    if v_customer_id is null then
      insert into public.customers (full_name, phone)
      values (nullif(v_name, ''), v_phone)
      returning id into v_customer_id;
    elsif v_name <> '' and v_name <> 'Walk-in' then
      update public.customers
      set full_name = v_name, updated_at = now()
      where id = v_customer_id;
    end if;

    update public.orders set customer_id = v_customer_id where id = p_order_id;
  elsif v_name <> '' then
    select phone into v_customer_phone from public.customers where id = v_order.customer_id;
    if coalesce(v_customer_phone, '') <> 'walk-in' and v_name <> 'Walk-in' then
      update public.customers
      set full_name = v_name, updated_at = now()
      where id = v_order.customer_id;
    end if;
  end if;

  if v_name <> '' then
    v_addr_patch := v_addr_patch || jsonb_build_object('recipient_name', v_name);
  end if;
  if v_phone <> '' then
    v_addr_patch := v_addr_patch || jsonb_build_object('phone', v_phone);
  end if;
  if v_address_line <> '' then
    v_addr_patch := v_addr_patch || jsonb_build_object('address_line_1', v_address_line);
  end if;
  if v_city <> '' then
    v_addr_patch := v_addr_patch || jsonb_build_object('city', v_city);
  end if;

  update public.orders
  set
    subtotal = v_subtotal,
    total = v_total,
    shipping_address = shipping_address || v_addr_patch,
    notes = coalesce(nullif(v_notes, ''), notes),
    updated_at = now()
  where id = p_order_id;

  -- The recorded payment mirrors the new total; these are manual POS intents,
  -- not gateway captures.
  update public.payment_intents
  set amount = v_total
  where order_id = p_order_id
    and status in ('created', 'pending', 'authorized', 'paid')
    and amount <> v_total;

  insert into public.order_status_events (order_id, status, note, actor_id)
  values (p_order_id, v_order.status, 'Order edited by staff', v_actor_id);

  v_result := jsonb_build_object(
    'operation_id', v_operation.id,
    'order_id', v_order.id,
    'order_number', v_order.order_number,
    'status', v_order.status,
    'subtotal', v_subtotal,
    'total', v_total,
    'items', (select count(*) from public.order_items where order_id = p_order_id),
    'idempotent', false
  );

  update public.commerce_operations
  set status = 'completed', result = v_result, completed_at = now()
  where id = v_operation.id;

  return v_result;
end;
$function$;
