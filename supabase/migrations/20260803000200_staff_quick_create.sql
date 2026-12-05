-- Staff quick-create: walk-in customers and counter sales without a shopper login.
begin;

create or replace function private.create_staff_customer(
  p_full_name text,
  p_phone text,
  p_email text,
  p_address_line_1 text,
  p_city text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := btrim(coalesce(p_full_name, ''));
  v_phone text := btrim(coalesce(p_phone, ''));
  v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_address text := btrim(coalesce(p_address_line_1, ''));
  v_city text := btrim(coalesce(p_city, ''));
  v_customer_id uuid;
  v_created boolean := false;
begin
  if not private.is_staff() then
    raise exception using errcode = '42501', message = 'A staff role is required';
  end if;

  if v_name = '' or v_phone = '' then
    raise exception using errcode = '22023', message = 'Customer name and phone are required';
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
    v_created := true;
  else
    update public.customers
    set
      full_name = v_name,
      email = coalesce(v_email, email),
      updated_at = now()
    where id = v_customer_id;
  end if;

  if v_address <> '' and v_city <> '' and not exists (
    select 1 from public.customer_addresses where customer_id = v_customer_id
  ) then
    insert into public.customer_addresses (
      customer_id,
      label,
      recipient_name,
      phone,
      address_line_1,
      city,
      is_default
    )
    values (
      v_customer_id,
      'Primary',
      v_name,
      v_phone,
      v_address,
      v_city,
      true
    );
  end if;

  return jsonb_build_object(
    'customer_id', v_customer_id,
    'full_name', v_name,
    'phone', v_phone,
    'email', v_email,
    'created', v_created
  );
end;
$$;

create or replace function public.create_staff_customer(
  full_name text,
  phone text,
  email text,
  address_line_1 text,
  city text
)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select private.create_staff_customer(
    full_name,
    phone,
    email,
    address_line_1,
    city
  );
$$;

/* Counter / phone sale: finds or creates the customer by phone, places a
   reserved order, and marks cash sales ready for staff fulfilment. */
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

  if v_name = '' or v_phone = '' then
    raise exception using errcode = '22023', message = 'Customer name and phone are required';
  end if;

  if btrim(coalesce(p_shipping_address ->> 'address_line_1', '')) = ''
    or btrim(coalesce(p_shipping_address ->> 'city', '')) = ''
  then
    raise exception using
      errcode = '22023',
      message = 'Street address and city are required';
  end if;

  if p_payment_method not in ('cash_on_delivery', 'bkash', 'nagad', 'card') then
    raise exception using errcode = '22023', message = 'Unsupported payment method';
  end if;

  v_request_hash := encode(
    extensions.digest(
      convert_to(
        jsonb_build_object(
          'items', p_items,
          'customer_name', v_name,
          'email', v_email,
          'phone', v_phone,
          'shipping_address', p_shipping_address,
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
      full_name = v_name,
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

  /* In-store / staff sales do not charge delivery. */
  v_total := v_subtotal;
  v_order_number := 'POS-' || to_char(now(), 'YYYY') || '-' ||
    lpad(nextval('public.order_number_sequence')::text, 6, '0');

  /* Cash counter sales skip the online payment wait and go straight to packing. */
  if p_payment_method = 'cash_on_delivery' then
    v_status := 'processing';
    v_payment_status := 'paid';
  end if;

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
    v_status,
    v_subtotal,
    v_delivery_fee,
    v_total,
    p_shipping_address || jsonb_build_object(
      'recipient_name', v_name,
      'phone', v_phone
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

create or replace function public.create_staff_sale(
  customer_name text,
  phone text,
  email text,
  shipping_address jsonb,
  payment_method text,
  items jsonb,
  notes text,
  idempotency_key uuid
)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select private.create_staff_sale(
    customer_name,
    phone,
    email,
    shipping_address,
    payment_method,
    items,
    notes,
    idempotency_key
  );
$$;

revoke all on function private.create_staff_customer(text, text, text, text, text)
  from public, anon;
revoke all on function private.create_staff_sale(text, text, text, jsonb, text, jsonb, text, uuid)
  from public, anon;
revoke all on function public.create_staff_customer(text, text, text, text, text)
  from public, anon;
revoke all on function public.create_staff_sale(text, text, text, jsonb, text, jsonb, text, uuid)
  from public, anon;

grant execute on function private.create_staff_customer(text, text, text, text, text)
  to authenticated;
grant execute on function private.create_staff_sale(text, text, text, jsonb, text, jsonb, text, uuid)
  to authenticated;
grant execute on function public.create_staff_customer(text, text, text, text, text)
  to authenticated;
grant execute on function public.create_staff_sale(text, text, text, jsonb, text, jsonb, text, uuid)
  to authenticated;

commit;
