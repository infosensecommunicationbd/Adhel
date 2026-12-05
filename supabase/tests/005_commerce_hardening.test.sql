begin;

create extension if not exists pgtap with schema extensions;

select plan(28);

insert into auth.users (
  instance_id,
  id,
  aud,
  role,
  email,
  encrypted_password,
  email_confirmed_at,
  raw_app_meta_data,
  raw_user_meta_data,
  created_at,
  updated_at
)
values
  (
    '00000000-0000-0000-0000-000000000000',
    'a1000000-0000-0000-0000-000000000001',
    'authenticated',
    'authenticated',
    'commerce-hardening-admin@adhel.local',
    '',
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{"full_name":"Commerce Hardening Admin"}'::jsonb,
    now(),
    now()
  ),
  (
    '00000000-0000-0000-0000-000000000000',
    'a1000000-0000-0000-0000-000000000002',
    'authenticated',
    'authenticated',
    'commerce-hardening-customer@adhel.local',
    '',
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{"full_name":"Commerce Hardening Customer"}'::jsonb,
    now(),
    now()
  )
on conflict (id) do nothing;

update public.profiles
set role = 'admin', is_active = true
where id = 'a1000000-0000-0000-0000-000000000001';

insert into public.inventory_locations (id, code, name, created_at)
values (
  'a2000000-0000-0000-0000-000000000001',
  'MAIN',
  'Main fulfillment location',
  '2020-01-01 00:00:00+00'
)
on conflict (code) do update set is_active = true;

insert into public.inventory_locations (id, code, name, created_at)
values (
  'a2000000-0000-0000-0000-000000000002',
  'HARDENING-SECONDARY',
  'Secondary test location',
  '2020-01-02 00:00:00+00'
)
on conflict (code) do update set is_active = true;

insert into public.products (id, name, slug, status)
values
  (
    'a3000000-0000-0000-0000-000000000001',
    'Location Scoped Product',
    'location-scoped-product-test',
    'active'
  ),
  (
    'a3000000-0000-0000-0000-000000000002',
    'Expiring Reservation Product',
    'expiring-reservation-product-test',
    'active'
  )
on conflict (id) do nothing;

insert into public.product_variants (
  id,
  product_id,
  name,
  sku,
  price,
  weighted_average_cost,
  status
)
values
  (
    'a4000000-0000-0000-0000-000000000001',
    'a3000000-0000-0000-0000-000000000001',
    'Default',
    'HARDEN-LOCATION-001',
    100,
    70,
    'active'
  ),
  (
    'a4000000-0000-0000-0000-000000000002',
    'a3000000-0000-0000-0000-000000000002',
    'Default',
    'HARDEN-EXPIRY-001',
    125,
    80,
    'active'
  )
on conflict (id) do nothing;

insert into public.inventory_balances (
  variant_id,
  location_id,
  on_hand,
  reserved
)
values
  (
    'a4000000-0000-0000-0000-000000000001',
    (select id from public.inventory_locations where code = 'MAIN'),
    3,
    0
  ),
  (
    'a4000000-0000-0000-0000-000000000001',
    (select id from public.inventory_locations where code = 'HARDENING-SECONDARY'),
    99,
    0
  ),
  (
    'a4000000-0000-0000-0000-000000000002',
    (select id from public.inventory_locations where code = 'MAIN'),
    10,
    6
  )
on conflict (variant_id, location_id) do update set
  on_hand = excluded.on_hand,
  reserved = excluded.reserved,
  damaged = 0;

select ok(
  not has_function_privilege(
    'authenticated',
    'public.reserve_order_item(uuid,uuid,numeric,timestamptz,uuid)',
    'EXECUTE'
  ),
  'authenticated shoppers cannot execute the public reservation primitive'
);

select ok(
  not has_function_privilege(
    'authenticated',
    'public.release_reservation(uuid,numeric,text,uuid)',
    'EXECUTE'
  ),
  'authenticated shoppers cannot execute the public reservation release primitive'
);

select ok(
  not has_function_privilege(
    'authenticated',
    'private.reserve_order_item(uuid,uuid,numeric,timestamptz,uuid)',
    'EXECUTE'
  ),
  'authenticated shoppers cannot bypass the public boundary through private.reserve_order_item'
);

