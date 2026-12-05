-- Vendor company types, multi-variant products, and a purchase-order flow
-- that admits drafts being edited and deliveries arriving short.
begin;

-- What kind of business the vendor is (manufacturer, distributor, wholesaler,
-- importer…). Free text so the portal can offer suggestions without a rigid
-- enum blocking a type nobody predicted.
alter table public.suppliers
  add column if not exists company_type text;

comment on column public.suppliers.company_type is
  'Kind of business: Manufacturer, Distributor, Wholesaler, Importer, etc.';

-- Add a variant (100 ML, 250 ML, 1 KG, dozen…) to an existing product.
-- Mirrors create_catalog_item's validation; the product keeps its name,
-- brand, category, and artwork while each variant carries its own size,
-- unit, price, and barcode.
create or replace function private.add_catalog_variant(
  p_product_id uuid,
  p_variant_name text,
  p_sku text,
  p_barcode text,
  p_symbology text,
  p_price numeric,
  p_reorder_point numeric,
  p_unit_name text,
  p_compare_at_price numeric default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid := (select auth.uid());
  v_role public.app_role;
  v_variant_id uuid;
  v_barcode_id uuid;
begin
  select role
  into v_role
  from public.profiles
  where id = v_actor_id
    and is_active;

  if v_role not in ('admin', 'manager') then
    raise exception using
      errcode = '42501',
      message = 'Only an administrator or manager can create catalog items';
  end if;

  if not exists (select 1 from public.products where id = p_product_id) then
    raise exception using errcode = 'P0002', message = 'The product does not exist';
  end if;

  if btrim(coalesce(p_variant_name, '')) = ''
    or btrim(coalesce(p_sku, '')) = ''
  then
    raise exception using
      errcode = '22023',
      message = 'Variant name and SKU are required';
  end if;

  if p_price < 0 or p_reorder_point < 0 then
    raise exception using
      errcode = '22023',
      message = 'Price and reorder point cannot be negative';
  end if;

  if p_compare_at_price is not null and p_compare_at_price < p_price then
    raise exception using
      errcode = '22023',
      message = 'The compare-at price must be at least the selling price';
  end if;

  if exists (
    select 1
    from public.product_variants
    where product_id = p_product_id
      and lower(name) = lower(btrim(p_variant_name))
      and status = 'active'
  ) then
    raise exception using
      errcode = '23505',
      message = 'This product already has a variant with that name';
  end if;

  if nullif(btrim(coalesce(p_barcode, '')), '') is not null
    and p_symbology not in (
      'UPC_A',
      'UPC_E',
      'EAN_8',
      'EAN_13',
      'CODE_128',
      'QR',
      'MANUAL'
    )
  then
    raise exception using errcode = '22023', message = 'Unsupported barcode symbology';
  end if;

  insert into public.product_variants (
    product_id,
    name,
    sku,
    unit_name,
    price,
    compare_at_price,
    reorder_point,
    status
  )
  values (
    p_product_id,
    btrim(p_variant_name),
    upper(btrim(p_sku)),
    coalesce(nullif(btrim(coalesce(p_unit_name, '')), ''), 'piece'),
    p_price,
    p_compare_at_price,
    p_reorder_point,
    'active'
  )
  returning id into v_variant_id;

  if nullif(btrim(coalesce(p_barcode, '')), '') is not null then
    insert into public.product_barcodes (
      variant_id,
      barcode,
      symbology,
      is_primary
    )
    values (
      v_variant_id,
      btrim(p_barcode),
      p_symbology,
      true
    )
    returning id into v_barcode_id;
  end if;

  insert into public.inventory_balances (variant_id, location_id)
  select v_variant_id, id
  from public.inventory_locations
  where is_active
  on conflict (variant_id, location_id) do nothing;

  return jsonb_build_object(
    'product_id', p_product_id,
    'variant_id', v_variant_id,
    'barcode_id', v_barcode_id,
    'sku', upper(btrim(p_sku))
  );
end;
$$;

create or replace function public.add_catalog_variant(
  product_id uuid,
  variant_name text,
  sku text,
  barcode text,
  symbology text,
  price numeric,
  reorder_point numeric,
  unit_name text,
  compare_at_price numeric default null
)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select private.add_catalog_variant(
    product_id,
    variant_name,
    sku,
    barcode,
    symbology,
    price,
    reorder_point,
    unit_name,
    compare_at_price
  );
$$;

revoke all on function private.add_catalog_variant(
  uuid, text, text, text, text, numeric, numeric, text, numeric
) from public, anon;
grant execute on function private.add_catalog_variant(
  uuid, text, text, text, text, numeric, numeric, text, numeric
) to authenticated;
revoke all on function public.add_catalog_variant(
  uuid, text, text, text, text, numeric, numeric, text, numeric
) from public, anon;
grant execute on function public.add_catalog_variant(
  uuid, text, text, text, text, numeric, numeric, text, numeric
) to authenticated;

-- Edit a draft purchase order in place: header and lines are replaced
-- wholesale. Only drafts qualify — once an order is confirmed its lines are
-- financial history and receiving is the only thing that may touch them.
-- A full replace re-run with the same payload lands in the same state, so
-- this function needs no idempotency ledger.
create or replace function private.update_purchase_order(
  p_purchase_order_id uuid,
  p_supplier_id uuid,
  p_expected_at date,
  p_notes text,
  p_lines jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid := (select auth.uid());
  v_role public.app_role;
  v_order public.purchase_orders%rowtype;
  v_subtotal numeric(14, 2);
begin
  select role
  into v_role
  from public.profiles
  where id = v_actor_id
    and is_active;

  if v_role not in ('admin', 'manager') then
    raise exception using
      errcode = '42501',
      message = 'An admin or manager role is required to update purchase orders';
  end if;

  select *
  into v_order
  from public.purchase_orders
  where id = p_purchase_order_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'The purchase order was not found';
  end if;

  if v_order.status <> 'draft' then
    raise exception using
      errcode = '55000',
      message = 'Only a draft purchase order can be edited';
  end if;

  if not exists (
    select 1
    from public.suppliers
    where id = p_supplier_id
      and is_active
  ) then
    raise exception using errcode = '23503', message = 'The supplier is not active';
  end if;

  if jsonb_typeof(p_lines) is distinct from 'array'
    or jsonb_array_length(p_lines) = 0
    or jsonb_array_length(p_lines) > 100
  then
    raise exception using
      errcode = '22023',
      message = 'A purchase order requires between 1 and 100 lines';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_lines) line
    where nullif(line ->> 'variant_id', '') is null
      or coalesce((line ->> 'quantity')::numeric, 0) <= 0
      or coalesce((line ->> 'unit_cost')::numeric, -1) < 0
  ) then
    raise exception using
      errcode = '22023',
      message = 'Every purchase-order line requires a variant, positive quantity, and non-negative unit cost';
  end if;

  if (
    select count(*)
    from jsonb_array_elements(p_lines)
  ) <> (
    select count(distinct (line ->> 'variant_id')::uuid)
    from jsonb_array_elements(p_lines) line
  ) then
    raise exception using
      errcode = '23505',
      message = 'A product variant can appear only once on a purchase order';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_lines) line
    left join public.product_variants variant
      on variant.id = (line ->> 'variant_id')::uuid
      and variant.status = 'active'
    where variant.id is null
  ) then
    raise exception using errcode = '23503', message = 'A purchase-order variant is not active';
  end if;

  select round(sum(
    (line ->> 'quantity')::numeric * (line ->> 'unit_cost')::numeric
  ), 2)
  into v_subtotal
  from jsonb_array_elements(p_lines) line;

  delete from public.purchase_order_items
  where purchase_order_id = v_order.id;

  insert into public.purchase_order_items (
    purchase_order_id,
    variant_id,
    quantity_ordered,
    unit_cost
  )
  select
    v_order.id,
    (line ->> 'variant_id')::uuid,
    (line ->> 'quantity')::numeric,
    (line ->> 'unit_cost')::numeric
  from jsonb_array_elements(p_lines) line;

  update public.purchase_orders
  set
    supplier_id = p_supplier_id,
    expected_at = p_expected_at,
    subtotal = v_subtotal,
    notes = nullif(btrim(coalesce(p_notes, '')), '')
  where id = v_order.id;

  insert into public.audit_events (
    actor_id,
    event_type,
    entity_type,
    entity_id,
    previous_data,
    new_data
  )
  values (
    v_actor_id,
    'purchase_order.draft_edited',
    'purchase_order',
    v_order.id,
    jsonb_build_object('subtotal', v_order.subtotal, 'supplier_id', v_order.supplier_id),
    jsonb_build_object(
      'subtotal', v_subtotal,
      'supplier_id', p_supplier_id,
      'line_count', jsonb_array_length(p_lines)
    )
  );

  return jsonb_build_object(
    'purchase_order_id', v_order.id,
    'order_number', v_order.order_number,
    'status', 'draft',
    'subtotal', v_subtotal,
    'line_count', jsonb_array_length(p_lines)
  );
