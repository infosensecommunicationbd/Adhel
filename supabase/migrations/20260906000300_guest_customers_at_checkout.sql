begin;

-- A browser session is not a customer.
--
-- The storefront signs every visitor in anonymously, and the signup trigger
-- has always answered each new auth user with a public.customers row. Two
-- hundred "Unnamed customer" records with no orders are the result: one per
-- tab that opened the shop and left. From here the storefront only creates an
-- anonymous session at the moment an order is placed, and the database stops
-- treating that session as someone the shop has met.
--
-- The profiles insert stays for everyone, anonymous included. place_order
-- writes commerce_operations with actor_id = auth.uid(), and that column
-- references profiles(id) on delete restrict, so a guest with no profile row
-- could never check out.
--
-- The customers row is created by place_order below when a guest actually
-- orders, or by public.ensure_my_customer when a guest signs up.
create or replace function private.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, full_name, role)
  values (
    new.id,
    nullif(new.raw_user_meta_data ->> 'full_name', ''),
    'customer'
  );

  -- An anonymous session has no email, no name and, until it orders, no
  -- reason to exist in the customer book. Its row is created on demand.
  if not coalesce(new.is_anonymous, false) then
    insert into public.customers (user_id, email, full_name)
    values (
      new.id,
      new.email,
      nullif(new.raw_user_meta_data ->> 'full_name', '')
    );
  end if;

  return new;
end;
$$;

