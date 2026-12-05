begin;

create extension if not exists pgtap with schema extensions;

select plan(19);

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
  '91000000-0000-0000-0000-000000000001',
  'authenticated',
  'authenticated',
  'inventory-test@adhel.local',
  '',
  now(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  '{"full_name":"Inventory Test"}'::jsonb,
  now(),
  now()
)
on conflict (id) do nothing;

update public.profiles
set role = 'admin', is_active = true
where id = '91000000-0000-0000-0000-000000000001';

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
  '91000000-0000-0000-0000-000000000002',
  'authenticated',
  'authenticated',
  'staff-test@adhel.local',
  '',
  now(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  '{"full_name":"Staff Test"}'::jsonb,
  now(),
  now()
)
on conflict (id) do nothing;

update public.profiles
set role = 'staff', is_active = true
where id = '91000000-0000-0000-0000-000000000002';

insert into public.inventory_locations (id, code, name)
values (
  '92000000-0000-0000-0000-000000000001',
  'TEST-TXN',
  'Transaction Test Location'
)
on conflict (id) do nothing;

insert into public.products (id, name, slug, status)
values (
  '93000000-0000-0000-0000-000000000001',
  'Transaction Test Product',
  'transaction-test-product',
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
  '94000000-0000-0000-0000-000000000001',
  '93000000-0000-0000-0000-000000000001',
  'Default',
  'TEST-TXN-001',
  'active'
)
on conflict (id) do nothing;

insert into public.inventory_balances (variant_id, location_id)
values (
  '94000000-0000-0000-0000-000000000001',
  '92000000-0000-0000-0000-000000000001'
)
on conflict (variant_id, location_id) do nothing;

select set_config(
  'request.jwt.claims',
  '{"sub":"91000000-0000-0000-0000-000000000001","role":"authenticated"}',
  true
);

select is(
  (
    public.receive_stock(
      '94000000-0000-0000-0000-000000000001',
      '92000000-0000-0000-0000-000000000001',
      10,
      'test_receipt',
      '95000000-0000-0000-0000-000000000001',
      'Initial test receipt',
      '96000000-0000-0000-0000-000000000001'
    ) ->> 'new_on_hand'
  )::numeric,
  10::numeric,
  'receiving stock updates the on-hand quantity'
);

select is(
  (
    public.receive_stock(
      '94000000-0000-0000-0000-000000000001',
      '92000000-0000-0000-0000-000000000001',
      10,
      'test_receipt',
      '95000000-0000-0000-0000-000000000001',
      'Initial test receipt',
      '96000000-0000-0000-0000-000000000001'
    ) ->> 'idempotent'
  )::boolean,
  true,
  'a repeated idempotency key returns the original result'
);

select is(
  (
    select count(*)
    from public.stock_movements
    where idempotency_key = '96000000-0000-0000-0000-000000000001'
  ),
  1::bigint,
  'an idempotent retry creates exactly one stock movement'
);

select throws_ok(
  $$
    select public.receive_stock(
      '94000000-0000-0000-0000-000000000001',
      '92000000-0000-0000-0000-000000000001',
      11,
      'test_receipt',
      '95000000-0000-0000-0000-000000000001',
      'Changed request',
      '96000000-0000-0000-0000-000000000001'
    )
  $$,
  '23505',
  'The idempotency key was already used for a different inventory request',
  'an idempotency key cannot be reused for a different request'
);

select throws_ok(
  $$
    select public.adjust_inventory(
      '94000000-0000-0000-0000-000000000001',
      '92000000-0000-0000-0000-000000000001',
      -11,
      '95000000-0000-0000-0000-000000000002',
      'Invalid negative adjustment',
      '96000000-0000-0000-0000-000000000002',
      false
    )
  $$,
  '23514',
  'Insufficient available stock: requested change would produce -1.000',
  'inventory cannot be adjusted below available stock'
);

select is(
  (
    select on_hand
    from public.inventory_balances
    where variant_id = '94000000-0000-0000-0000-000000000001'
      and location_id = '92000000-0000-0000-0000-000000000001'
  ),
  10::numeric,
  'a rejected transaction does not change the balance'
);

