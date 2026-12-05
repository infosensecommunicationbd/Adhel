-- The due-sales rewrite of create_staff_sale (20260804000200_staff_sale_due)
-- was built from the pre-fix version and lost the reserve fix from
-- 20260804000200_staff_sale_reserve_fix: it inserts cash/due orders as
-- 'processing' and then reserves stock, but reserve_order_item only allows
-- draft, pending_payment, and paid — so every cash and due POS sale failed
-- with "The order cannot reserve inventory in its current state".
--
-- Restored here on top of the due-aware body: the order is created as 'paid'
-- when it is destined for 'processing', stock is reserved, and only then does
-- the order move to its real status.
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

  select count(*), sum(v.price * (item ->> 'quantity')::numeric)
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
      v.price,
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
      v_item.price,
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