-- place_order, unchanged except that a caller with no customers row gets one
-- instead of "The customer profile was not found". Replaced in full because
-- that is what create or replace requires; the only altered section is the
-- customer lookup, marked below.
--
-- The body is the installed one, which is 20260812000100's text with the
-- unit-aware line cap re-applied in place by 20260823000300 — re-creating it
-- from the older file alone would carry the flat 999 cap back a third time.
create or replace function private.place_order(
  p_items jsonb,
  p_customer_name text,
  p_email text,
  p_phone text,
  p_shipping_address jsonb,
  p_payment_method text,
  p_notes text,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_customer_id uuid;
  v_email text;
  v_location_id uuid;
  v_operation public.commerce_operations%rowtype;
  v_request_hash text;
  v_inserted integer;
  v_items_count integer;
  v_catalog_count integer;
  v_subtotal numeric(14, 2);
  v_delivery_fee numeric(14, 2);
  v_total numeric(14, 2);
  v_order_id uuid;
  v_order_number text;
  v_order_item_id uuid;
  v_payment_intent_id uuid;
  v_reservation_expires_at timestamptz := now() + interval '20 minutes';
  v_item record;
  v_result jsonb;
begin
  if v_user_id is null then
    raise exception using errcode = '42501', message = 'Authentication is required';
  end if;

  if p_idempotency_key is null then
    raise exception using errcode = '22004', message = 'An idempotency key is required';
  end if;

  if jsonb_typeof(p_items) <> 'array' then
    raise exception using errcode = '22023', message = 'Order items must be an array';
  end if;

  v_items_count := jsonb_array_length(p_items);
  if v_items_count < 1 or v_items_count > 50 then
    raise exception using
      errcode = '22023',
      message = 'An order must contain between 1 and 50 lines';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_items) item
    where btrim(coalesce(item ->> 'sku', '')) = ''
      or coalesce((item ->> 'quantity')::numeric, 0) <= 0
      or (item ->> 'quantity')::numeric > coalesce(
        (
          select private.max_stored_sale_quantity(v.unit_name)
          from public.product_variants v
          where lower(v.sku) = lower(btrim(item ->> 'sku'))
          limit 1
        ),
        999
      )
  ) then
    raise exception using errcode = '22023', message = 'Every order line needs a valid SKU and quantity';
  end if;

  if (
    select count(distinct lower(item ->> 'sku'))
    from jsonb_array_elements(p_items) item
  ) <> v_items_count then
    raise exception using errcode = '22023', message = 'Duplicate SKUs are not allowed in an order';
  end if;

  if btrim(coalesce(p_customer_name, '')) = ''
    or btrim(coalesce(p_phone, '')) = ''
    or btrim(coalesce(p_shipping_address ->> 'address_line_1', '')) = ''
    or btrim(coalesce(p_shipping_address ->> 'city', '')) = ''
  then
    raise exception using
      errcode = '22023',
      message = 'Name, phone, street address, and city are required';
  end if;

  if p_payment_method not in ('cash_on_delivery', 'bkash', 'nagad', 'card') then
    raise exception using errcode = '22023', message = 'Unsupported payment method';
  end if;

  v_request_hash := encode(
    extensions.digest(
      convert_to(
        jsonb_build_object(
          'items', p_items,
          'customer_name', p_customer_name,
          'email', p_email,
          'phone', p_phone,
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
    'place_order',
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
      message = 'The idempotency key was already used for a different checkout';
  end if;

  if v_inserted = 0 then
    if v_operation.status <> 'completed' or v_operation.result is null then
      raise exception using errcode = '40001', message = 'The checkout is still processing';
    end if;
    return v_operation.result || jsonb_build_object('idempotent', true);
  end if;

  -- The altered section. A guest is a browser session until this moment: the
  -- signup trigger creates no customers row for an anonymous user, so the
  -- first order creates it here. Same adoption rule as
  -- public.ensure_my_customer — a shopper the shop already knows by email, a
  -- counter sale say, keeps that record and its history instead of gaining a
  -- second, empty one. The unique index on lower(email) would refuse the
  -- duplicate anyway, so an email another customer already holds is never
  -- written: checkout must not fail on a typo in someone else's address.
  select id
  into v_customer_id
  from public.customers
  where user_id = v_user_id
  for update;

  v_email := nullif(lower(btrim(coalesce(p_email, ''))), '');

  if v_customer_id is null and v_email is not null then
    update public.customers c
    set user_id = v_user_id, updated_at = now()
    where lower(c.email) = v_email
      and c.user_id is null
    returning c.id into v_customer_id;
  end if;

  if v_customer_id is null then
    insert into public.customers (user_id, email, full_name, phone)
    values (
      v_user_id,
      case
        when v_email is not null and not exists (
          select 1
          from public.customers c
          where lower(c.email) = v_email
        ) then v_email
      end,
      btrim(p_customer_name),
      btrim(p_phone)
    )
    returning id into v_customer_id;
  end if;

  update public.customers
  set
    full_name = btrim(p_customer_name),
    email = case
      when v_email is not null and not exists (
        select 1
        from public.customers c
        where c.id <> v_customer_id
          and lower(c.email) = v_email
      ) then v_email
      else email
    end,
    phone = btrim(p_phone)
  where id = v_customer_id;
  -- End of the altered section.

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

  -- The one changed statement: this was a literal 1500/80 pair.
  v_delivery_fee := private.delivery_fee_for(v_subtotal);
  v_total := v_subtotal + v_delivery_fee;
  v_order_number := 'ORD-' || to_char(now(), 'YYYY') || '-' ||
    lpad(nextval('public.order_number_sequence')::text, 6, '0');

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
    'pending_payment',
    v_subtotal,
    v_delivery_fee,
    v_total,
    p_shipping_address || jsonb_build_object(
      'recipient_name', btrim(p_customer_name),
      'phone', btrim(p_phone)
    ),
    v_reservation_expires_at,
    nullif(btrim(coalesce(p_notes, '')), '')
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
    case when p_payment_method = 'cash_on_delivery' then 'pending' else 'created' end,
    v_total,
    extensions.gen_random_uuid()
  )
  returning id into v_payment_intent_id;

  insert into public.order_status_events (order_id, status, note, actor_id)
  values (
    v_order_id,
    'pending_payment',
    case
      when p_payment_method = 'cash_on_delivery' then 'Cash on delivery selected'
      else 'Awaiting payment-provider confirmation'
    end,
    v_user_id
  );

  update public.shopping_carts
  set status = 'converted'
  where user_id = v_user_id
    and status = 'active';

  v_result := jsonb_build_object(
    'operation_id', v_operation.id,
    'order_id', v_order_id,
    'order_number', v_order_number,
    'status', 'pending_payment',
    'subtotal', v_subtotal,
    'delivery_fee', v_delivery_fee,
    'total', v_total,
    'currency', 'BDT',
    'payment_method', p_payment_method,
    'payment_intent_id', v_payment_intent_id,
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

-- Same standing as before: only the public wrappers are callable by a client.
-- public.place_order's grants are untouched.
revoke all on function private.place_order(
  jsonb, text, text, text, jsonb, text, text, uuid
) from public, anon, authenticated;

commit;
