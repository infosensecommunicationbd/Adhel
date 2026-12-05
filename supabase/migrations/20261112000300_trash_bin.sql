begin;

-- ===========================================================================
-- The trash: every record staff delete goes here first and can be put back
-- for 30 days.
--
-- A delete used to be refused the moment a product had been sold or a
-- customer had ordered, because the sale needs its counterparty. The owner
-- wants to be able to delete anything, so the sale keeps a stand-in instead:
-- order lines keep their product name, SKU and price and simply stop pointing
-- at a variant; orders of a deleted customer move to a shared "Deleted
-- customer" row (the same device as the walk-in identity); purchase orders of
-- a deleted vendor move to a shared "Deleted vendor" row. Restoring puts the
-- original rows back and re-points those lines at them.
--
-- Each trash row carries a full snapshot of what left: a list of tables with
-- their rows as to_jsonb() saw them, in the order they must be re-inserted,
-- plus the "relinks" (which rows of which table pointed at the record and
-- must point at it again). Restore is generic: jsonb_populate_record per row,
-- strict for the record itself, best-effort for its dependants, so a product
-- whose purchase order has since gone still comes back without that line.
--
-- Rows expire 30 days after deletion. list_trash() purges on every read and
-- 20261112000400 schedules a nightly purge, so expired rows never outlive
-- their window by more than a day whether or not anyone opens the trash.
-- ===========================================================================

create table public.trash_items (
  id uuid primary key default extensions.gen_random_uuid(),
  kind text not null check (
    kind in ('product', 'customer', 'vendor', 'category', 'order', 'purchase_order', 'coupon')
  ),
  record_id uuid not null,
  label text not null,
  detail text not null default '',
  payload jsonb not null,
  deleted_by uuid,
  deleted_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 days'
);

create index trash_items_expires_at_idx on public.trash_items (expires_at);
create index trash_items_deleted_at_idx on public.trash_items (deleted_at desc);

alter table public.trash_items enable row level security;
grant select on public.trash_items to authenticated;

-- Read by the people who may delete. Nothing writes it directly: the rows
-- are created and removed only by the definer functions below.
create policy trash_items_manager_read
on public.trash_items for select
to authenticated
using (
  (select private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ))
);

-- The rows of one table that belong to a record, exactly as stored.
create or replace function private.trash_snapshot(
  p_table text,
  p_column text,
  p_ids uuid[]
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_rows jsonb := '[]'::jsonb;
begin
  if p_ids is not null and array_length(p_ids, 1) is not null then
    execute format(
      'select coalesce(jsonb_agg(to_jsonb(t)), ''[]''::jsonb) from public.%I t where t.%I = any($1)',
      p_table,
      p_column
    )
    into v_rows
    using p_ids;
  end if;
  return jsonb_build_object('table', p_table, 'rows', v_rows);
end;
$function$;

-- Re-inserts one table's rows. Generated columns are left to the database.
-- Strict for the record itself (the restore fails whole and the trash row
-- stays); best-effort for its dependants, which are listed under skipped.
create or replace function private.trash_restore_rows(p_entry jsonb, p_strict boolean)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_table text := p_entry ->> 'table';
  v_cols text;
  v_row jsonb;
  v_count integer := 0;
  v_skipped jsonb := '[]'::jsonb;
  v_reason text;
  v_constraint text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position)
  into v_cols
  from information_schema.columns
  where table_schema = 'public'
    and table_name = v_table
    and is_generated = 'NEVER';

  if v_cols is null then
    raise exception using
      errcode = '42P01',
      message = format('The trash entry refers to a table that no longer exists: %s', v_table);
  end if;

  for v_row in
    select value from jsonb_array_elements(coalesce(p_entry -> 'rows', '[]'::jsonb))
  loop
    begin
      execute format(
        'insert into public.%I (%s) select %s from jsonb_populate_record(null::public.%I, $1)',
        v_table, v_cols, v_cols, v_table
      )
      using v_row;
      v_count := v_count + 1;
    exception
      when unique_violation then
        get stacked diagnostics v_reason = message_text, v_constraint = constraint_name;
        if p_strict then
          raise exception using
            errcode = '23505',
            message = format(
              'It cannot be restored because another record now holds the same %s. Rename or delete that one, then restore again.',
              coalesce(nullif(v_constraint, ''), 'value')
            );
        end if;
        v_skipped := v_skipped || jsonb_build_object(
          'table', v_table, 'id', v_row ->> 'id', 'reason', v_reason
        );
      when others then
        get stacked diagnostics v_reason = message_text;
        if p_strict then
          raise exception using
            errcode = '55000',
            message = format('%s could not be restored: %s', v_table, v_reason);
        end if;
        v_skipped := v_skipped || jsonb_build_object(
          'table', v_table, 'id', v_row ->> 'id', 'reason', v_reason
        );
    end;
  end loop;

  return jsonb_build_object(
    'table', v_table,
    'restored', v_count,
    'skipped', v_skipped
  );
end;
$function$;

