begin;

create extension if not exists pgtap with schema extensions;

select plan(32);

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
    'b1000000-0000-0000-0000-000000000001',
    'authenticated',
    'authenticated',
    'orders-page-admin@adhel.local',
    '',
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{"full_name":"Orders Page Admin"}'::jsonb,
    now(),
    now()
  ),
  (
    '00000000-0000-0000-0000-000000000000',
    'b1000000-0000-0000-0000-000000000002',
    'authenticated',
    'authenticated',
    'orders-page-customer@adhel.local',
    '',
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{"full_name":"Orders Page Customer"}'::jsonb,
    now(),
    now()
  )
on conflict (id) do nothing;

update public.profiles
set role = 'admin', is_active = true
where id = 'b1000000-0000-0000-0000-000000000001';

insert into public.inventory_locations (id, code, name, created_at)
values (
  'b2000000-0000-0000-0000-000000000001',
  'MAIN',
  'Main fulfillment location',
  '2020-01-01 00:00:00+00'
)
on conflict (code) do update set is_active = true;

insert into public.products (id, name, slug, status)
values (
  'b3000000-0000-0000-0000-000000000001',
  'Paged Order Product',
  'paged-order-product-test',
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
    'b4000000-0000-0000-0000-000000000001',
    'b3000000-0000-0000-0000-000000000001',
    'One',
    'PAGE-REPORT-001',
    100,
    60,
    'active'
  ),
  (
    'b4000000-0000-0000-0000-000000000002',
    'b3000000-0000-0000-0000-000000000001',
    'Two',
    'PAGE-REPORT-002',
    50,
    20,
    'active'
  )
on conflict (id) do nothing;

insert into public.customers (
  id,
  email,
  phone,
  full_name
)
values (
  'b5000000-0000-0000-0000-000000000001',
  'real-customer@adhel.local',
  '01700000000',
  'Real Customer'
)
on conflict (id) do update set
  email = excluded.email,
  phone = excluded.phone,
  full_name = excluded.full_name;

select set_config(
  'request.jwt.claims',
  '{"sub":"b1000000-0000-0000-0000-000000000001","role":"authenticated"}',
  true
);

insert into public.orders (
  id,
  order_number,
  customer_id,
  fulfillment_location_id,
  status,
  subtotal,
  delivery_fee,
  total,
  shipping_address,
  notes,
  created_at
)
values
  (
    'b6000000-0000-0000-0000-000000000001',
    'PAGE-TEST-001',
    'b5000000-0000-0000-0000-000000000001',
    (select id from public.inventory_locations where code = 'MAIN'),
    'pending_payment',
    350,
    80,
    430,
    '{"recipient_name":"Real Customer","phone":"01700000000","address_line_1":"42 Complete Street","address_line_2":"Floor 3","area":"Dhanmondi","city":"Dhaka","postal_code":"1209"}'::jsonb,
    'Keep the complete delivery note',
    '2097-01-03 10:00:00+00'
  ),
  (
    'b6000000-0000-0000-0000-000000000002',
    'PAGE-TEST-002',
    'b5000000-0000-0000-0000-000000000001',
    (select id from public.inventory_locations where code = 'MAIN'),
    'processing',
    100,
    0,
    100,
    '{"address_line_1":"Second Street","city":"Dhaka"}'::jsonb,
    null,
    '2097-01-02 10:00:00+00'
  ),
  (
    'b6000000-0000-0000-0000-000000000003',
    'PAGE-TEST-003',
    'b5000000-0000-0000-0000-000000000001',
    (select id from public.inventory_locations where code = 'MAIN'),
    'fulfilled',
    50,
    0,
    50,
    '{"address_line_1":"Third Street","city":"Dhaka"}'::jsonb,
    null,
    '2097-01-01 10:00:00+00'
  );

