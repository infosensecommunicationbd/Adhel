-- Products can be sorted into stock groups A–E for staff-side organisation.
alter table public.products
  add column if not exists product_group text
  constraint products_product_group_check
  check (product_group is null or product_group in ('A', 'B', 'C', 'D', 'E'));

-- Recreate the catalog RPCs with the new parameter. Dropped first so the old
-- signatures do not linger as ambiguous overloads for PostgREST.
drop function if exists public.create_catalog_item(text, text, text, text, text, numeric, numeric, text, text, uuid, text, numeric);
drop function if exists public.update_catalog_item(uuid, text, text, text, numeric, numeric, text, uuid, text, numeric);
drop function if exists private.create_catalog_item(text, text, text, text, text, numeric, numeric, text, text, uuid, text, numeric);
drop function if exists private.update_catalog_item(uuid, text, text, text, numeric, numeric, text, uuid, text, numeric);

create function private.create_catalog_item(
  p_product_name text,
  p_variant_name text,
  p_sku text,
  p_barcode text,
  p_symbology text,
  p_price numeric,
  p_reorder_point numeric,
  p_unit_name text,
  p_brand text default null,
  p_category_id uuid default null,
  p_image_url text default null,
  p_compare_at_price numeric default null,
  p_product_group text default null
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_actor_id uuid := (select auth.uid());
  v_role public.app_role;
  v_product_id uuid;
  v_variant_id uuid;
  v_barcode_id uuid;
  v_slug text;
  v_group text := upper(nullif(btrim(coalesce(p_product_group, '')), ''));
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

  -- product_variants carries check (compare_at_price >= price). Reject it here
  -- so staff see the reason instead of a raw constraint violation.
  if p_compare_at_price is not null and p_compare_at_price < p_price then
    raise exception using
      errcode = '22023',
      message = 'The compare-at price must be at least the selling price';
  end if;

  if v_group is not null and v_group not in ('A', 'B', 'C', 'D', 'E') then
    raise exception using
      errcode = '22023',
      message = 'Group must be A, B, C, D, or E';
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
    product_group,
    image_url,
    status,
    created_by
  )
  values (
    p_category_id,
    btrim(p_product_name),
    v_slug,
    nullif(btrim(coalesce(p_brand, '')), ''),
    v_group,
    nullif(btrim(coalesce(p_image_url, '')), ''),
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
    compare_at_price,
    reorder_point,
    status
  )
  values (
    v_product_id,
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
    'product_id', v_product_id,
    'variant_id', v_variant_id,
    'barcode_id', v_barcode_id,
    'sku', upper(btrim(p_sku))
  );
end;
$function$;

create function private.update_catalog_item(
  p_variant_id uuid,
  p_product_name text,
  p_variant_name text,
  p_unit_name text,
  p_price numeric,
  p_compare_at_price numeric default null,
  p_brand text default null,
  p_category_id uuid default null,
  p_image_url text default null,
  p_reorder_point numeric default null,
  p_product_group text default null
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_actor_id uuid := (select auth.uid());
  v_role public.app_role;
  v_product_id uuid;
  v_group text := upper(nullif(btrim(coalesce(p_product_group, '')), ''));
begin
  select role
  into v_role
  from public.profiles
  where id = v_actor_id
    and is_active;

  if v_role not in ('admin', 'manager') then
    raise exception using
      errcode = '42501',
      message = 'Only an administrator or manager can edit catalog items';
  end if;

  select product_id
  into v_product_id
  from public.product_variants
  where id = p_variant_id;

  if v_product_id is null then
    raise exception using errcode = '23503', message = 'The product variant does not exist';
  end if;

  if btrim(coalesce(p_product_name, '')) = ''
    or btrim(coalesce(p_variant_name, '')) = ''
  then
    raise exception using
      errcode = '22023',
      message = 'Product name and variant name are required';
  end if;

  if p_price < 0 or (p_reorder_point is not null and p_reorder_point < 0) then
    raise exception using
      errcode = '22023',
      message = 'Price and reorder point cannot be negative';
  end if;

  if p_compare_at_price is not null and p_compare_at_price < p_price then
    raise exception using
      errcode = '22023',
      message = 'The compare-at price must be at least the selling price';
  end if;

  if v_group is not null and v_group not in ('A', 'B', 'C', 'D', 'E') then
    raise exception using
      errcode = '22023',
      message = 'Group must be A, B, C, D, or E';
  end if;

  if p_category_id is not null
    and not exists (
      select 1 from public.categories where id = p_category_id and is_active
    )
  then
    raise exception using errcode = '23503', message = 'The category is not active';
  end if;

  update public.products
  set
    name = btrim(p_product_name),
    brand = nullif(btrim(coalesce(p_brand, '')), ''),
    product_group = v_group,
    image_url = nullif(btrim(coalesce(p_image_url, '')), ''),
    category_id = p_category_id,
    updated_at = now()
  where id = v_product_id;

  update public.product_variants
  set
    name = btrim(p_variant_name),
    unit_name = coalesce(nullif(btrim(coalesce(p_unit_name, '')), ''), 'piece'),
    price = p_price,
    compare_at_price = p_compare_at_price,
    reorder_point = coalesce(p_reorder_point, reorder_point),
    updated_at = now()
  where id = p_variant_id;

  return jsonb_build_object(
    'product_id', v_product_id,
    'variant_id', p_variant_id
  );
end;
$function$;

create function public.create_catalog_item(
  product_name text,
  variant_name text,
  sku text,
  barcode text,
  symbology text,
  price numeric,
  reorder_point numeric,
  unit_name text,
  brand text default null,
  category_id uuid default null,
  image_url text default null,
  compare_at_price numeric default null,
  product_group text default null
)
returns jsonb
language sql
set search_path to ''
as $function$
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
    category_id,
    image_url,
    compare_at_price,
    product_group
  );
$function$;

create function public.update_catalog_item(
  variant_id uuid,
  product_name text,
  variant_name text,
  unit_name text,
  price numeric,
  compare_at_price numeric default null,
  brand text default null,
  category_id uuid default null,
  image_url text default null,
  reorder_point numeric default null,
  product_group text default null
)
returns jsonb
language sql
set search_path to ''
as $function$
  select private.update_catalog_item(
    variant_id,
    product_name,
    variant_name,
    unit_name,
    price,
    compare_at_price,
    brand,
    category_id,
    image_url,
    reorder_point,
    product_group
  );
$function$;

-- Mirror the grants the previous versions carried.
revoke execute on function private.create_catalog_item(text, text, text, text, text, numeric, numeric, text, text, uuid, text, numeric, text) from public;
revoke execute on function private.update_catalog_item(uuid, text, text, text, numeric, numeric, text, uuid, text, numeric, text) from public;
revoke execute on function public.create_catalog_item(text, text, text, text, text, numeric, numeric, text, text, uuid, text, numeric, text) from public;
revoke execute on function public.update_catalog_item(uuid, text, text, text, numeric, numeric, text, uuid, text, numeric, text) from public;
grant execute on function private.create_catalog_item(text, text, text, text, text, numeric, numeric, text, text, uuid, text, numeric, text) to authenticated;
grant execute on function private.update_catalog_item(uuid, text, text, text, numeric, numeric, text, uuid, text, numeric, text) to authenticated;
grant execute on function public.create_catalog_item(text, text, text, text, text, numeric, numeric, text, text, uuid, text, numeric, text) to authenticated, service_role;
grant execute on function public.update_catalog_item(uuid, text, text, text, numeric, numeric, text, uuid, text, numeric, text) to authenticated, service_role;
