begin;

create extension if not exists pgtap with schema extensions;

select plan(15);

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
values (
  '00000000-0000-0000-0000-000000000000',
  'a1000000-0000-0000-0000-000000000001',
  'authenticated',
  'authenticated',
  'purchasing-test@adhel.local',
  '',
  now(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  '{"full_name":"Purchasing Test"}'::jsonb,
  now(),
  now()
)
on conflict (id) do nothing;

update public.profiles
set role = 'admin', is_active = true
where id = 'a1000000-0000-0000-0000-000000000001';

insert into public.inventory_locations (id, code, name)
values (
  'a2000000-0000-0000-0000-000000000001',
  'TEST-PO',
  'Purchase Order Test Location'
)
on conflict (id) do nothing;

insert into public.products (id, name, slug, status)
values (
  'a3000000-0000-0000-0000-000000000001',
  'Purchase Order Test Product',
  'purchase-order-test-product',
  'active'
)
on conflict (id) do nothing;

insert into public.product_variants (
  id,
  product_id,
  name,
  sku,
  status,
  weighted_average_cost
)
values (
  'a4000000-0000-0000-0000-000000000001',
  'a3000000-0000-0000-0000-000000000001',
  'Default',
  'TEST-PO-001',
  'active',
  10
)
on conflict (id) do nothing;

insert into public.suppliers (id, name, is_active)
values (
  'a5000000-0000-0000-0000-000000000001',
  'Purchase Order Test Supplier',
  true
)
on conflict (id) do nothing;

select set_config(
  'request.jwt.claims',
  '{"sub":"a1000000-0000-0000-0000-000000000001","role":"authenticated"}',
  true
);

select is(
  public.create_purchase_order(
    'a5000000-0000-0000-0000-000000000001',
    'a2000000-0000-0000-0000-000000000001',
    current_date + 7,
    'Test purchase order',
    '[{"variant_id":"a4000000-0000-0000-0000-000000000001","quantity":5,"unit_cost":12}]'::jsonb,
    'a6000000-0000-0000-0000-000000000001'
  ) ->> 'status',
  'draft',
  'a manager can create a draft purchase order'
);

select is(
  (
    select count(*)
    from public.purchase_order_items
    where purchase_order_id = (
      select purchase_order_id
      from public.purchase_order_operations
      where idempotency_key = 'a6000000-0000-0000-0000-000000000001'
    )
  ),
  1::bigint,
  'purchase-order lines are created in the same transaction'
);

select is(
  (
    select subtotal
    from public.purchase_orders
    where id = (
      select purchase_order_id
      from public.purchase_order_operations
      where idempotency_key = 'a6000000-0000-0000-0000-000000000001'
    )
  ),
  60::numeric,
  'the purchase-order subtotal is calculated from its lines'
);

select is(
  (
    public.create_purchase_order(
      'a5000000-0000-0000-0000-000000000001',
      'a2000000-0000-0000-0000-000000000001',
      current_date + 7,
      'Test purchase order',
      '[{"variant_id":"a4000000-0000-0000-0000-000000000001","quantity":5,"unit_cost":12}]'::jsonb,
      'a6000000-0000-0000-0000-000000000001'
    ) ->> 'idempotent'
  )::boolean,
  true,
  'a duplicate purchase-order request returns its original result'
);

select is(
  (
    select count(*)
    from public.purchase_order_operations
    where idempotency_key = 'a6000000-0000-0000-0000-000000000001'
  ),
  1::bigint,
  'a duplicate request creates one purchase-order operation'
);

select throws_ok(
  $$
    select public.create_purchase_order(
      'a5000000-0000-0000-0000-000000000001',
      'a2000000-0000-0000-0000-000000000001',
      current_date + 7,
      'Changed purchase order',
      '[{"variant_id":"a4000000-0000-0000-0000-000000000001","quantity":6,"unit_cost":12}]'::jsonb,
      'a6000000-0000-0000-0000-000000000001'
    )
  $$,
  '23505',
  'The idempotency key was already used for a different purchase-order request',
  'a purchase-order key cannot be reused for different input'
);

select is(
  public.update_purchase_order_status(
    (
      select purchase_order_id
      from public.purchase_order_operations
      where idempotency_key = 'a6000000-0000-0000-0000-000000000001'
    ),
    'submitted',
    'a6000000-0000-0000-0000-000000000002'
  ) ->> 'status',
  'submitted',
  'a draft purchase order can be submitted'
);

select is(
  public.update_purchase_order_status(
    (
      select purchase_order_id
      from public.purchase_order_operations
      where idempotency_key = 'a6000000-0000-0000-0000-000000000001'
    ),
    'approved',
    'a6000000-0000-0000-0000-000000000003'
  ) ->> 'status',
  'approved',
  'a submitted purchase order can be approved'
);

select is(
  (
    select in_transit
    from public.inventory_balances
    where variant_id = 'a4000000-0000-0000-0000-000000000001'
      and location_id = 'a2000000-0000-0000-0000-000000000001'
  ),
  5::numeric,
  'approval records the ordered quantity as in-transit stock'
);

select is(
  (
    select count(*)
    from public.stock_movements
    where reference_type = 'purchase_order'
      and reference_id = (
        select purchase_order_id
        from public.purchase_order_operations
        where idempotency_key = 'a6000000-0000-0000-0000-000000000001'
      )
      and movement_type = 'transfer_in'
  ),
  1::bigint,
  'approval creates one immutable incoming-stock movement per line'
);

select is(
  (
    public.receive_purchase_order_item(
      (
        select id
        from public.purchase_order_items
        where purchase_order_id = (
          select purchase_order_id
          from public.purchase_order_operations
          where idempotency_key = 'a6000000-0000-0000-0000-000000000001'
        )
      ),
      2,
      'Partial delivery',
      'a6000000-0000-0000-0000-000000000004'
    ) ->> 'new_on_hand'
  )::numeric,
  2::numeric,
  'receiving a purchase-order line increases on-hand stock'
);

select is(
  (
    select in_transit
    from public.inventory_balances
    where variant_id = 'a4000000-0000-0000-0000-000000000001'
      and location_id = 'a2000000-0000-0000-0000-000000000001'
  ),
  3::numeric,
  'receiving stock reduces the in-transit quantity'
);

select is(
  public.update_purchase_order_status(
    (
      select purchase_order_id
      from public.purchase_order_operations
      where idempotency_key = 'a6000000-0000-0000-0000-000000000001'
    ),
    'cancelled',
    'a6000000-0000-0000-0000-000000000005'
  ) ->> 'status',
  'cancelled',
  'the unreceived remainder can be cancelled'
);

select is(
  (
    select in_transit
    from public.inventory_balances
    where variant_id = 'a4000000-0000-0000-0000-000000000001'
      and location_id = 'a2000000-0000-0000-0000-000000000001'
  ),
  0::numeric,
  'cancelling a partial order removes the remaining incoming quantity'
);

select is(
  (
    select in_transit
    from public.inventory_balances
    where variant_id = 'a4000000-0000-0000-0000-000000000001'
      and location_id = 'a2000000-0000-0000-0000-000000000001'
  ),
  (
    select coalesce(sum(in_transit_delta), 0)
    from public.stock_movements
    where variant_id = 'a4000000-0000-0000-0000-000000000001'
      and location_id = 'a2000000-0000-0000-0000-000000000001'
  ),
  'the incoming balance equals the immutable movement ledger'
);

select * from finish();
rollback;