insert into public.order_items (
  id,
  order_id,
  variant_id,
  product_name,
  variant_name,
  sku,
  quantity,
  unit_price,
  unit_cost
)
values
  (
    'b7000000-0000-0000-0000-000000000001',
    'b6000000-0000-0000-0000-000000000001',
    'b4000000-0000-0000-0000-000000000001',
    'Paged Order Product',
    'One',
    'PAGE-REPORT-001',
    2,
    100,
    60
  ),
  (
    'b7000000-0000-0000-0000-000000000002',
    'b6000000-0000-0000-0000-000000000001',
    'b4000000-0000-0000-0000-000000000002',
    'Paged Order Product',
    'Two',
    'PAGE-REPORT-002',
    3,
    50,
    20
  ),
  (
    'b7000000-0000-0000-0000-000000000003',
    'b6000000-0000-0000-0000-000000000002',
    'b4000000-0000-0000-0000-000000000001',
    'Paged Order Product',
    'One',
    'PAGE-REPORT-001',
    1,
    100,
    60
  ),
  (
    'b7000000-0000-0000-0000-000000000004',
    'b6000000-0000-0000-0000-000000000003',
    'b4000000-0000-0000-0000-000000000002',
    'Paged Order Product',
    'Two',
    'PAGE-REPORT-002',
    1,
    50,
    20
  );

insert into public.payment_intents (
  id,
  order_id,
  provider,
  status,
  amount,
  currency,
  provider_reference,
  idempotency_key,
  metadata,
  created_at
)
values (
  'b8000000-0000-0000-0000-000000000001',
  'b6000000-0000-0000-0000-000000000001',
  'card',
  'pending',
  430,
  'BDT',
  'PAGE-PAYMENT-REF',
  'b9000000-0000-0000-0000-000000000001',
  '{"terminal":"front"}'::jsonb,
  '2097-01-03 10:01:00+00'
);

select has_function(
  'public',
  'get_staff_orders',
  'the compatibility staff orders RPC still exists'
);

select has_function(
  'public',
  'get_staff_orders_page',
  'the paginated staff orders RPC exists'
);

select has_function(
  'public',
  'set_staff_order_notes',
  'the explicit staff order note RPC exists'
);

create temporary table staff_order_page_one as
select public.get_staff_orders_page(1, 2, 'PAGE-TEST', null) as result;

select is(
  (
    select (result -> 'pagination' ->> 'total')::integer
    from staff_order_page_one
  ),
  3,
  'pagination reports the complete filtered order count'
);

select is(
  (
    select jsonb_array_length(result -> 'data')
    from staff_order_page_one
  ),
  2,
  'the first page respects page_size'
);

select is(
  (
    select (result -> 'pagination' ->> 'total_pages')::integer
    from staff_order_page_one
  ),
  2,
  'pagination reports the correct number of pages'
);

select is(
  jsonb_array_length(
    public.get_staff_orders_page(2, 2, 'PAGE-TEST', null) -> 'data'
  ),
  1,
  'the second page returns the remaining order'
);

select is(
  (
    select result -> 'data' -> 0 ->> 'customer_id'
    from staff_order_page_one
  ),
  'b5000000-0000-0000-0000-000000000001',
  'the order feed returns the stable customer identifier'
);

select is(
  (
    select result -> 'data' -> 0 ->> 'phone'
    from staff_order_page_one
  ),
  '01700000000',
  'the order feed returns the real customer phone'
);

select is(
  (
    select result -> 'data' -> 0 ->> 'email'
    from staff_order_page_one
  ),
  'real-customer@adhel.local',
  'the order feed returns the real customer email'
);

select is(
  (
    select
      result -> 'data' -> 0 -> 'shipping_address' ->> 'address_line_1'
    from staff_order_page_one
  ),
  '42 Complete Street',
  'the order feed returns the full structured shipping address'
);

select is(
  (
    select result -> 'data' -> 0 ->> 'notes'
    from staff_order_page_one
  ),
  'Keep the complete delivery note',
  'the order feed returns order notes without fabricating a value'
);

