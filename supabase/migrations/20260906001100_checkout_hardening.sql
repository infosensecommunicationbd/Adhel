begin;

-- Three checkout fixes found in the 6 September audit. Each function below
-- was copied from the INSTALLED body (pg_get_functiondef) and changed only
-- where the comments say; nothing else moved.
--
-- 1. private.handle_new_auth_user wrote the new user's email into customers
--    unconditionally, so anyone whose email the shop already knew (a guest
--    checkout, a counter sale) hit customers_email_unique and GoTrue answered
--    "Database error saving new user". The email is now written only when
--    it is free; public.ensure_my_customer adopts the existing row on the
--    first signed-in visit, from the verified auth.users email.
--
-- 2. private.place_order adopted an existing customer record whenever the
--    guest typed its email — an unverified value. A stranger could bind an
--    anonymous session to a known customer, upgrade it in place, and read
--    that customer's order history, dues and addresses. The adoption block
--    is removed: a guest always gets a fresh row, with the email stored only
--    if no other row holds it.
--
-- 3. public.place_order incremented coupons.times_used without a lock, so
--    two checkouts racing for the last use could both succeed. The coupon
--    row is locked before the final check and the increment refuses to pass
--    max_uses.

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
      -- Only when no customer already carries it: an existing record is
      -- adopted later by public.ensure_my_customer, never by failing here.
      case
        when new.email is not null and not exists (
          select 1
          from public.customers c
          where lower(c.email) = lower(new.email)
        ) then new.email
      end,
      nullif(new.raw_user_meta_data ->> 'full_name', '')
    );
  end if;

  return new;
end;
$$;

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
set search_path = ''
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

  -- A guest is a browser session until this moment: the signup trigger
  -- creates no customers row for an anonymous user, so the first order
  -- creates it here. The typed email is NOT used to adopt an existing
  -- customer — it is unverified, and adopting on it let a stranger take over
  -- a known customer's record. An existing record is adopted only by
  -- public.ensure_my_customer, from the verified auth.users email, once the
  -- shopper has signed in. The unique index on lower(email) means an email
  -- another customer already holds is simply not written: checkout must not
  -- fail on a typo in someone else's address.
  select id
  into v_customer_id
  from public.customers
  where user_id = v_user_id
  for update;

  v_email := nullif(lower(btrim(coalesce(p_email, ''))), '');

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

create or replace function public.place_order(
  items jsonb,
  customer_name text,
  email text,
  phone text,
  shipping_address jsonb,
  payment_method text,
  notes text,
  idempotency_key uuid,
  payment_reference text default null,
  payment_sender text default null,
  coupon_code text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
  v_order_id uuid;
  v_reference text := nullif(btrim(coalesce(payment_reference, '')), '');
  v_sender text := nullif(btrim(coalesce(payment_sender, '')), '');
  v_coupon text := upper(btrim(coalesce(coupon_code, '')));
  v_check jsonb;
  v_discount numeric(14, 2);
  v_total numeric(14, 2);
begin
  if payment_method not in ('cash_on_delivery', 'bkash') then
    raise exception using
      errcode = '22023',
      message = 'Storefront checkout supports cash on delivery and bKash only';
  end if;

  if lower(btrim(coalesce(shipping_address ->> 'city', ''))) <> 'dhaka' then
    raise exception using
      errcode = '22023',
      message = 'Storefront delivery is currently available in Dhaka only';
  end if;

  if payment_method = 'bkash' then
    if v_reference is null or v_sender is null then
      raise exception using
        errcode = '22023',
        message = 'A bKash transaction ID and the sending number are required';
    end if;

    if v_reference !~ '^[A-Za-z0-9]{6,20}$' then
      raise exception using
        errcode = '22023',
        message = 'That bKash transaction ID does not look right. Copy it from your bKash payment message.';
    end if;

    if regexp_replace(v_sender, '[^0-9]', '', 'g') !~ '^(880)?01[3-9][0-9]{8}$' then
      raise exception using
        errcode = '22023',
        message = 'Enter the bKash number you paid from, for example 01712345678';
    end if;

    if exists (
      select 1
      from public.payment_intents pi
      where pi.provider = 'bkash'
        and lower(pi.provider_reference) = lower(v_reference)
    ) then
      raise exception using
        errcode = '23505',
        message = 'That bKash transaction ID is already recorded against an order.';
    end if;
  else
    v_reference := null;
    v_sender := null;
  end if;

  if v_coupon <> '' then
    v_check := private.coupon_check(v_coupon, null);
    if v_check ->> 'status' <> 'ok' then
      raise exception using
        errcode = '22023',
        message = case v_check ->> 'status'
          when 'not_found' then 'That coupon code was not found'
          when 'expired' then 'That coupon has expired'
          when 'not_started' then 'That coupon is not valid yet'
          when 'exhausted' then 'That coupon has been used up'
          else 'That coupon is not available right now'
        end;
    end if;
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

  if v_reference is not null then
    update public.payment_intents pi
    set
      provider_reference = v_reference,
      metadata = pi.metadata || jsonb_build_object(
        'sender_msisdn', regexp_replace(v_sender, '[^0-9]', '', 'g'),
        'entered_by_customer', true
      )
    where pi.order_id = v_order_id
      and pi.provider = 'bkash';
  end if;

  if v_coupon <> '' and not coalesce((v_result ->> 'idempotent')::boolean, false) then
    -- Serialise checkouts racing for the same coupon: the lock is held until
    -- commit, so the check below sees the other transaction's increment.
    perform 1 from public.coupons where code = v_coupon for update;

    v_check := private.coupon_check(v_coupon, (v_result ->> 'subtotal')::numeric);
    if v_check ->> 'status' <> 'ok' then
      raise exception using
        errcode = '22023',
        message = case v_check ->> 'status'
          when 'min_subtotal' then 'Your basket is below the minimum for that coupon'
          when 'expired' then 'That coupon has expired'
          when 'exhausted' then 'That coupon has been used up'
          else 'That coupon is not available right now'
        end;
    end if;

    v_discount := (v_check ->> 'discount')::numeric;
    v_total := (v_result ->> 'subtotal')::numeric
      - v_discount
      + (v_result ->> 'delivery_fee')::numeric;

    update public.orders
    set discount = v_discount, total = v_total, coupon_code = v_coupon
    where id = v_order_id;

    update public.payment_intents
    set amount = v_total
    where order_id = v_order_id;

    update public.coupons
    set times_used = times_used + 1
    where code = v_coupon
      and (max_uses is null or times_used < max_uses);

    if not found then
      raise exception using
        errcode = '22023',
        message = 'That coupon has been used up';
    end if;

    v_result := v_result || jsonb_build_object(
      'discount', v_discount,
      'total', v_total,
      'coupon_code', v_coupon
    );
  end if;

  v_result := jsonb_set(
    v_result,
    '{reservation_expires_at}',
    'null'::jsonb,
    true
  );

  if v_reference is not null then
    v_result := v_result || jsonb_build_object('payment_reference', v_reference);
  end if;

  update public.commerce_operations
  set result = v_result
  where id = (v_result ->> 'operation_id')::uuid
    and operation_type = 'place_order'
    and status = 'completed';

  return v_result;
end;
$$;

commit;
