begin;

-- Product deletion.
--
-- Until now the admin could only archive a product, because nine tables hold a
-- RESTRICT reference to product_variants and the ledger among them must never
-- lose a row. That is still the right default, and Hide keeps doing it. But it
-- left no way at all to remove a product created by mistake, so the panel
-- accumulated test rows it could only ever hide.
--
-- The rule this function enforces is about history, not about permissions:
-- a product that has been ordered, counted, received, returned, adjusted, or
-- moved has an audit trail, and deleting it would either fail on the foreign
-- key or destroy a record somebody may later have to answer for. Such a product
-- can only be archived. A product with no history behind it never entered the
-- record and can go.
--
-- The rows cleared below are the current operating position rather than
-- history: a balance, a reservation, a line sitting in somebody's basket. None
-- of them is an audit record, and an inventory_balances row with no stock
-- movement behind it was never audited in the first place, so nothing that was
-- ever recorded is lost. Everything else — variants, barcodes, images, supplier
-- links, and homepage section membership — is removed by the cascades already
-- declared on those tables.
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
begin
  select role into v_role
  from public.profiles
  where id = v_actor_id
    and is_active;

  -- Same role as every other catalog mutation. The role is not what protects
  -- the ledger here; the history check below is.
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

  if exists (
    select 1 from public.order_items oi
    join public.product_variants v on v.id = oi.variant_id
    where v.product_id = p_product_id
  ) then
    v_blockers := v_blockers || 'customer orders';
  end if;

  if exists (
    select 1 from public.stock_movements sm
    join public.product_variants v on v.id = sm.variant_id
    where v.product_id = p_product_id
  ) then
    v_blockers := v_blockers || 'stock movements';
  end if;

  if exists (
    select 1 from public.purchase_order_items poi
    join public.product_variants v on v.id = poi.variant_id
    where v.product_id = p_product_id
  ) then
    v_blockers := v_blockers || 'purchase orders';
  end if;

  if exists (
    select 1 from public.return_items ri
    join public.product_variants v on v.id = ri.variant_id
    where v.product_id = p_product_id
  ) then
    v_blockers := v_blockers || 'returns';
  end if;

  if exists (
    select 1 from public.stock_count_items sci
    join public.product_variants v on v.id = sci.variant_id
    where v.product_id = p_product_id
  ) then
    v_blockers := v_blockers || 'stock counts';
  end if;

  if exists (
    select 1 from public.inventory_adjustment_items iai
    join public.product_variants v on v.id = iai.variant_id
    where v.product_id = p_product_id
  ) then
    v_blockers := v_blockers || 'inventory adjustments';
  end if;

  if array_length(v_blockers, 1) > 0 then
    raise exception using
      errcode = '23503',
      message = format(
        '%s has %s recorded against it and cannot be deleted. Hide it instead to take it off the website while keeping the record.',
        v_name,
        array_to_string(v_blockers, ', ')
      );
  end if;

  delete from public.shopping_cart_items
  where variant_id in (
    select id from public.product_variants where product_id = p_product_id
  );

  delete from public.inventory_reservations
  where variant_id in (
    select id from public.product_variants where product_id = p_product_id
  );

  delete from public.inventory_balances
  where variant_id in (
    select id from public.product_variants where product_id = p_product_id
  );

  delete from public.products
  where id = p_product_id;

  return jsonb_build_object(
    'product_id', p_product_id,
    'name', v_name
  );
end;
$$;

create or replace function public.delete_catalog_item(product_id uuid)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select private.delete_catalog_item(product_id);
$$;

revoke all on function private.delete_catalog_item(uuid) from public, anon;
grant execute on function private.delete_catalog_item(uuid) to authenticated;

revoke all on function public.delete_catalog_item(uuid) from public, anon;
grant execute on function public.delete_catalog_item(uuid) to authenticated;

commit;