select is(
  (
    select (result -> 'data' -> 0 ->> 'item_line_count')::integer
    from staff_order_page_one
  ),
  2,
  'the order feed returns the number of distinct lines'
);

select is(
  (
    select (result -> 'data' -> 0 ->> 'item_quantity')::numeric
    from staff_order_page_one
  ),
  5::numeric,
  'the order feed separately returns the total item quantity'
);

select is(
  (
    select result -> 'data' -> 0 ->> 'payment_method'
    from staff_order_page_one
  ),
  'card',
  'the order feed returns the latest real payment provider'
);

select is(
  (
    select result -> 'data' -> 0 ->> 'payment_status'
    from staff_order_page_one
  ),
  'pending',
  'the order feed returns the latest real payment state'
);

select is(
  (
    select (result -> 'data' -> 0 ->> 'payment_amount')::numeric
    from staff_order_page_one
  ),
  430::numeric,
  'the order feed returns the payment amount'
);

select is(
  public.set_staff_order_notes(
    'b6000000-0000-0000-0000-000000000001',
    'Manager replacement note'
  ) ->> 'notes',
  'Manager replacement note',
  'an administrator can replace an order note explicitly'
);

select is(
  (
    public.set_staff_order_notes(
      'b6000000-0000-0000-0000-000000000001',
      '   '
    ) ->> 'notes'
  ) is null,
  true,
  'a blank explicit note update stores NULL'
);

select is(
  (
    select count(*)
    from public.audit_events
    where event_type = 'staff_order_notes_updated'
      and entity_id = 'b6000000-0000-0000-0000-000000000001'
  ),
  2::bigint,
  'each explicit order note change is audited'
);

select throws_ok(
  $$ select public.get_staff_orders_page(1, 101, null, null) $$,
  '22023',
  'Page size must be between 1 and 100',
  'the staff order feed enforces a bounded page size'
);

select set_config(
  'request.jwt.claims',
  '{"sub":"b1000000-0000-0000-0000-000000000002","role":"authenticated"}',
  true
);

update public.profiles
set role = 'staff'
where id = 'b1000000-0000-0000-0000-000000000002';

select throws_ok(
  $$
    select public.set_staff_order_notes(
      'b6000000-0000-0000-0000-000000000001',
      'Staff should not write this'
    )
  $$,
  '42501',
  'Only an administrator or manager can update order notes',
  'ordinary staff cannot update order notes'
);

update public.profiles
set role = 'customer'
where id = 'b1000000-0000-0000-0000-000000000002';

select throws_ok(
  $$ select public.get_staff_orders_page(1, 20, null, null) $$,
  '42501',
  'A staff role is required',
  'a customer cannot read the staff order feed'
);

select set_config(
  'request.jwt.claims',
  '{"sub":"b1000000-0000-0000-0000-000000000001","role":"authenticated"}',
  true
);

