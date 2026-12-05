-- User-approved: delete_catalog_item removes a never-sold product's slice of
-- the stock ledger, but the immutability trigger blocked every delete
-- unconditionally. The trigger keeps its guarantee for everything else: only
-- a delete of stock_movements, inside a transaction where delete_catalog_item
-- has set the transaction-local adhel.allow_ledger_purge flag, is allowed
-- through. audit_events remain immutable without exception.
create or replace function private.prevent_immutable_change()
returns trigger
language plpgsql
set search_path to ''
as $function$
begin
  if tg_op = 'DELETE'
    and tg_table_name = 'stock_movements'
    and current_setting('adhel.allow_ledger_purge', true) = 'on'
  then
    return old;
  end if;

  raise exception using
    errcode = '55000',
    message = format('%I is immutable; create a reversing record instead', tg_table_name);
end;
$function$;

create or replace function private.delete_catalog_item(p_product_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_actor_id uuid := (select auth.uid());
  v_role public.app_role;
  v_name text;
  v_blockers text[] := array[]::text[];
  v_variants uuid[];
begin
  select role into v_role
  from public.profiles
  where id = v_actor_id
    and is_active;

  if v_role is null or v_role not in ('admin', 'manager') then
    raise exception using
      errcode = '42501',
      message = 'Only an administrator or manager can delete a product';
  end if;

  select name into v_name
  from public.products
  where id = p_product_id;

  if v_name is null then
    raise exception using
      errcode = 'P0002',
      message = 'That product no longer exists';
  end if;

  select coalesce(array_agg(id), array[]::uuid[]) into v_variants
  from public.product_variants
  where product_id = p_product_id;

  if exists (
    select 1 from public.order_items
    where variant_id = any(v_variants)
  ) then
    v_blockers := v_blockers || 'customer orders';
  end if;

  if exists (
    select 1 from public.return_items
    where variant_id = any(v_variants)
  ) then
    v_blockers := v_blockers || 'returns';
  end if;

  if array_length(v_blockers, 1) > 0 then
    raise exception using
      errcode = '23503',
      message = format(
        '%s has %s recorded against it and cannot be deleted. Hide it instead to take it off the website while keeping the record.',
        v_name,
        array_to_string(v_blockers, ' and ')
      );
  end if;

  delete from public.purchase_order_receipt_items
  where purchase_order_item_id in (
      select id from public.purchase_order_items
      where variant_id = any(v_variants)
    )
    or stock_movement_id in (
      select id from public.stock_movements
      where variant_id = any(v_variants)
    );

  delete from public.inventory_adjustment_items
  where variant_id = any(v_variants)
    or stock_movement_id in (
      select id from public.stock_movements
      where variant_id = any(v_variants)
    );

  delete from public.stock_count_items
  where variant_id = any(v_variants)
    or stock_movement_id in (
      select id from public.stock_movements
      where variant_id = any(v_variants)
    );

  delete from public.purchase_order_items
  where variant_id = any(v_variants);

  delete from public.shopping_cart_items
  where variant_id = any(v_variants);

  delete from public.inventory_reservations
  where variant_id = any(v_variants);

  -- The variants' slice of the ledger leaves with the product. Orders and
  -- returns were ruled out above, so nothing commercial references these
  -- rows. The transaction-local flag is what the immutability trigger checks.
  perform set_config('adhel.allow_ledger_purge', 'on', true);
  delete from public.stock_movements
  where variant_id = any(v_variants);
  perform set_config('adhel.allow_ledger_purge', '', true);

  delete from public.inventory_balances
  where variant_id = any(v_variants);

  delete from public.products
  where id = p_product_id;

  return jsonb_build_object(
    'product_id', p_product_id,
    'name', v_name
  );
end;
$function$;