-- Points the rows that referenced a record at it again. "from" is what the
-- column holds meanwhile: null, or the stand-in row the delete moved them to.
create or replace function private.trash_relink(p_relink jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_table text := p_relink ->> 'table';
  v_column text := p_relink ->> 'column';
  v_value uuid := (p_relink ->> 'value')::uuid;
  v_from uuid := nullif(p_relink ->> 'from', '')::uuid;
  v_ids uuid[];
  v_count integer := 0;
  v_reason text;
begin
  select coalesce(array_agg(value::uuid), array[]::uuid[])
  into v_ids
  from jsonb_array_elements_text(coalesce(p_relink -> 'ids', '[]'::jsonb));

  if array_length(v_ids, 1) is null then
    return jsonb_build_object('table', v_table, 'relinked', 0);
  end if;

  begin
    if v_from is null then
      execute format(
        'update public.%I set %I = $1 where id = any($2) and %I is null',
        v_table, v_column, v_column
      )
      using v_value, v_ids;
    else
      execute format(
        'update public.%I set %I = $1 where id = any($2) and %I = $3',
        v_table, v_column, v_column
      )
      using v_value, v_ids, v_from;
    end if;
    get diagnostics v_count = row_count;
  exception when others then
    get stacked diagnostics v_reason = message_text;
    return jsonb_build_object('table', v_table, 'relinked', 0, 'reason', v_reason);
  end;

  return jsonb_build_object('table', v_table, 'relinked', v_count);
end;
$function$;

-- The stand-in a deleted customer's orders are moved to, created on first
-- use. Like the walk-in identity it is a customers row with a phone that is
-- not a phone, so nothing that reads orders needs a new column.
create or replace function private.deleted_customer_id()
returns uuid
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_id uuid;
begin
  select id into v_id
  from public.customers
  where phone = 'deleted-customer'
  limit 1;
  if v_id is null then
    insert into public.customers (phone, full_name)
    values ('deleted-customer', 'Deleted customer')
    returning id into v_id;
  end if;
  return v_id;
end;
$function$;

-- The same stand-in for a deleted vendor's purchase orders.
create or replace function private.deleted_supplier_id()
returns uuid
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_id uuid;
begin
  select id into v_id
  from public.suppliers
  where vendor_group = 'deleted-vendor'
  limit 1;
  if v_id is null then
    insert into public.suppliers (name, vendor_group, is_active)
    values ('Deleted vendor', 'deleted-vendor', false)
    returning id into v_id;
  end if;
  return v_id;
end;
$function$;

-- Rows past their 30 days are gone for good.
create or replace function private.purge_expired_trash()
returns integer
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_count integer;
begin
  delete from public.trash_items where expires_at <= now();
  get diagnostics v_count = row_count;
  return v_count;
end;
$function$;

-- Posted counts and completed returns stay immutable to everyone except a
-- trash operation inside the same transaction: unlinking a deleted product
-- from a completed return's line, and linking it back on restore, are the
-- only edits those rows ever take. Both bodies were fetched with
-- pg_get_functiondef before this rewrite; the bypass test at the top is the
-- only change. adhel.allow_ledger_purge on stock_movements is untouched.
create or replace function private.prevent_final_inventory_item_change()
returns trigger
language plpgsql
set search_path to ''
as $function$
begin
  if current_setting('adhel.trash_bypass', true) = 'on' then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;

  if tg_table_name = 'stock_count_items' then
    if exists (
      select 1
      from public.stock_counts
      where id = old.stock_count_id
        and status = 'posted'
    ) then
      raise exception using errcode = '55000', message = 'Posted stock-count items are immutable';
    end if;
  elsif tg_table_name = 'return_items' then
    if exists (
      select 1
      from public.returns
      where id = old.return_id
        and status = 'completed'
    ) then
      raise exception using errcode = '55000', message = 'Completed return items are immutable';
    end if;
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;

  return new;
end;
$function$;

create or replace function private.prevent_final_inventory_record_change()
returns trigger
language plpgsql
set search_path to ''
as $function$
begin
  if current_setting('adhel.trash_bypass', true) = 'on' then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;

  if tg_table_name = 'stock_counts' then
    if old.status::text = 'posted' then
      raise exception using errcode = '55000', message = 'Posted stock counts are immutable';
    end if;
  elsif tg_table_name = 'returns' then
    if old.status::text = 'completed' then
      raise exception using errcode = '55000', message = 'Completed returns are immutable';
    end if;
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;

  return new;
end;
$function$;

-- A sale line no longer has to point at a variant: the product may be in the
-- trash. The name, SKU and price it carries are what the order shows anyway.
alter table public.order_items alter column variant_id drop not null;
alter table public.return_items alter column variant_id drop not null;

-- Delete a product into the trash. The body matched 20260806000700 line for
-- line when fetched with pg_get_functiondef; the blockers are gone, the
-- snapshot and the sale-line unlinking are new, the cascade is unchanged.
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
  v_skus text;
  v_variants uuid[];
  v_movements uuid[];
  v_po_items uuid[];
  v_payload jsonb;
  v_trash_id uuid;
  v_order_lines integer := 0;
  v_return_lines integer := 0;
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

  select string_agg(sku, ', ' order by sku) into v_skus
  from public.product_variants
  where product_id = p_product_id;

  select coalesce(array_agg(id), array[]::uuid[]) into v_movements
  from public.stock_movements
  where variant_id = any(v_variants);

  select coalesce(array_agg(id), array[]::uuid[]) into v_po_items
  from public.purchase_order_items
  where variant_id = any(v_variants);

  -- Everything that leaves with the product, in the order it must come back.
  v_payload := jsonb_build_object(
    'tables', jsonb_build_array(
      private.trash_snapshot('products', 'id', array[p_product_id]),
      private.trash_snapshot('product_variants', 'product_id', array[p_product_id]),
      private.trash_snapshot('product_images', 'product_id', array[p_product_id]),
      private.trash_snapshot('product_barcodes', 'variant_id', v_variants),
      private.trash_snapshot('supplier_products', 'variant_id', v_variants),
      private.trash_snapshot('inventory_balances', 'variant_id', v_variants),
      private.trash_snapshot('stock_movements', 'variant_id', v_variants),
      private.trash_snapshot('purchase_order_items', 'variant_id', v_variants),
      jsonb_build_object(
        'table', 'purchase_order_receipt_items',
        'rows', (
          select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)
          from public.purchase_order_receipt_items r
          where r.purchase_order_item_id = any(v_po_items)
             or r.stock_movement_id = any(v_movements)
        )
      ),
      jsonb_build_object(
        'table', 'inventory_adjustment_items',
        'rows', (
          select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)
          from public.inventory_adjustment_items r
          where r.variant_id = any(v_variants)
             or r.stock_movement_id = any(v_movements)
        )
      ),
      jsonb_build_object(
        'table', 'stock_count_items',
        'rows', (
          select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)
          from public.stock_count_items r
          where r.variant_id = any(v_variants)
             or r.stock_movement_id = any(v_movements)
        )
      ),
      private.trash_snapshot('inventory_reservations', 'variant_id', v_variants),
      private.trash_snapshot('shopping_cart_items', 'variant_id', v_variants),
      private.trash_snapshot('homepage_section_products', 'variant_id', v_variants),
      private.trash_snapshot('product_reviews', 'product_id', array[p_product_id])
    ),
    'relinks', (
      select coalesce(jsonb_agg(entry), '[]'::jsonb)
      from (
        select jsonb_build_object(
          'table', 'order_items', 'column', 'variant_id', 'value', v.id,
          'ids', (
            select coalesce(jsonb_agg(oi.id), '[]'::jsonb)
            from public.order_items oi where oi.variant_id = v.id
          )
        ) as entry
        from public.product_variants v where v.product_id = p_product_id
        union all
        select jsonb_build_object(
          'table', 'return_items', 'column', 'variant_id', 'value', v.id,
          'ids', (
            select coalesce(jsonb_agg(ri.id), '[]'::jsonb)
            from public.return_items ri where ri.variant_id = v.id
          )
        )
        from public.product_variants v where v.product_id = p_product_id
      ) links
    )
  );

  -- Sale and return lines keep their name, SKU and price; they just stop
  -- pointing at a variant until the product is restored. The bypass lets a
  -- completed return's line take that one edit.
  perform set_config('adhel.trash_bypass', 'on', true);

  update public.order_items
  set variant_id = null
  where variant_id = any(v_variants);
  get diagnostics v_order_lines = row_count;

  update public.return_items
  set variant_id = null
  where variant_id = any(v_variants);
  get diagnostics v_return_lines = row_count;

  delete from public.purchase_order_receipt_items
  where purchase_order_item_id = any(v_po_items)
    or stock_movement_id = any(v_movements);

  delete from public.inventory_adjustment_items
  where variant_id = any(v_variants)
    or stock_movement_id = any(v_movements);

  delete from public.stock_count_items
  where variant_id = any(v_variants)
    or stock_movement_id = any(v_movements);

  delete from public.purchase_order_items
  where variant_id = any(v_variants);

  delete from public.shopping_cart_items
  where variant_id = any(v_variants);

  delete from public.inventory_reservations
  where variant_id = any(v_variants);

  -- The variants' slice of the ledger leaves with the product; the snapshot
  -- above is how it comes back. The transaction-local flag is what the
  -- immutability trigger checks.
  perform set_config('adhel.allow_ledger_purge', 'on', true);
  delete from public.stock_movements
  where variant_id = any(v_variants);
  perform set_config('adhel.allow_ledger_purge', '', true);

  delete from public.inventory_balances
  where variant_id = any(v_variants);

  delete from public.products
  where id = p_product_id;

  perform set_config('adhel.trash_bypass', '', true);

  insert into public.trash_items (kind, record_id, label, detail, payload, deleted_by)
  values ('product', p_product_id, v_name, coalesce(v_skus, ''), v_payload, v_actor_id)
  returning id into v_trash_id;

  return jsonb_build_object(
    'product_id', p_product_id,
    'name', v_name,
    'trash_id', v_trash_id,
    'order_lines_detached', v_order_lines,
    'return_lines_detached', v_return_lines
  );