insert into public.orders (
  id,
  order_number,
  customer_id,
  fulfillment_location_id,
  status,
  subtotal,
  discount,
  delivery_fee,
  tax,
  total,
  created_at
)
values
  (
    'ba000000-0000-0000-0000-000000000001',
    'REPORT-PAID',
    'b5000000-0000-0000-0000-000000000001',
    (select id from public.inventory_locations where code = 'MAIN'),
    'paid',
    100,
    20,
    10,
    5,
    95,
    '2098-01-03 00:00:00+00'
  ),
  (
    'ba000000-0000-0000-0000-000000000002',
    'REPORT-PROCESSING',
    'b5000000-0000-0000-0000-000000000001',
    (select id from public.inventory_locations where code = 'MAIN'),
    'processing',
    200,
    0,
    0,
    0,
    200,
    '2098-01-04 00:00:00+00'
  ),
  (
    'ba000000-0000-0000-0000-000000000003',
    'REPORT-FULFILLED',
    'b5000000-0000-0000-0000-000000000001',
    (select id from public.inventory_locations where code = 'MAIN'),
    'fulfilled',
    150,
    0,
    0,
    0,
    150,
    '2098-01-05 00:00:00+00'
  ),
  (
    'ba000000-0000-0000-0000-000000000004',
    'REPORT-PENDING-EXCLUDED',
    'b5000000-0000-0000-0000-000000000001',
    (select id from public.inventory_locations where code = 'MAIN'),
    'pending_payment',
    1000,
    0,
    0,
    0,
    1000,
    '2098-01-06 00:00:00+00'
  ),
  (
    'ba000000-0000-0000-0000-000000000005',
    'REPORT-REFUNDED-EXCLUDED',
    'b5000000-0000-0000-0000-000000000001',
    (select id from public.inventory_locations where code = 'MAIN'),
    'refunded',
    1000,
    0,
    0,
    0,
    1000,
    '2098-01-07 00:00:00+00'
  ),
  (
    'ba000000-0000-0000-0000-000000000006',
    'REPORT-DHAKA-MONTH-BOUNDARY',
    'b5000000-0000-0000-0000-000000000001',
    (select id from public.inventory_locations where code = 'MAIN'),
    'paid',
    50,
    0,
    0,
    0,
    50,
    /* 02:00 on 1 February in Dhaka, but still 31 January in UTC. */
    '2098-01-31 20:00:00+00'
  );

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
values
  (
    'ba000000-0000-0000-0000-000000000001',
    'b4000000-0000-0000-0000-000000000001',
    'Paged Order Product',
    'One',
    'PAGE-REPORT-001',
    1,
    100,
    60
  ),
  (
    'ba000000-0000-0000-0000-000000000002',
    'b4000000-0000-0000-0000-000000000001',
    'Paged Order Product',
    'One',
    'PAGE-REPORT-001',
    2,
    100,
    60
  ),
  (
    'ba000000-0000-0000-0000-000000000003',
    'b4000000-0000-0000-0000-000000000002',
    'Paged Order Product',
    'Two',
    'PAGE-REPORT-002',
    3,
    50,
    20
  ),
  (
    'ba000000-0000-0000-0000-000000000004',
    'b4000000-0000-0000-0000-000000000001',
    'Paged Order Product',
    'One',
    'PAGE-REPORT-001',
    10,
    100,
    10
  ),
  (
    'ba000000-0000-0000-0000-000000000005',
    'b4000000-0000-0000-0000-000000000001',
    'Paged Order Product',
    'One',
    'PAGE-REPORT-001',
    10,
    100,
    10
  ),
  (
    'ba000000-0000-0000-0000-000000000006',
    'b4000000-0000-0000-0000-000000000001',
    'Paged Order Product',
    'One',
    'PAGE-REPORT-001',
    1,
    50,
    30
  );

insert into public.suppliers (id, name)
values ('bb000000-0000-0000-0000-000000000001', 'Report Supplier')
on conflict (id) do nothing;

insert into public.purchase_orders (
  id,
  order_number,
  supplier_id,
  destination_location_id,
  status,
  subtotal,
  created_by,
  created_at
)
values (
  'bc000000-0000-0000-0000-000000000001',
  'REPORT-PO-001',
  'bb000000-0000-0000-0000-000000000001',
  (select id from public.inventory_locations where code = 'MAIN'),
  'partially_received',
  250,
  'b1000000-0000-0000-0000-000000000001',
  '2098-01-08 00:00:00+00'
)
on conflict (id) do nothing;