select ok(
  not has_function_privilege(
    'authenticated',
    'private.release_reservation(uuid,numeric,text,uuid)',
    'EXECUTE'
  ),
  'authenticated shoppers cannot bypass the public boundary through private.release_reservation'
);

select is(
  private.default_fulfillment_location_id(),
  (select id from public.inventory_locations where code = 'MAIN'),
  'the shared fulfillment selector chooses active MAIN first'
);

select is(
  (
    select (entry ->> 'available')::numeric
    from jsonb_array_elements(private.get_storefront_catalog()) entry
    where entry ->> 'sku' = 'HARDEN-LOCATION-001'
  ),
  3::numeric,
  'catalog availability comes only from the fulfillment location'
);

select set_config(
  'request.jwt.claims',
  '{"sub":"a1000000-0000-0000-0000-000000000002","role":"authenticated"}',
  true
);

insert into public.shopping_carts (
  id,
  user_id
)
values (
  'a5000000-0000-0000-0000-000000000001',
  'a1000000-0000-0000-0000-000000000002'
);

insert into public.shopping_cart_items (cart_id, variant_id, quantity)
values (
  'a5000000-0000-0000-0000-000000000001',
  'a4000000-0000-0000-0000-000000000001',
  1
);

select is(
  (
    public.get_my_cart()
    -> 'lines'
    -> 0
    ->> 'available'
  )::numeric,
  3::numeric,
  'cart availability uses the same fulfillment location as the catalog'
);

select throws_ok(
  $$
    select public.place_order(
      '[]'::jsonb,
      'Checkout Test',
      'checkout-test@adhel.local',
      '01000000000',
      '{"address_line_1":"Test","city":"Dhaka"}'::jsonb,
      'card',
      null,
      'a6000000-0000-0000-0000-000000000001'
    )
  $$,
  '22023',
  'Storefront checkout currently supports cash on delivery only',
  'the customer checkout boundary rejects unconnected digital payments'
);

insert into public.orders (
  id,
  order_number,
  customer_id,
  fulfillment_location_id,
  status,
  subtotal,
  total,
  shipping_address,
  reservation_expires_at
)
values (
  'a7000000-0000-0000-0000-000000000001',
  'HARDEN-EXPIRED-CUSTOMER',
  (
    select id from public.customers
    where user_id = 'a1000000-0000-0000-0000-000000000002'
  ),
  (select id from public.inventory_locations where code = 'MAIN'),
  'pending_payment',
  500,
  580,
  '{"address_line_1":"Test road","city":"Dhaka"}'::jsonb,
  now() - interval '5 minutes'
);

insert into public.order_items (
  id,
  order_id,
  variant_id,
  product_name,
  variant_name,
  sku,
  quantity,
  reserved_quantity,
  unit_price,
  unit_cost
)
values (
  'a8000000-0000-0000-0000-000000000001',
  'a7000000-0000-0000-0000-000000000001',
  'a4000000-0000-0000-0000-000000000002',
  'Expiring Reservation Product',
  'Default',
  'HARDEN-EXPIRY-001',
  4,
  4,
  125,
  80
);

insert into public.inventory_reservations (
  id,
  order_id,
  order_item_id,
  variant_id,
  location_id,
  quantity,
  expires_at
)
values (
  'a9000000-0000-0000-0000-000000000001',
  'a7000000-0000-0000-0000-000000000001',
  'a8000000-0000-0000-0000-000000000001',
  'a4000000-0000-0000-0000-000000000002',
  (select id from public.inventory_locations where code = 'MAIN'),
  4,
  now() - interval '5 minutes'
);

insert into public.payment_intents (
  id,
  order_id,
  provider,
  status,
  amount,
  idempotency_key
)
values (
  'aa000000-0000-0000-0000-000000000001',
  'a7000000-0000-0000-0000-000000000001',
  'card',
  'pending',
  580,
  'ab000000-0000-0000-0000-000000000001'
);