end;
$$;

create or replace function public.update_purchase_order(
  purchase_order_id uuid,
  supplier_id uuid,
  expected_at date,
  notes text,
  lines jsonb
)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select private.update_purchase_order(
    purchase_order_id,
    supplier_id,
    expected_at,
    notes,
    lines
  );
$$;

revoke all on function private.update_purchase_order(uuid, uuid, date, text, jsonb)
  from public, anon;
grant execute on function private.update_purchase_order(uuid, uuid, date, text, jsonb)
  to authenticated;
revoke all on function public.update_purchase_order(uuid, uuid, date, text, jsonb)
  from public, anon;
grant execute on function public.update_purchase_order(uuid, uuid, date, text, jsonb)
  to authenticated;

-- The status workflow gains 'closed': a delivery arrived short and the
-- missing quantity will never come, so the remaining in-transit stock is
-- backed out (exactly as a cancellation would) while what was received keeps
-- its receipts. The staff portal shows 'closed' as Received.
create or replace function private.update_purchase_order_status(
  p_purchase_order_id uuid,
  p_status public.purchase_order_status,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid := (select auth.uid());
  v_role public.app_role;
  v_order public.purchase_orders%rowtype;
  v_item public.purchase_order_items%rowtype;
  v_operation public.purchase_order_operations%rowtype;
  v_request_hash text;
  v_inserted integer;
  v_remaining numeric(14, 3);
  v_line_hash text;
  v_line_key uuid;
  v_result jsonb;
begin
  select role
  into v_role
  from public.profiles
  where id = v_actor_id
    and is_active;

  if v_role not in ('admin', 'manager') then
    raise exception using
      errcode = '42501',
      message = 'An admin or manager role is required to update purchase orders';
  end if;

  if p_idempotency_key is null then
    raise exception using errcode = '22004', message = 'An idempotency key is required';
  end if;

  if p_status not in ('submitted', 'approved', 'cancelled', 'closed') then
    raise exception using
      errcode = '22023',
      message = 'The requested purchase-order status is not supported by this workflow';
  end if;

  v_request_hash := encode(
    extensions.digest(
      convert_to(
        jsonb_build_object(
          'purchase_order_id', p_purchase_order_id,
          'status', p_status
        )::text,
        'UTF8'
      ),
      'sha256'
    ),
    'hex'
  );

  insert into public.purchase_order_operations (
    purchase_order_id,
    actor_id,
    operation_type,
    request_hash,
    idempotency_key
  )
  values (
    p_purchase_order_id,
    v_actor_id,
    'status:' || p_status::text,
    v_request_hash,
    p_idempotency_key
  )
  on conflict (idempotency_key) do nothing;

  get diagnostics v_inserted = row_count;

  select *
  into v_operation
  from public.purchase_order_operations
  where idempotency_key = p_idempotency_key
  for update;

  if v_operation.request_hash <> v_request_hash then
    raise exception using
      errcode = '23505',
      message = 'The idempotency key was already used for a different purchase-order request';
  end if;

  if v_inserted = 0 then
    if v_operation.status <> 'completed' or v_operation.result is null then
      raise exception using
        errcode = '40001',
        message = 'The matching purchase-order operation is still processing';
    end if;
    return v_operation.result || jsonb_build_object('idempotent', true);
  end if;

  select *
  into v_order
  from public.purchase_orders
  where id = p_purchase_order_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'The purchase order was not found';
  end if;

  if not (
    (v_order.status = 'draft' and p_status in ('submitted', 'cancelled'))
    or (v_order.status = 'submitted' and p_status in ('approved', 'cancelled'))
    or (v_order.status in ('approved', 'partially_received')
      and p_status in ('cancelled', 'closed'))
  ) then
    raise exception using
      errcode = '55000',
      message = format(
        'Purchase order cannot move from %s to %s',
        v_order.status,
        p_status
      );
  end if;

  if p_status = 'approved' then
    for v_item in
      select *
      from public.purchase_order_items
      where purchase_order_id = v_order.id
      order by id
      for update
    loop
      v_remaining := v_item.quantity_ordered - v_item.quantity_received;
      if v_remaining > 0 then
        v_line_hash := md5(p_idempotency_key::text || ':' || v_item.id::text);
        v_line_key := (
          substr(v_line_hash, 1, 8) || '-' ||
          substr(v_line_hash, 9, 4) || '-' ||
          substr(v_line_hash, 13, 4) || '-' ||
          substr(v_line_hash, 17, 4) || '-' ||
          substr(v_line_hash, 21, 12)
        )::uuid;

        perform private.apply_inventory_change(
          v_item.variant_id,
          v_order.destination_location_id,
          'transfer_in',
          v_remaining,
          0,
          0,
          0,
          v_remaining,
          'purchase_order',
          v_order.id,
          'Purchase order approved; stock is now in transit',
          v_line_key,
          false
        );
      end if;
    end loop;
  elsif p_status in ('cancelled', 'closed')
    and v_order.status in ('approved', 'partially_received')
  then
    for v_item in
      select *
      from public.purchase_order_items
      where purchase_order_id = v_order.id
      order by id
      for update
    loop
      v_remaining := v_item.quantity_ordered - v_item.quantity_received;
      if v_remaining > 0 then
        v_line_hash := md5(p_idempotency_key::text || ':' || v_item.id::text);
        v_line_key := (
          substr(v_line_hash, 1, 8) || '-' ||
          substr(v_line_hash, 9, 4) || '-' ||
          substr(v_line_hash, 13, 4) || '-' ||
          substr(v_line_hash, 17, 4) || '-' ||
          substr(v_line_hash, 21, 12)
        )::uuid;

        perform private.apply_inventory_change(
          v_item.variant_id,
          v_order.destination_location_id,
          'transfer_out',
          -v_remaining,
          0,
          0,
          0,
          -v_remaining,
          'purchase_order',
          v_order.id,
          case
            when p_status = 'closed'
              then 'Purchase order closed short; undelivered stock removed'
            else 'Purchase order cancelled; incoming stock removed'
          end,
          v_line_key,
          false
        );
      end if;
    end loop;
  end if;

  update public.purchase_orders
  set
    status = p_status,
    approved_by = case when p_status = 'approved' then v_actor_id else approved_by end,
    approved_at = case when p_status = 'approved' then now() else approved_at end
  where id = v_order.id;

  insert into public.audit_events (
    actor_id,
    event_type,
    entity_type,
    entity_id,
    previous_data,
    new_data,
    metadata
  )
  values (
    v_actor_id,
    'purchase_order.status_changed',
    'purchase_order',
    v_order.id,
    jsonb_build_object('status', v_order.status),
    jsonb_build_object('status', p_status),
    jsonb_build_object('idempotency_key', p_idempotency_key)
  );

  v_result := jsonb_build_object(
    'purchase_order_id', v_order.id,
    'order_number', v_order.order_number,
    'previous_status', v_order.status,
    'status', p_status,
    'idempotent', false
  );

  update public.purchase_order_operations
  set
    status = 'completed',
    result = v_result,
    completed_at = now()
  where id = v_operation.id;

  return v_result;
end;
$$;

commit;
