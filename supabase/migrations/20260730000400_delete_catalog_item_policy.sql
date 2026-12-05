begin;

-- Product deletion, second pass: what counts as undeletable history.
--
-- 20260730000300 refused any product with a trace behind it, which is stricter
-- than the shop needs. A product created by mistake picks up a purchase-order
-- line or a draft count line easily, and that was enough to make it permanent.
-- Those are internal warehouse paperwork for an item being discarded, and they
-- now go with it.
--
-- Three things still block a delete outright:
--
--   Customer orders and returns, because they are financial and legal records.
--   An order line that could vanish makes every historical total unreliable.
--
--   Stock movements, because they cannot be deleted at all. The ledger is
--   append-only, enforced by the stock_movements_are_immutable trigger from
--   20260727000200, whose own message is "create a reversing record instead".
--   That is not a rule this function is entitled to route around: the trigger
--   is the guarantee the whole inventory audit rests on. A product that has
--   ever moved stock is therefore archive-only, and saying so plainly here is
--   better than letting the trigger surface a raw 55000 to whoever clicked
--   Delete.
--
-- The delete order below is forced by the foreign keys rather than chosen:
-- purchase_order_receipt_items, inventory_adjustment_items, and
-- stock_count_items all hold RESTRICT references to stock_movements, so they go
-- before any movement could matter — though for a product that reaches this
-- point there are none, which is exactly why the sequence is safe.
create or replace function private.delete_catalog_item(p_product_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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

  -- Same role as every other catalog mutation. The role is not what protects
  -- the record here; the blocker checks below are.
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

  if exists (
    select 1 from public.stock_movements
    where variant_id = any(v_variants)
  ) then
    v_blockers := v_blockers || 'stock movements, which the ledger will not release';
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

  -- Receipt lines reference both a purchase-order line and a stock movement.
  -- Only the first can match here, but both are named so the statement stays
  -- correct if the movement rule is ever relaxed.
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
  where variant_id = any(v_variants);

  delete from public.stock_count_items
  where variant_id = any(v_variants);

  delete from public.purchase_order_items
  where variant_id = any(v_variants);

  -- The current operating position rather than history: a basket line, a hold,
  -- a balance. None of them is an audit record, and a balance with no movement
  -- behind it — which is the only kind that gets this far — was never audited.
  delete from public.shopping_cart_items
  where variant_id = any(v_variants);

  delete from public.inventory_reservations
  where variant_id = any(v_variants);

  delete from public.inventory_balances
  where variant_id = any(v_variants);

  -- Cascades product_variants, product_barcodes, product_images,
  -- supplier_products, and homepage_section_products.
  delete from public.products
  where id = p_product_id;

  return jsonb_build_object(
    'product_id', p_product_id,
    'name', v_name
  );
end;
$$;

commit;