end;
$function$;

-- Delete a customer into the trash. The body matched 20260811000100 when
-- fetched with pg_get_functiondef. Orders on record no longer block it: they
-- move to the shared "Deleted customer" row and move back on restore.
create or replace function private.delete_staff_customer_by_id(p_customer_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_actor_id uuid := (select auth.uid());
  v_phone text;
  v_email text;
  v_name text;
  v_orders uuid[];
  v_stand_in uuid;
  v_payload jsonb;
  v_trash_id uuid;
begin
  if v_actor_id is null
    or not private.has_any_role(
      array['admin'::public.app_role, 'manager'::public.app_role]
    )
  then
    raise exception using
      errcode = '42501',
      message = 'Only an administrator or manager can delete customers';
  end if;

  select phone, email, full_name
  into v_phone, v_email, v_name
  from public.customers
  where id = p_customer_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'Customer was not found';
  end if;

  if v_phone = 'walk-in' then
    raise exception using
      errcode = '22023',
      message = 'The shared walk-in record cannot be deleted';
  end if;

  if v_phone = 'deleted-customer' then
    raise exception using
      errcode = '22023',
      message = 'The shared "Deleted customer" record holds the orders of customers in the trash and cannot be deleted';
  end if;

  select coalesce(array_agg(id), array[]::uuid[]) into v_orders
  from public.orders
  where customer_id = p_customer_id;

  if array_length(v_orders, 1) is not null then
    v_stand_in := private.deleted_customer_id();
  end if;

  v_payload := jsonb_build_object(
    'tables', jsonb_build_array(
      private.trash_snapshot('customers', 'id', array[p_customer_id]),
      private.trash_snapshot('customer_addresses', 'customer_id', array[p_customer_id]),
      private.trash_snapshot('product_reviews', 'customer_id', array[p_customer_id])
    ),
    'relinks', jsonb_build_array(
      jsonb_build_object(
        'table', 'orders', 'column', 'customer_id', 'value', p_customer_id,
        'from', v_stand_in, 'ids', to_jsonb(v_orders)
      )
    )
  );

  if v_stand_in is not null then
    update public.orders
    set customer_id = v_stand_in
    where customer_id = p_customer_id;
  end if;

  -- Addresses and reviews cascade with the row.
  delete from public.customers where id = p_customer_id;

  insert into public.trash_items (kind, record_id, label, detail, payload, deleted_by)
  values (
    'customer',
    p_customer_id,
    coalesce(nullif(btrim(coalesce(v_name, '')), ''), v_phone, v_email, 'Customer'),
    coalesce(v_phone, v_email, ''),
    v_payload,
    v_actor_id
  )
  returning id into v_trash_id;

  return jsonb_build_object(
    'deleted', true,
    'name', coalesce(nullif(btrim(coalesce(v_name, '')), ''), v_phone, 'Customer'),
    'trash_id', v_trash_id,
    'orders_detached', coalesce(array_length(v_orders, 1), 0)
  );
end;
$function$;

-- Vendors, categories and coupons were deleted straight from the client
-- under RLS, which is exactly how a record vanishes without a trace. Each
-- now goes through a function that snapshots it first.
create or replace function private.delete_supplier(p_supplier_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_actor_id uuid := (select auth.uid());
  v_supplier public.suppliers%rowtype;
  v_orders uuid[];
  v_returns uuid[];
  v_stand_in uuid;
  v_payload jsonb;
  v_trash_id uuid;
begin
  if v_actor_id is null
    or not private.has_any_role(
      array['admin'::public.app_role, 'manager'::public.app_role]
    )
  then
    raise exception using
      errcode = '42501',
      message = 'Only an administrator or manager can delete vendors';
  end if;

  select * into v_supplier
  from public.suppliers
  where id = p_supplier_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'Vendor was not found';
  end if;

  if v_supplier.vendor_group = 'deleted-vendor' then
    raise exception using
      errcode = '22023',
      message = 'The shared "Deleted vendor" record holds the purchase orders of vendors in the trash and cannot be deleted';
  end if;

  select coalesce(array_agg(id), array[]::uuid[]) into v_orders
  from public.purchase_orders
  where supplier_id = p_supplier_id;

  select coalesce(array_agg(id), array[]::uuid[]) into v_returns
  from public.returns
  where supplier_id = p_supplier_id;

  if array_length(v_orders, 1) is not null then
    v_stand_in := private.deleted_supplier_id();
  end if;

  v_payload := jsonb_build_object(
    'tables', jsonb_build_array(
      private.trash_snapshot('suppliers', 'id', array[p_supplier_id]),
      private.trash_snapshot('supplier_products', 'supplier_id', array[p_supplier_id])
    ),
    'relinks', jsonb_build_array(
      jsonb_build_object(
        'table', 'purchase_orders', 'column', 'supplier_id', 'value', p_supplier_id,
        'from', v_stand_in, 'ids', to_jsonb(v_orders)
      ),
      jsonb_build_object(
        'table', 'returns', 'column', 'supplier_id', 'value', p_supplier_id,
        'from', null, 'ids', to_jsonb(v_returns)
      )
    )
  );

  if v_stand_in is not null then
    update public.purchase_orders
    set supplier_id = v_stand_in
    where supplier_id = p_supplier_id;
  end if;

  if array_length(v_returns, 1) is not null then
    perform set_config('adhel.trash_bypass', 'on', true);
    update public.returns
    set supplier_id = null
    where supplier_id = p_supplier_id;
    perform set_config('adhel.trash_bypass', '', true);
  end if;

  -- supplier_products cascade with the row.
  delete from public.suppliers where id = p_supplier_id;

  insert into public.trash_items (kind, record_id, label, detail, payload, deleted_by)
  values (
    'vendor',
    p_supplier_id,
    v_supplier.name,
    coalesce(v_supplier.contact_name, v_supplier.phone, v_supplier.email, ''),
    v_payload,
    v_actor_id
  )
  returning id into v_trash_id;

  return jsonb_build_object(
    'deleted', true,
    'name', v_supplier.name,
    'trash_id', v_trash_id,
    'purchase_orders_detached', coalesce(array_length(v_orders, 1), 0)
  );
end;
$function$;

create or replace function private.delete_category(p_category_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_actor_id uuid := (select auth.uid());
  v_category public.categories%rowtype;
  v_products uuid[];
  v_children uuid[];
  v_trash_id uuid;
begin
  if v_actor_id is null
    or not private.has_any_role(
      array['admin'::public.app_role, 'manager'::public.app_role]
    )
  then
    raise exception using
      errcode = '42501',
      message = 'Only an administrator or manager can delete categories';
  end if;

  select * into v_category
  from public.categories
  where id = p_category_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'Category was not found';
  end if;

  select coalesce(array_agg(id), array[]::uuid[]) into v_products
  from public.products where category_id = p_category_id;

  select coalesce(array_agg(id), array[]::uuid[]) into v_children
  from public.categories where parent_id = p_category_id;

  -- Products and child categories are set to no category by the foreign
  -- keys; the relinks put them back under it on restore.
  delete from public.categories where id = p_category_id;

  insert into public.trash_items (kind, record_id, label, detail, payload, deleted_by)
  values (
    'category',
    p_category_id,
    v_category.name,
    format('%s product%s', coalesce(array_length(v_products, 1), 0),
      case when coalesce(array_length(v_products, 1), 0) = 1 then '' else 's' end),
    jsonb_build_object(
      'tables', jsonb_build_array(
        jsonb_build_object('table', 'categories', 'rows', jsonb_build_array(to_jsonb(v_category)))
      ),
      'relinks', jsonb_build_array(
        jsonb_build_object('table', 'products', 'column', 'category_id',
          'value', p_category_id, 'from', null, 'ids', to_jsonb(v_products)),
        jsonb_build_object('table', 'categories', 'column', 'parent_id',
          'value', p_category_id, 'from', null, 'ids', to_jsonb(v_children))
      )
    ),
    v_actor_id
  )
  returning id into v_trash_id;

  return jsonb_build_object(
    'deleted', true,
    'name', v_category.name,
    'trash_id', v_trash_id,
    'products_detached', coalesce(array_length(v_products, 1), 0)
  );
end;
$function$;

create or replace function private.delete_coupon(p_coupon_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_actor_id uuid := (select auth.uid());
  v_coupon public.coupons%rowtype;
  v_trash_id uuid;
begin
  if v_actor_id is null
    or not private.has_any_role(
      array['admin'::public.app_role, 'manager'::public.app_role]
    )
  then
    raise exception using
      errcode = '42501',
      message = 'Only an administrator or manager can delete coupons';
  end if;

  select * into v_coupon
  from public.coupons
  where id = p_coupon_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'Coupon was not found';
  end if;

  -- Orders that used the code keep their discount and the code as text.
  delete from public.coupons where id = p_coupon_id;

  insert into public.trash_items (kind, record_id, label, detail, payload, deleted_by)
  values (
    'coupon',
    p_coupon_id,
    v_coupon.code,
    case when v_coupon.kind = 'percent'
      then format('%s%% off', v_coupon.value)
      else format('BDT %s off', v_coupon.value) end,
    jsonb_build_object(
      'tables', jsonb_build_array(
        jsonb_build_object('table', 'coupons', 'rows', jsonb_build_array(to_jsonb(v_coupon)))
      ),
      'relinks', '[]'::jsonb
    ),
    v_actor_id
  )
  returning id into v_trash_id;

  return jsonb_build_object(
    'deleted', true,
    'code', v_coupon.code,
    'trash_id', v_trash_id
  );
end;
$function$;

-- Delete an order into the trash. Rebuilt from the installed body
-- (pg_get_functiondef, 2026-11-12): the stock reversals are unchanged and
-- are now also recorded, so a restore can put the goods back out.
create or replace function private.delete_staff_order(p_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_actor_id uuid := (select auth.uid());
  v_order public.orders%rowtype;
  v_reservation public.inventory_reservations%rowtype;
  v_active numeric;
  v_returns integer := 0;
  v_return_ids uuid[];
  v_skipped jsonb := '[]'::jsonb;
  v_applied jsonb := '[]'::jsonb;
  v_reason text;
  v_payload jsonb;
  v_trash_id uuid;
  v_customer text;
begin
  if v_actor_id is null
    or not private.has_any_role(array['admin'::public.app_role])
  then
    raise exception using
      errcode = '42501',
      message = 'Only an administrator can delete orders';
  end if;

  select * into v_order
  from public.orders
  where id = p_order_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'Order was not found';
  end if;

  select coalesce(array_agg(id), array[]::uuid[]) into v_return_ids
  from public.returns where order_id = p_order_id;

  select coalesce(nullif(btrim(coalesce(c.full_name, '')), ''), c.phone, c.email, '')
  into v_customer
  from public.customers c where c.id = v_order.customer_id;

  v_payload := jsonb_build_object(
    'tables', jsonb_build_array(
      private.trash_snapshot('orders', 'id', array[p_order_id]),
      private.trash_snapshot('order_items', 'order_id', array[p_order_id]),
      private.trash_snapshot('order_status_events', 'order_id', array[p_order_id]),
      private.trash_snapshot('payment_intents', 'order_id', array[p_order_id]),
      private.trash_snapshot('inventory_reservations', 'order_id', array[p_order_id]),
      private.trash_snapshot('returns', 'order_id', array[p_order_id]),
      private.trash_snapshot('return_items', 'return_id', v_return_ids)
    ),
    'relinks', '[]'::jsonb
  );

  for v_reservation in
    select * from public.inventory_reservations
    where order_id = p_order_id
    for update
  loop
    if v_reservation.fulfilled_quantity > 0 then
      begin
        perform private.apply_inventory_change(
          v_reservation.variant_id, v_reservation.location_id,
          'return_in', v_reservation.fulfilled_quantity,
          v_reservation.fulfilled_quantity, 0, 0, 0,
          'order', p_order_id,
          'Order deleted — handed-over goods returned to shelf',
          extensions.gen_random_uuid(), false
        );
        v_applied := v_applied || jsonb_build_object(
          'variant_id', v_reservation.variant_id,
          'location_id', v_reservation.location_id,
          'movement', 'return_in',
          'quantity', v_reservation.fulfilled_quantity
        );
      exception when others then
        get stacked diagnostics v_reason = message_text;
        v_skipped := v_skipped || jsonb_build_object(
          'variant_id', v_reservation.variant_id,
          'location_id', v_reservation.location_id,
          'movement', 'return_in',
          'quantity', v_reservation.fulfilled_quantity,
          'reason', v_reason
        );
      end;
    end if;

    v_active := v_reservation.quantity
      - v_reservation.released_quantity
      - v_reservation.fulfilled_quantity;
    if v_active > 0 then
      begin
        perform private.apply_inventory_change(
          v_reservation.variant_id, v_reservation.location_id,
          'reservation_release', -v_active,
          0, -v_active, 0, 0,
          'order', p_order_id,
          'Order deleted — reservation released',
          extensions.gen_random_uuid(), false
        );
        v_applied := v_applied || jsonb_build_object(
          'variant_id', v_reservation.variant_id,
          'location_id', v_reservation.location_id,
          'movement', 'reservation_release',
          'quantity', v_active
        );
      exception when others then
        get stacked diagnostics v_reason = message_text;
        v_skipped := v_skipped || jsonb_build_object(
          'variant_id', v_reservation.variant_id,
          'location_id', v_reservation.location_id,
          'movement', 'reservation_release',
          'quantity', v_active,
          'reason', v_reason
        );
      end;
    end if;
  end loop;

  v_payload := v_payload || jsonb_build_object('reversals', v_applied);

  -- return_items cascade with the return row; the bypass lets a completed
  -- return go, since its snapshot is in the payload.
  perform set_config('adhel.trash_bypass', 'on', true);
  delete from public.returns where order_id = p_order_id;
  get diagnostics v_returns = row_count;
  perform set_config('adhel.trash_bypass', '', true);

  delete from public.inventory_reservations where order_id = p_order_id;
  delete from public.payment_intents where order_id = p_order_id;
  -- order_items and order_status_events cascade with the order row.
  delete from public.orders where id = p_order_id;

  insert into public.trash_items (kind, record_id, label, detail, payload, deleted_by)
  values (
    'order', v_order.id, v_order.order_number,
    concat_ws(' · ', nullif(v_customer, ''), format('BDT %s', v_order.total), v_order.status::text),
    v_payload, v_actor_id
  )
  returning id into v_trash_id;

  return jsonb_build_object(
    'order_id', v_order.id,
    'order_number', v_order.order_number,
    'deleted', true,
    'trash_id', v_trash_id,
    'returns_deleted', v_returns,
    'stock_reversals_skipped', v_skipped
  );
end;
$function$;

-- Delete a purchase order into the trash. Rebuilt from the installed body;
-- the guards are unchanged, the snapshot and the operations relink are new.
create or replace function private.delete_purchase_order(p_purchase_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_actor_id uuid := (select auth.uid());
  v_order public.purchase_orders%rowtype;
  v_line_count integer;
  v_operations uuid[];
  v_supplier text;
  v_trash_id uuid;
begin
  if v_actor_id is null
    or not private.has_any_role(array['admin'::public.app_role])
  then
    raise exception using
      errcode = '42501',
      message = 'Only an administrator can delete purchase orders';
  end if;

  select *
  into v_order
  from public.purchase_orders
  where id = p_purchase_order_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'The purchase order was not found';
  end if;

  if v_order.status in ('approved', 'partially_received') then
    raise exception using
      errcode = '55000',
      message = 'Cancel the order first — it still has incoming stock recorded';
  end if;

  if exists (
    select 1
    from public.purchase_order_receipts
    where purchase_order_id = v_order.id
  ) then
    raise exception using
      errcode = '55000',
      message = 'A purchase order with a recorded delivery is a stock record and cannot be deleted';
  end if;

  select count(*)
  into v_line_count
  from public.purchase_order_items
  where purchase_order_id = v_order.id;

  select coalesce(array_agg(id), array[]::uuid[]) into v_operations
  from public.purchase_order_operations
  where purchase_order_id = v_order.id;

  select s.name into v_supplier
  from public.suppliers s where s.id = v_order.supplier_id;

  insert into public.trash_items (kind, record_id, label, detail, payload, deleted_by)
  values (
    'purchase_order', v_order.id, v_order.order_number,
    concat_ws(' · ', v_supplier, v_order.status::text),
    jsonb_build_object(
      'tables', jsonb_build_array(
        private.trash_snapshot('purchase_orders', 'id', array[v_order.id]),
        private.trash_snapshot('purchase_order_items', 'purchase_order_id', array[v_order.id])
      ),
      'relinks', jsonb_build_array(
        jsonb_build_object('table', 'purchase_order_operations', 'column', 'purchase_order_id',
          'value', v_order.id, 'from', null, 'ids', to_jsonb(v_operations))
      )
    ),
    v_actor_id
  )
  returning id into v_trash_id;

  update public.purchase_order_operations
  set purchase_order_id = null
  where purchase_order_id = v_order.id;

  delete from public.purchase_orders
  where id = v_order.id;

  insert into public.audit_events (
    actor_id, event_type, entity_type, entity_id, previous_data, new_data, metadata
  )
  values (
    v_actor_id, 'purchase_order.deleted', 'purchase_order', v_order.id,
    jsonb_build_object(
      'order_number', v_order.order_number,
      'supplier_id', v_order.supplier_id,
      'status', v_order.status,
      'subtotal', v_order.subtotal,
      'line_count', v_line_count
    ),
    null, '{}'::jsonb
  );

  return jsonb_build_object(
    'purchase_order_id', v_order.id,
    'order_number', v_order.order_number,
    'deleted', true,
    'trash_id', v_trash_id
  );
end;
$function$;

-- Put a trash item back. Tables come back in the order they were captured,
-- the record itself strictly and the rest best-effort; then the lines that
-- pointed at it are pointed back. An order also takes its stock back out,
-- inverting exactly the reversals its delete recorded. Orders and purchase
-- orders are admin-only to restore, as they are to delete.
create or replace function private.restore_from_trash(p_trash_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_actor_id uuid := (select auth.uid());
  v_item public.trash_items%rowtype;
  v_entry jsonb;
  v_result jsonb;
  v_tables jsonb := '[]'::jsonb;
  v_skipped jsonb := '[]'::jsonb;
  v_relinks jsonb := '[]'::jsonb;
  v_stock_skipped jsonb := '[]'::jsonb;
  v_first boolean := true;
  v_reason text;
begin
  if v_actor_id is null
    or not private.has_any_role(
      array['admin'::public.app_role, 'manager'::public.app_role]
    )
  then
    raise exception using
      errcode = '42501',
      message = 'Only an administrator or manager can restore from the trash';
  end if;

  select * into v_item
  from public.trash_items
  where id = p_trash_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'That item is no longer in the trash';
  end if;

  if v_item.kind in ('order', 'purchase_order')
    and not private.has_any_role(array['admin'::public.app_role])
  then
    raise exception using
      errcode = '42501',
      message = 'Only an administrator can restore orders and purchase orders';
  end if;

  perform set_config('adhel.trash_bypass', 'on', true);

  for v_entry in
    select value from jsonb_array_elements(coalesce(v_item.payload -> 'tables', '[]'::jsonb))
  loop
    v_result := private.trash_restore_rows(v_entry, v_first);
    v_first := false;
    v_tables := v_tables || jsonb_build_object(
      'table', v_result ->> 'table', 'restored', v_result -> 'restored'
    );
    v_skipped := v_skipped || coalesce(v_result -> 'skipped', '[]'::jsonb);
  end loop;

  for v_entry in
    select value from jsonb_array_elements(coalesce(v_item.payload -> 'relinks', '[]'::jsonb))
  loop
    v_relinks := v_relinks || private.trash_relink(v_entry);
  end loop;

  if v_item.kind = 'order' then
    for v_entry in
      select value from jsonb_array_elements(coalesce(v_item.payload -> 'reversals', '[]'::jsonb))
    loop
      begin
        if v_entry ->> 'movement' = 'return_in' then
          perform private.apply_inventory_change(
            (v_entry ->> 'variant_id')::uuid, (v_entry ->> 'location_id')::uuid,
            'adjustment_out', -((v_entry ->> 'quantity')::numeric),
            -((v_entry ->> 'quantity')::numeric), 0, 0, 0,
            'order', v_item.record_id,
            'Order restored from the trash — handed-over goods taken back off the shelf',
            extensions.gen_random_uuid(), true
          );
        elsif v_entry ->> 'movement' = 'reservation_release' then
          perform private.apply_inventory_change(
            (v_entry ->> 'variant_id')::uuid, (v_entry ->> 'location_id')::uuid,
            'reservation', (v_entry ->> 'quantity')::numeric,
            0, (v_entry ->> 'quantity')::numeric, 0, 0,
            'order', v_item.record_id,
            'Order restored from the trash — reservation re-applied',
            extensions.gen_random_uuid(), true
          );
        end if;
      exception when others then
        get stacked diagnostics v_reason = message_text;
        v_stock_skipped := v_stock_skipped || (v_entry || jsonb_build_object('reason', v_reason));
      end;
    end loop;
  end if;

  perform set_config('adhel.trash_bypass', '', true);

  delete from public.trash_items where id = p_trash_id;

  return jsonb_build_object(
    'restored', true,
    'kind', v_item.kind,
    'label', v_item.label,
    'record_id', v_item.record_id,
    'tables', v_tables,
    'skipped', v_skipped,
    'relinks', v_relinks,
    'stock_restores_skipped', v_stock_skipped
  );
end;
$function$;

-- The trash as the portal shows it. Expired rows are purged first, so the
-- list never shows something that can no longer be restored.
create or replace function private.list_trash()
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if not private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ) then
    raise exception using
      errcode = '42501',
      message = 'Only an administrator or manager can see the trash';
  end if;

  perform private.purge_expired_trash();

  return (
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', t.id,
          'kind', t.kind,
          'record_id', t.record_id,
          'label', t.label,
          'detail', t.detail,
          'deleted_at', t.deleted_at,
          'expires_at', t.expires_at,
          'deleted_by', coalesce(p.full_name, ''),
          'row_count', (
            select coalesce(sum(jsonb_array_length(e -> 'rows')), 0)
            from jsonb_array_elements(coalesce(t.payload -> 'tables', '[]'::jsonb)) e
          )
        )
        order by t.deleted_at desc
      ),
      '[]'::jsonb
    )
    from public.trash_items t
    left join public.profiles p on p.id = t.deleted_by
  );
end;
$function$;

-- Delete one trash item for good, ahead of its 30 days.
create or replace function private.purge_trash_item(p_trash_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_item public.trash_items%rowtype;
begin
  if not private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ) then
    raise exception using
      errcode = '42501',
      message = 'Only an administrator or manager can empty the trash';
  end if;

  select * into v_item from public.trash_items where id = p_trash_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'That item is no longer in the trash';
  end if;

  if v_item.kind in ('order', 'purchase_order')
    and not private.has_any_role(array['admin'::public.app_role])
  then
    raise exception using
      errcode = '42501',
      message = 'Only an administrator can permanently delete orders and purchase orders';
  end if;

  delete from public.trash_items where id = p_trash_id;

  return jsonb_build_object('purged', true, 'kind', v_item.kind, 'label', v_item.label);
end;
$function$;

-- Everything in the trash, gone for good. Admin only, since it covers orders.
create or replace function private.empty_trash()
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_count integer;
begin
  if not private.has_any_role(array['admin'::public.app_role]) then
    raise exception using
      errcode = '42501',
      message = 'Only an administrator can empty the whole trash';
  end if;

  delete from public.trash_items where expires_at is not null;
  get diagnostics v_count = row_count;

  return jsonb_build_object('purged', v_count);
end;
$function$;

-- Public wrappers, as every other staff RPC has them.
create or replace function public.list_trash()
returns jsonb language sql set search_path to ''
as $function$ select private.list_trash(); $function$;

create or replace function public.restore_from_trash(trash_id uuid)
returns jsonb language sql set search_path to ''
as $function$ select private.restore_from_trash(trash_id); $function$;

create or replace function public.purge_trash_item(trash_id uuid)
returns jsonb language sql set search_path to ''
as $function$ select private.purge_trash_item(trash_id); $function$;

create or replace function public.empty_trash()
returns jsonb language sql set search_path to ''
as $function$ select private.empty_trash(); $function$;

create or replace function public.delete_supplier(supplier_id uuid)
returns jsonb language sql set search_path to ''
as $function$ select private.delete_supplier(supplier_id); $function$;

create or replace function public.delete_category(category_id uuid)
returns jsonb language sql set search_path to ''
as $function$ select private.delete_category(category_id); $function$;

create or replace function public.delete_coupon(coupon_id uuid)
returns jsonb language sql set search_path to ''
as $function$ select private.delete_coupon(coupon_id); $function$;

-- Internal helpers run only inside the definer functions above.
revoke all on function private.trash_snapshot(text, text, uuid[]) from public, anon, authenticated;
revoke all on function private.trash_restore_rows(jsonb, boolean) from public, anon, authenticated;
revoke all on function private.trash_relink(jsonb) from public, anon, authenticated;
revoke all on function private.deleted_customer_id() from public, anon, authenticated;
revoke all on function private.deleted_supplier_id() from public, anon, authenticated;
revoke all on function private.purge_expired_trash() from public, anon, authenticated;

-- The staff-facing pairs: signed-in only, with the role check inside each.
revoke execute on function private.list_trash() from public, anon;
revoke execute on function private.restore_from_trash(uuid) from public, anon;
revoke execute on function private.purge_trash_item(uuid) from public, anon;
revoke execute on function private.empty_trash() from public, anon;
revoke execute on function private.delete_supplier(uuid) from public, anon;
revoke execute on function private.delete_category(uuid) from public, anon;
revoke execute on function private.delete_coupon(uuid) from public, anon;
grant execute on function private.list_trash() to authenticated;
grant execute on function private.restore_from_trash(uuid) to authenticated;
grant execute on function private.purge_trash_item(uuid) to authenticated;
grant execute on function private.empty_trash() to authenticated;
grant execute on function private.delete_supplier(uuid) to authenticated;
grant execute on function private.delete_category(uuid) to authenticated;
grant execute on function private.delete_coupon(uuid) to authenticated;

revoke execute on function public.list_trash() from public, anon;
revoke execute on function public.restore_from_trash(uuid) from public, anon;
revoke execute on function public.purge_trash_item(uuid) from public, anon;
revoke execute on function public.empty_trash() from public, anon;
revoke execute on function public.delete_supplier(uuid) from public, anon;
revoke execute on function public.delete_category(uuid) from public, anon;
revoke execute on function public.delete_coupon(uuid) from public, anon;
grant execute on function public.list_trash() to authenticated, service_role;
grant execute on function public.restore_from_trash(uuid) to authenticated, service_role;
grant execute on function public.purge_trash_item(uuid) to authenticated, service_role;
grant execute on function public.empty_trash() to authenticated, service_role;
grant execute on function public.delete_supplier(uuid) to authenticated, service_role;
grant execute on function public.delete_category(uuid) to authenticated, service_role;
grant execute on function public.delete_coupon(uuid) to authenticated, service_role;

commit;
