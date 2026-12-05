begin;

create extension if not exists pgtap with schema extensions;

select plan(24);

select has_table('public', 'profiles', 'profiles table exists');
select has_table('public', 'products', 'products table exists');
select has_table('public', 'product_variants', 'variants table exists');
select has_table('public', 'product_barcodes', 'barcodes table exists');
select has_table('public', 'inventory_balances', 'inventory balances table exists');
select has_table('public', 'stock_movements', 'stock movements table exists');
select has_table('public', 'inventory_operations', 'idempotency operations table exists');
select has_table('public', 'purchase_orders', 'purchase orders table exists');
select has_table('public', 'orders', 'orders table exists');
select has_table('public', 'sync_operations', 'offline sync table exists');

select has_function('public', 'adjust_inventory', 'adjust inventory RPC exists');
select has_function('public', 'receive_stock', 'receive stock RPC exists');
select has_function(
  'public',
  'receive_purchase_order_item',
  'purchase-order receiving RPC exists'
);
select has_function('public', 'reserve_order_item', 'reservation RPC exists');
select has_function('public', 'release_reservation', 'reservation release RPC exists');
select has_function('public', 'fulfill_reservation', 'fulfillment RPC exists');
select has_function('public', 'record_damage', 'damage RPC exists');
select has_function('public', 'set_user_role', 'role-management RPC exists');

select has_trigger(
  'public',
  'stock_movements',
  'stock_movements_are_immutable',
  'stock movements have an immutability trigger'
);

select ok(
  (
    select c.relrowsecurity
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = 'inventory_balances'
  ),
  'inventory balances have RLS enabled'
);

select ok(
  (
    select c.relrowsecurity
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = 'stock_movements'
  ),
  'stock movements have RLS enabled'
);

select ok(
  not has_table_privilege('authenticated', 'public.inventory_balances', 'INSERT'),
  'authenticated users cannot insert inventory balances directly'
);

select ok(
  not has_table_privilege('authenticated', 'public.inventory_balances', 'UPDATE'),
  'authenticated users cannot update inventory balances directly'
);

select ok(
  not has_table_privilege('authenticated', 'public.stock_movements', 'INSERT'),
  'authenticated users cannot insert stock movements directly'
);

select * from finish();
rollback;