insert into public.purchase_order_items (
  id,
  purchase_order_id,
  variant_id,
  quantity_ordered,
  quantity_received,
  unit_cost
)
values (
  'bd000000-0000-0000-0000-000000000001',
  'bc000000-0000-0000-0000-000000000001',
  'b4000000-0000-0000-0000-000000000001',
  10,
  4,
  25
)
on conflict (id) do nothing;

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
  'be000000-0000-0000-0000-000000000001',
  'be000000-0000-0000-0000-000000000002',
  'b1000000-0000-0000-0000-000000000001',
  'receipt',
  'report-receipt-fixture',
  'completed',
  '{}'::jsonb,
  '2098-01-31 20:00:00+00'
);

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
  idempotency_key,
  created_at
)
values (
  'bf000000-0000-0000-0000-000000000001',
  'be000000-0000-0000-0000-000000000001',
  'b4000000-0000-0000-0000-000000000001',
  (select id from public.inventory_locations where code = 'MAIN'),
  'receipt',
  4,
  4,
  0,
  0,
  0,
  0,
  4,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  4,
  'b1000000-0000-0000-0000-000000000001',
  'purchase_order',
  'bc000000-0000-0000-0000-000000000001',
  'bf000000-0000-0000-0000-000000000002',
  '2098-01-31 20:00:00+00'
);

insert into public.purchase_order_receipts (
  id,
  receipt_number,
  purchase_order_id,
  location_id,
  received_by,
  received_at
)
values (
  'c1000000-0000-0000-0000-000000000001',
  'REPORT-RCV-001',
  'bc000000-0000-0000-0000-000000000001',
  (select id from public.inventory_locations where code = 'MAIN'),
  'b1000000-0000-0000-0000-000000000001',
  /* 02:00 on 1 February in Dhaka, but still 31 January in UTC. */
  '2098-01-31 20:00:00+00'
);

insert into public.purchase_order_receipt_items (
  id,
  receipt_id,
  purchase_order_item_id,
  stock_movement_id,
  quantity_received,
  unit_cost
)
values (
  'c2000000-0000-0000-0000-000000000001',
  'c1000000-0000-0000-0000-000000000001',
  'bd000000-0000-0000-0000-000000000001',
  'bf000000-0000-0000-0000-000000000001',
  4,
  25
);

create temporary table monthly_actuals_result as
select entry
from jsonb_array_elements(public.get_monthly_report()) entry
where entry ->> 'month' = '2098-01';

create temporary table monthly_receipt_actuals_result as
select entry
from jsonb_array_elements(public.get_monthly_report()) entry
where entry ->> 'month' = '2098-02';

select is(
  (select (entry ->> 'orders')::integer from monthly_actuals_result),
  3,
  'monthly orders count only paid and operationally accepted sales'
);

select is(
  (select (entry ->> 'revenue')::numeric from monthly_actuals_result),
  445::numeric,
  'revenue uses recognized order totals including recorded fees and discounts'
);

select is(
  (select (entry ->> 'cogs')::numeric from monthly_actuals_result),
  240::numeric,
  'cost of goods includes only the recognized sales'
);

select is(
  (select (entry ->> 'profit')::numeric from monthly_actuals_result),
  205::numeric,
  'profit uses recognized order totals and snapshotted cost'
);

select is(
  (select (entry ->> 'units_sold')::numeric from monthly_actuals_result),
  6::numeric,
  'units sold excludes pending and refunded quantities'
);

select is(
  (select (entry ->> 'purchases')::numeric from monthly_actuals_result),
  0::numeric,
  'the Dhaka-February receipt does not count in January'
);

select is(
  (select (entry ->> 'orders')::integer from monthly_receipt_actuals_result),
  1,
  'a sale at 02:00 on 1 February Dhaka is grouped into February'
);

select is(
  (select (entry ->> 'revenue')::numeric from monthly_receipt_actuals_result),
  50::numeric,
  'the Dhaka month boundary carries the recognized sale total into February'
);

select is(
  (select (entry ->> 'purchases')::numeric from monthly_receipt_actuals_result),
  100::numeric,
  'a receipt at 02:00 on 1 February Dhaka is grouped into February'
);

select * from finish();
rollback;