/* An equally old COD reservation is a real accepted order and must remain
   untouched. Only an explicitly expirable online-payment attempt is eligible
   for the cleanup worker. */
insert into public.orders (
  id,
  order_number,
  customer_id,
  fulfillment_location_id,
  status,
  subtotal,
  total,
  shipping_address,
  reservation_expires_at
)
values (
  'a7000000-0000-0000-0000-000000000005',
  'HARDEN-EXPIRED-COD',
  (
    select id from public.customers
    where user_id = 'a1000000-0000-0000-0000-000000000002'
  ),
  (select id from public.inventory_locations where code = 'MAIN'),
  'pending_payment',
  250,
  330,
  '{"address_line_1":"Test road","city":"Dhaka"}'::jsonb,
  now() - interval '5 minutes'
);

insert into public.order_items (
  id,
  order_id,
  variant_id,
  product_name,
  variant_name,
  sku,
  quantity,
  reserved_quantity,
  unit_price,
  unit_cost
)
values (
  'a8000000-0000-0000-0000-000000000002',
  'a7000000-0000-0000-0000-000000000005',
  'a4000000-0000-0000-0000-000000000002',
  'Expiring Reservation Product',
  'Default',
  'HARDEN-EXPIRY-001',
  2,
  2,
  125,
  80
);

insert into public.inventory_reservations (
  id,
  order_id,
  order_item_id,
  variant_id,
  location_id,
  quantity,
  expires_at
)
values (
  'a9000000-0000-0000-0000-000000000002',
  'a7000000-0000-0000-0000-000000000005',
  'a8000000-0000-0000-0000-000000000002',
  'a4000000-0000-0000-0000-000000000002',
  (select id from public.inventory_locations where code = 'MAIN'),
  2,
  now() - interval '5 minutes'
);

insert into public.payment_intents (
  id,
  order_id,
  provider,
  status,
  amount,
  idempotency_key
)
values (
  'aa000000-0000-0000-0000-000000000002',
  'a7000000-0000-0000-0000-000000000005',
  'cash_on_delivery',
  'pending',
  330,
  'ab000000-0000-0000-0000-000000000002'
);

select is(
  (
    select order_source
    from public.orders
    where id = 'a7000000-0000-0000-0000-000000000001'
  ),
  'storefront',
  'orders created by a customer identity are marked as storefront orders'
);

select set_config(
  'request.jwt.claims',
  '{"sub":"a1000000-0000-0000-0000-000000000001","role":"authenticated"}',
  true
);

insert into public.orders (
  id,
  order_number,
  customer_id,
  fulfillment_location_id,
  status,
  total,
  reservation_expires_at
)
values (
  'a7000000-0000-0000-0000-000000000002',
  'HARDEN-EXPIRED-STAFF',
  (
    select id from public.customers
    where user_id = 'a1000000-0000-0000-0000-000000000002'
  ),
  (select id from public.inventory_locations where code = 'MAIN'),
  'pending_payment',
  100,
  now() - interval '1 day'
);

select is(
  (
    select order_source
    from public.orders
    where id = 'a7000000-0000-0000-0000-000000000002'
  ),
  'staff',
  'orders created by staff are marked as staff orders'
);

select set_config(
  'request.jwt.claims',
  '{"sub":"a1000000-0000-0000-0000-000000000002","role":"authenticated"}',
  true
);

insert into public.orders (
  id,
  order_number,
  customer_id,
  fulfillment_location_id,
  status,
  total,
  reservation_expires_at
)
values
  (
    'a7000000-0000-0000-0000-000000000003',
    'HARDEN-EXPIRED-PAID',
    (
      select id from public.customers
      where user_id = 'a1000000-0000-0000-0000-000000000002'
    ),
    (select id from public.inventory_locations where code = 'MAIN'),
    'paid',
    100,
    now() - interval '1 day'
  ),
  (
    'a7000000-0000-0000-0000-000000000004',
    'HARDEN-EXPIRED-PROCESSING',
    (
      select id from public.customers
      where user_id = 'a1000000-0000-0000-0000-000000000002'
    ),
    (select id from public.inventory_locations where code = 'MAIN'),
    'processing',
    100,
    now() - interval '1 day'
  );

