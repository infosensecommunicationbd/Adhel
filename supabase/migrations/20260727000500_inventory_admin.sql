begin;

create or replace function private.create_catalog_item(
  p_product_name text,
  p_variant_name text,
  p_sku text,
  p_barcode text,
  p_symbology text,
  p_price numeric,
  p_reorder_point numeric,
  p_unit_name text,
  p_brand text default null,
  p_category_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid := (select auth.uid());
  v_role public.app_role;
  v_product_id uuid;
  v_variant_id uuid;
  v_barcode_id uuid;
  v_slug text;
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

  if btrim(coalesce(p_product_name, '')) = ''
    or btrim(coalesce(p_variant_name, '')) = ''
    or btrim(coalesce(p_sku, '')) = ''
  then
    raise exception using
      errcode = '22023',
      message = 'Product name, variant name, and SKU are required';
  end if;

  if p_price < 0 or p_reorder_point < 0 then
    raise exception using
      errcode = '22023',
      message = 'Price and reorder point cannot be negative';
  end if;

  if p_category_id is not null
    and not exists (
      select 1 from public.categories where id = p_category_id and is_active
    )
  then
    raise exception using errcode = '23503', message = 'The category is not active';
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

  v_slug := trim(
    both '-' from regexp_replace(lower(p_product_name), '[^a-z0-9]+', '-', 'g')
  ) || '-' || left(replace(extensions.gen_random_uuid()::text, '-', ''), 6);

  insert into public.products (
    category_id,
    name,
    slug,
    brand,
    status,
    created_by
  )
  values (
    p_category_id,
    btrim(p_product_name),
    v_slug,
    nullif(btrim(coalesce(p_brand, '')), ''),
    'active',
    v_actor_id
  )
  returning id into v_product_id;

  insert into public.product_variants (
    product_id,
    name,
    sku,
    unit_name,
    price,
    reorder_point,
    status
  )
  values (
    v_product_id,
    btrim(p_variant_name),
    upper(btrim(p_sku)),
    coalesce(nullif(btrim(coalesce(p_unit_name, '')), ''), 'piece'),
    p_price,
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
    'product_id', v_product_id,
    'variant_id', v_variant_id,
    'barcode_id', v_barcode_id,
    'sku', upper(btrim(p_sku))
  );
end;
$$;

create or replace function public.create_catalog_item(
  product_name text,
  variant_name text,
  sku text,
  barcode text,
  symbology text,
  price numeric,
  reorder_point numeric,
  unit_name text,
  brand text default null,
  category_id uuid default null
)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select private.create_catalog_item(
    product_name,
    variant_name,
    sku,
    barcode,
    symbology,
    price,
    reorder_point,
    unit_name,
    brand,
    category_id
  );
$$;

create or replace function private.post_physical_count(
  p_variant_id uuid,
  p_location_id uuid,
  p_counted_quantity numeric,
  p_reference_id uuid,
  p_note text,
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
  v_balance public.inventory_balances%rowtype;
  v_difference numeric(14, 3);
begin
  select role
  into v_role
  from public.profiles
  where id = v_actor_id
    and is_active;

  if v_role not in ('admin', 'manager', 'staff') then
    raise exception using
      errcode = '42501',
      message = 'Only inventory staff can post a physical count';
  end if;

  if p_counted_quantity < 0 then
    raise exception using
      errcode = '22023',
      message = 'Counted quantity cannot be negative';
  end if;

  insert into public.inventory_balances (variant_id, location_id)
  values (p_variant_id, p_location_id)
  on conflict (variant_id, location_id) do nothing;

  select *
  into v_balance
  from public.inventory_balances
  where variant_id = p_variant_id
    and location_id = p_location_id
  for update;

  v_difference := p_counted_quantity - v_balance.on_hand;

  if v_difference = 0 then
    raise exception using
      errcode = '22023',
      message = 'The physical count matches the current on-hand quantity';
  end if;

  return private.apply_inventory_change(
    p_variant_id,
    p_location_id,
    'count',
    v_difference,
    v_difference,
    0,
    0,
    0,
    'stock_count',
    p_reference_id,
    coalesce(nullif(btrim(coalesce(p_note, '')), ''), 'Physical stock count'),
    p_idempotency_key,
    false
  );
end;
$$;

create or replace function public.post_physical_count(
  variant_id uuid,
  location_id uuid,
  counted_quantity numeric,
  reference_id uuid,
  note text,
  idempotency_key uuid
)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select private.post_physical_count(
    variant_id,
    location_id,
    counted_quantity,
    reference_id,
    note,
    idempotency_key
  );
$$;

create or replace function private.inspect_return(
  p_variant_id uuid,
  p_location_id uuid,
  p_quantity numeric,
  p_disposition public.return_disposition,
  p_reference_id uuid,
  p_reason text,
  p_receipt_idempotency_key uuid,
  p_disposition_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid := (select auth.uid());
  v_role public.app_role;
  v_receipt jsonb;
  v_damage jsonb;
begin
  select role
  into v_role
  from public.profiles
  where id = v_actor_id
    and is_active;

  if v_role not in ('admin', 'manager', 'staff') then
    raise exception using
      errcode = '42501',
      message = 'Only inventory staff can inspect a return';
  end if;

  if p_quantity <= 0 then
    raise exception using
      errcode = '22023',
      message = 'Return quantity must be greater than zero';
  end if;

  if p_disposition not in ('restock', 'damaged') then
    raise exception using
      errcode = '22023',
      message = 'This workflow supports restock or damaged disposition';
  end if;

  v_receipt := private.apply_inventory_change(
    p_variant_id,
    p_location_id,
    'return_in',
    p_quantity,
    p_quantity,
    0,
    0,
    0,
    'customer_return',
    p_reference_id,
    coalesce(nullif(btrim(coalesce(p_reason, '')), ''), 'Returned item passed inspection'),
    p_receipt_idempotency_key,
    false
  );

  if p_disposition = 'damaged' then
    v_damage := private.apply_inventory_change(
      p_variant_id,
      p_location_id,
      'damage',
      p_quantity,
      0,
      0,
      p_quantity,
      0,
      'return_inspection',
      p_reference_id,
      coalesce(nullif(btrim(coalesce(p_reason, '')), ''), 'Returned item failed inspection'),
      p_disposition_idempotency_key,
      false
    );
  end if;

  return jsonb_build_object(
    'disposition', p_disposition,
    'receipt', v_receipt,
    'damage', v_damage
  );
end;
$$;

create or replace function public.inspect_return(
  variant_id uuid,
  location_id uuid,
  quantity numeric,
  disposition public.return_disposition,
  reference_id uuid,
  reason text,
  receipt_idempotency_key uuid,
  disposition_idempotency_key uuid
)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select private.inspect_return(
    variant_id,
    location_id,
    quantity,
    disposition,
    reference_id,
    reason,
    receipt_idempotency_key,
    disposition_idempotency_key
  );
$$;

revoke all on function private.create_catalog_item(
  text,
  text,
  text,
  text,
  text,
  numeric,
  numeric,
  text,
  text,
  uuid
) from public, anon;

grant execute on function private.create_catalog_item(
  text,
  text,
  text,
  text,
  text,
  numeric,
  numeric,
  text,
  text,
  uuid
) to authenticated;

revoke all on function public.create_catalog_item(
  text,
  text,
  text,
  text,
  text,
  numeric,
  numeric,
  text,
  text,
  uuid
) from public, anon;

grant execute on function public.create_catalog_item(
  text,
  text,
  text,
  text,
  text,
  numeric,
  numeric,
  text,
  text,
  uuid
) to authenticated;

revoke all on function private.post_physical_count(
  uuid,
  uuid,
  numeric,
  uuid,
  text,
  uuid
) from public, anon;

grant execute on function private.post_physical_count(
  uuid,
  uuid,
  numeric,
  uuid,
  text,
  uuid
) to authenticated;

revoke all on function public.post_physical_count(
  uuid,
  uuid,
  numeric,
  uuid,
  text,
  uuid
) from public, anon;

grant execute on function public.post_physical_count(
  uuid,
  uuid,
  numeric,
  uuid,
  text,
  uuid
) to authenticated;

revoke all on function private.inspect_return(
  uuid,
  uuid,
  numeric,
  public.return_disposition,
  uuid,
  text,
  uuid,
  uuid
) from public, anon;

grant execute on function private.inspect_return(
  uuid,
  uuid,
  numeric,
  public.return_disposition,
  uuid,
  text,
  uuid,
  uuid
) to authenticated;

revoke all on function public.inspect_return(
  uuid,
  uuid,
  numeric,
  public.return_disposition,
  uuid,
  text,
  uuid,
  uuid
) from public, anon;

grant execute on function public.inspect_return(
  uuid,
  uuid,
  numeric,
  public.return_disposition,
  uuid,
  text,
  uuid,
  uuid
) to authenticated;

commit;