select is(
  (
    public.adjust_inventory(
      '94000000-0000-0000-0000-000000000001',
      '92000000-0000-0000-0000-000000000001',
      -4,
      '95000000-0000-0000-0000-000000000003',
      'Valid adjustment',
      '96000000-0000-0000-0000-000000000003',
      false
    ) ->> 'new_on_hand'
  )::numeric,
  6::numeric,
  'a valid deduction updates stock atomically'
);

select is(
  (
    public.record_damage(
      '94000000-0000-0000-0000-000000000001',
      '92000000-0000-0000-0000-000000000001',
      2,
      null,
      'Damaged during handling',
      '96000000-0000-0000-0000-000000000004'
    ) ->> 'new_damaged'
  )::numeric,
  2::numeric,
  'recording damage removes units from sellable stock'
);

select is(
  (
    public.dispose_damaged_stock(
      '94000000-0000-0000-0000-000000000001',
      '92000000-0000-0000-0000-000000000001',
      1,
      null,
      'Approved damaged-stock disposal',
      '96000000-0000-0000-0000-000000000005'
    ) ->> 'new_on_hand'
  )::numeric,
  5::numeric,
  'disposing damaged stock reduces the physical on-hand quantity'
);

select is(
  (
    select damaged
    from public.inventory_balances
    where variant_id = '94000000-0000-0000-0000-000000000001'
      and location_id = '92000000-0000-0000-0000-000000000001'
  ),
  1::numeric,
  'disposed units are removed from the damaged quantity'
);

select is(
  (
    select count(*)
    from public.stock_movements
    where idempotency_key = '96000000-0000-0000-0000-000000000005'
      and movement_type = 'damage_disposal'
  ),
  1::bigint,
  'damaged-stock disposal creates one immutable movement'
);

select is(
  (
    select on_hand
    from public.inventory_balances
    where variant_id = '94000000-0000-0000-0000-000000000001'
      and location_id = '92000000-0000-0000-0000-000000000001'
  ),
  (
    select coalesce(sum(on_hand_delta), 0)
    from public.stock_movements
    where variant_id = '94000000-0000-0000-0000-000000000001'
      and location_id = '92000000-0000-0000-0000-000000000001'
  ),
  'the stored balance equals the immutable movement ledger'
);

select throws_ok(
  $$
    update public.stock_movements
    set note = 'Attempted mutation'
    where idempotency_key = '96000000-0000-0000-0000-000000000001'
  $$,
  '55000',
  'stock_movements is immutable; create a correcting movement instead',
  'posted stock movements cannot be updated'
);

select throws_ok(
  $$
    delete from public.stock_movements
    where idempotency_key = '96000000-0000-0000-0000-000000000001'
  $$,
  '55000',
  'stock_movements is immutable; create a correcting movement instead',
  'posted stock movements cannot be deleted'
);

select is(
  (
    select version
    from public.inventory_balances
    where variant_id = '94000000-0000-0000-0000-000000000001'
      and location_id = '92000000-0000-0000-0000-000000000001'
  ),
  4::bigint,
  'the balance version advances once per successful operation'
);

select is(
  (
    public.set_user_role(
      '91000000-0000-0000-0000-000000000002',
      'manager',
      true
    )
  ).role,
  'manager'::public.app_role,
  'an administrator can assign a manager role'
);

select is(
  (
    select count(*)
    from public.audit_events
    where event_type = 'user_role_changed'
      and entity_id = '91000000-0000-0000-0000-000000000002'
  ),
  1::bigint,
  'a role change creates one audit event'
);

select set_config(
  'request.jwt.claims',
  '{"sub":"91000000-0000-0000-0000-000000000002","role":"authenticated"}',
  true
);

select throws_ok(
  $$
    select public.set_user_role(
      '91000000-0000-0000-0000-000000000001',
      'staff',
      true
    )
  $$,
  '42501',
  'An administrator role is required',
  'a manager cannot change another user role'
);

select set_config(
  'request.jwt.claims',
  '{"sub":"91000000-0000-0000-0000-000000000001","role":"authenticated"}',
  true
);

select throws_ok(
  $$
    select public.set_user_role(
      '91000000-0000-0000-0000-000000000001',
      'staff',
      false
    )
  $$,
  '23514',
  'The final active administrator cannot be removed',
  'the final active administrator cannot remove their own access'
);

select * from finish();
rollback;