select set_config(
  'request.jwt.claims',
  '{"sub":"a1000000-0000-0000-0000-000000000001","role":"authenticated"}',
  true
);

create temporary table commerce_expiry_result as
select public.expire_abandoned_customer_orders(100) as result;

select is(
  (select (result ->> 'expired_orders')::integer from commerce_expiry_result),
  1,
  'one eligible abandoned storefront order expires'
);

select is(
  (
    select status
    from public.orders
    where id = 'a7000000-0000-0000-0000-000000000001'
  ),
  'cancelled'::public.order_status,
  'the expired storefront order is cancelled'
);

select is(
  (
    select status
    from public.payment_intents
    where id = 'aa000000-0000-0000-0000-000000000001'
  ),
  'cancelled',
  'the open payment intent is cancelled'
);

select is(
  (
    select status
    from public.inventory_reservations
    where id = 'a9000000-0000-0000-0000-000000000001'
  ),
  'expired'::public.reservation_status,
  'the reservation records an expired terminal state'
);

select is(
  (
    select released_quantity
    from public.inventory_reservations
    where id = 'a9000000-0000-0000-0000-000000000001'
  ),
  4::numeric,
  'the full unfulfilled reservation quantity is released'
);

select is(
  (
    select reserved_quantity
    from public.order_items
    where id = 'a8000000-0000-0000-0000-000000000001'
  ),
  0::numeric,
  'the order line no longer reports reserved units'
);

select is(
  (
    select reserved
    from public.inventory_balances
    where variant_id = 'a4000000-0000-0000-0000-000000000002'
      and location_id = (
        select id from public.inventory_locations where code = 'MAIN'
      )
  ),
  2::numeric,
  'only the online-payment reservation is released from the balance'
);

select is(
  (select status from public.orders where id = 'a7000000-0000-0000-0000-000000000005'),
  'pending_payment'::public.order_status,
  'an expired COD order is not cancelled'
);

select is(
  (select status from public.payment_intents where id = 'aa000000-0000-0000-0000-000000000002'),
  'pending',
  'the COD payment intent remains pending'
);

select is(
  (select status from public.inventory_reservations where id = 'a9000000-0000-0000-0000-000000000002'),
  'active'::public.reservation_status,
  'the COD stock reservation remains active'
);

select is(
  (select released_quantity from public.inventory_reservations where id = 'a9000000-0000-0000-0000-000000000002'),
  0::numeric,
  'the COD reservation quantity remains untouched'
);

select is(
  (
    select count(*)
    from public.stock_movements
    where reference_type = 'order_expiration'
      and reference_id = 'a7000000-0000-0000-0000-000000000001'
      and movement_type = 'reservation_release'
  ),
  1::bigint,
  'expiration creates one immutable reservation-release movement'
);

select is(
  (
    select count(*)
    from public.audit_events
    where event_type = 'storefront_order_expired'
      and entity_id = 'a7000000-0000-0000-0000-000000000001'
  ),
  1::bigint,
  'expiration creates an explicit system audit event'
);

select is(
  (
    select status
    from public.orders
    where id = 'a7000000-0000-0000-0000-000000000002'
  ),
  'pending_payment'::public.order_status,
  'an expired staff POS order is not cancelled'
);

select is(
  (
    select status
    from public.orders
    where id = 'a7000000-0000-0000-0000-000000000003'
  ),
  'paid'::public.order_status,
  'a paid customer order is not expired'
);

select is(
  (
    select status
    from public.orders
    where id = 'a7000000-0000-0000-0000-000000000004'
  ),
  'processing'::public.order_status,
  'a processing customer order is not expired'
);

select is(
  (
    public.expire_abandoned_customer_orders(100)
    ->> 'expired_orders'
  )::integer,
  0,
  're-running the expiry function is idempotent'
);

select is(
  (
    select count(*)
    from public.stock_movements
    where reference_type = 'order_expiration'
      and reference_id = 'a7000000-0000-0000-0000-000000000001'
  ),
  1::bigint,
  'an idempotent re-run does not duplicate the inventory movement'
);

select * from finish();
rollback;
