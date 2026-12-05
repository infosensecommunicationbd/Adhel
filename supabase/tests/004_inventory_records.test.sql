begin;

create extension if not exists pgtap with schema extensions;

select plan(18);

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
  'b1000000-0000-0000-0000-000000000001',
  'authenticated',
  'authenticated',
  'inventory-records-test@adhel.local',
  '',
  now(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  '{"full_name":"Inventory Records Test"}'::jsonb,
  now(),
  now()
)
on conflict (id) do nothing;

update public.profiles
set role = 'admin', is_active = true
where id = 'b1000000-0000-0000-0000-000000000001';

insert into public.inventory_locations (id, code, name)
values (
  'b2000000-0000-0000-0000-000000000001',
  'TEST-AUDIT',
  'Inventory Audit Test Location'
)
on conflict (id) do nothing;

insert into public.products (id, name, slug, status)
values (
  'b3000000-0000-0000-0000-000000000001',
  'Inventory Audit Test Product',
  'inventory-audit-test-product',
  'active'
)
on conflict (id) do nothing;

insert into public.product_variants (
  id,
  product_id,
  name,
  sku,
  status
)
values (
  'b4000000-0000-0000-0000-000000000001',
  'b3000000-0000-0000-0000-000000000001',
  'Default',
  'TEST-AUDIT-001',
  'active'
)
on conflict (id) do nothing;

select set_config(
  'request.jwt.claims',
  '{"sub":"b1000000-0000-0000-0000-000000000001","role":"authenticated"}',
  true
);

select public.receive_stock(
  'b4000000-0000-0000-0000-000000000001',
  'b2000000-0000-0000-0000-000000000001',
  10,
  'test_receipt',
  null,
  'Initial audit-test stock',
  'b5000000-0000-0000-0000-000000000001'
);

select is(
  (
    public.post_physical_count(
      'b4000000-0000-0000-0000-000000000001',
      'b2000000-0000-0000-0000-000000000001',
      8,
      null,
      'Cycle count correction',
      'b6000000-0000-0000-0000-000000000001'
    ) ->> 'new_on_hand'
  )::numeric,
  8::numeric,
  'a physical count posts the corrected on-hand quantity'
);

select is(
  (
    select status::text
    from public.stock_counts
    where id = 'b6000000-0000-0000-0000-000000000001'
  ),
  'posted',
  'the physical count creates a posted audit record'
);

select results_eq(
  $$
    select expected_quantity, counted_quantity
    from public.stock_count_items
    where stock_count_id = 'b6000000-0000-0000-0000-000000000001'
  $$,
  $$ values (10::numeric, 8::numeric) $$,
  'the count item stores expected and observed quantities'
);

select is(
  (
    select reference_id
    from public.stock_movements
    where id = (
      select stock_movement_id
      from public.stock_count_items
      where stock_count_id = 'b6000000-0000-0000-0000-000000000001'
    )
  ),
  'b6000000-0000-0000-0000-000000000001'::uuid,
  'the count movement references its audit record'
);

select is(
  (
    public.post_physical_count(
      'b4000000-0000-0000-0000-000000000001',
      'b2000000-0000-0000-0000-000000000001',
      8,
      null,
      'Cycle count correction',
      'b6000000-0000-0000-0000-000000000001'
    ) ->> 'idempotent'
  )::boolean,
  true,
  'a repeated physical count returns the original result'
);

select is(
  (
    select count(*)
    from public.stock_counts
    where id = 'b6000000-0000-0000-0000-000000000001'
  ),
  1::bigint,
  'a repeated count creates one audit record'
);

select like(
  public.inspect_return(
    'b4000000-0000-0000-0000-000000000001',
    'b2000000-0000-0000-0000-000000000001',
    2,
    'restock',
    null,
    'Customer return passed inspection',
    'b7000000-0000-0000-0000-000000000001',
    'b7000000-0000-0000-0000-000000000002'
  ) ->> 'return_number',
  'RET-%',
  'return inspection creates a numbered audit record'
);

select is(
  (
    select status::text
    from public.returns
    where id = 'b7000000-0000-0000-0000-000000000001'
  ),
  'completed',
  'an inspected return is completed atomically'
);

select is(
  (
    select disposition::text
    from public.return_items
    where return_id = 'b7000000-0000-0000-0000-000000000001'
  ),
  'restock',
  'the return item stores the chosen disposition'
);

select is(
  (
    select on_hand
    from public.inventory_balances
    where variant_id = 'b4000000-0000-0000-0000-000000000001'
      and location_id = 'b2000000-0000-0000-0000-000000000001'
  ),
  10::numeric,
  'a restocked return increases on-hand stock'
);

select is(
  (
    public.inspect_return(
      'b4000000-0000-0000-0000-000000000001',
      'b2000000-0000-0000-0000-000000000001',
      2,
      'restock',
      null,
      'Customer return passed inspection',
      'b7000000-0000-0000-0000-000000000001',
      'b7000000-0000-0000-0000-000000000002'
    ) ->> 'idempotent'
  )::boolean,
  true,
  'a repeated return inspection returns its original result'
);

select is(
  (
    select count(*)
    from public.returns
    where id = 'b7000000-0000-0000-0000-000000000001'
  ),
  1::bigint,
  'a repeated return inspection creates one return record'
);

select public.inspect_return(
  'b4000000-0000-0000-0000-000000000001',
  'b2000000-0000-0000-0000-000000000001',
  1,
  'damaged',
  null,
  'Returned package was damaged',
  'b7000000-0000-0000-0000-000000000003',
  'b7000000-0000-0000-0000-000000000004'
);

select results_eq(
  $$
    select on_hand, damaged
    from public.inventory_balances
    where variant_id = 'b4000000-0000-0000-0000-000000000001'
      and location_id = 'b2000000-0000-0000-0000-000000000001'
  $$,
  $$ values (11::numeric, 1::numeric) $$,
  'a damaged return remains on hand but is excluded from sellable stock'
);

select is(
  (
    select count(*)
    from public.stock_movements
    where reference_id = 'b7000000-0000-0000-0000-000000000003'
  ),
  2::bigint,
  'a damaged return creates receipt and damage movements'
);

select throws_ok(
  $$
    update public.stock_counts
    set scope = '{"changed":true}'::jsonb
    where id = 'b6000000-0000-0000-0000-000000000001'
  $$,
  '55000',
  'Posted stock counts are immutable',
  'posted count records cannot be changed'
);

select throws_ok(
  $$
    update public.returns
    set reason = 'Changed'
    where id = 'b7000000-0000-0000-0000-000000000001'
  $$,
  '55000',
  'Completed returns are immutable',
  'completed return records cannot be changed'
);

select ok(
  not has_table_privilege('authenticated', 'public.stock_counts', 'INSERT'),
  'authenticated clients cannot insert stock-count records directly'
);

select ok(
  not has_table_privilege('authenticated', 'public.returns', 'UPDATE'),
  'authenticated clients cannot update return records directly'
);

select * from finish();
rollback;
