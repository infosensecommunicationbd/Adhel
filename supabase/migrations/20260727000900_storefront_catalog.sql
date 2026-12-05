begin;

-- The storefront needs a product image. Uploaded assets belong in the
-- product-images bucket; this column holds an externally hosted URL.
alter table public.products
  add column if not exists image_url text;

-- Storefront catalog read.
--
-- Shoppers cannot select inventory_balances directly: balances_staff_read
-- restricts it to staff. This definer function is the only path by which a
-- customer learns availability, and it returns the aggregate sellable figure
-- only. on_hand, reserved, damaged, in_transit and cost never leave staff
-- scope.
create or replace function private.get_storefront_catalog()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'product_id', entry.product_id,
        'variant_id', entry.variant_id,
        'sku', entry.sku,
        'product_name', entry.product_name,
        'variant_name', entry.variant_name,
        'unit_name', entry.unit_name,
        'brand', entry.brand,
        'image_url', entry.image_url,
        'category_name', entry.category_name,
        'price', entry.price,
        'compare_at_price', entry.compare_at_price,
        'is_featured', entry.is_featured,
        'available', entry.available
      )
      order by entry.category_sort, entry.product_name, entry.variant_name
    ),
    '[]'::jsonb
  )
  from (
    select
      p.id as product_id,
      v.id as variant_id,
      v.sku as sku,
      p.name as product_name,
      v.name as variant_name,
      v.unit_name as unit_name,
      p.brand as brand,
      p.image_url as image_url,
      c.name as category_name,
      coalesce(c.sort_order, 2147483647) as category_sort,
      v.price as price,
      v.compare_at_price as compare_at_price,
      p.is_featured as is_featured,
      coalesce(b.available, 0) as available
    from public.product_variants v
    join public.products p on p.id = v.product_id
    left join public.categories c on c.id = p.category_id
    left join lateral (
      select sum(ib.available) as available
      from public.inventory_balances ib
      where ib.variant_id = v.id
    ) b on true
    where p.status = 'active'
      and v.status = 'active'
  ) entry;
$$;

create or replace function public.get_storefront_catalog()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select private.get_storefront_catalog();
$$;

-- create_catalog_item gains image URL and compare-at price. Adding arguments
-- to an existing function creates a second overload rather than replacing it,
-- and PostgREST cannot resolve an ambiguous call, so drop the old signature
-- first.
drop function if exists public.create_catalog_item(
  text, text, text, text, text, numeric, numeric, text, text, uuid
);

drop function if exists private.create_catalog_item(
  text, text, text, text, text, numeric, numeric, text, text, uuid
);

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
  p_category_id uuid default null,
  p_image_url text default null,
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

  -- product_variants carries check (compare_at_price >= price). Reject it here
  -- so staff see the reason instead of a raw constraint violation.
  if p_compare_at_price is not null and p_compare_at_price < p_price then
    raise exception using
      errcode = '22023',
      message = 'The compare-at price must be at least the selling price';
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
    image_url,
    status,
    created_by
  )
  values (
    p_category_id,
    btrim(p_product_name),
    v_slug,
    nullif(btrim(coalesce(p_brand, '')), ''),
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
  category_id uuid default null,
  image_url text default null,
  compare_at_price numeric default null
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
    category_id,
    image_url,
    compare_at_price
  );
$$;

-- Edit an existing catalog item. SKU stays immutable: carts, reservations and
-- in-flight orders resolve their line items through it.
create or replace function private.update_catalog_item(
  p_variant_id uuid,
  p_product_name text,
  p_variant_name text,
  p_unit_name text,
  p_price numeric,
  p_compare_at_price numeric default null,
  p_brand text default null,
  p_category_id uuid default null,
  p_image_url text default null,
  p_reorder_point numeric default null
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
$$;

create or replace function public.update_catalog_item(
  variant_id uuid,
  product_name text,
  variant_name text,
  unit_name text,
  price numeric,
  compare_at_price numeric default null,
  brand text default null,
  category_id uuid default null,
  image_url text default null,
  reorder_point numeric default null
)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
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
    reorder_point
  );
$$;

-- Publish or hide a product. products_public_read already filters the
-- storefront to status = 'active', so archiving removes it from the site
-- without deleting history.
create or replace function private.set_product_status(
  p_product_id uuid,
  p_status public.product_status
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid := (select auth.uid());
  v_role public.app_role;
begin
  select role
  into v_role
  from public.profiles
  where id = v_actor_id
    and is_active;

  if v_role not in ('admin', 'manager') then
    raise exception using
      errcode = '42501',
      message = 'Only an administrator or manager can publish or hide products';
  end if;

  if not exists (select 1 from public.products where id = p_product_id) then
    raise exception using errcode = '23503', message = 'The product does not exist';
  end if;

  update public.products
  set status = p_status,
    updated_at = now()
  where id = p_product_id;

  return jsonb_build_object(
    'product_id', p_product_id,
    'status', p_status
  );
end;
$$;

create or replace function public.set_product_status(
  product_id uuid,
  status public.product_status
)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select private.set_product_status(product_id, status);
$$;

revoke all on function private.get_storefront_catalog() from public;

-- Unlike the cart and order functions, the catalog is readable before a
-- shopper session exists so the storefront renders on first paint.
revoke all on function public.get_storefront_catalog() from public;
grant execute on function public.get_storefront_catalog() to anon, authenticated;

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
  uuid,
  text,
  numeric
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
  uuid,
  text,
  numeric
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
  uuid,
  text,
  numeric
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
  uuid,
  text,
  numeric
) to authenticated;

revoke all on function private.update_catalog_item(
  uuid,
  text,
  text,
  text,
  numeric,
  numeric,
  text,
  uuid,
  text,
  numeric
) from public, anon;

grant execute on function private.update_catalog_item(
  uuid,
  text,
  text,
  text,
  numeric,
  numeric,
  text,
  uuid,
  text,
  numeric
) to authenticated;

revoke all on function public.update_catalog_item(
  uuid,
  text,
  text,
  text,
  numeric,
  numeric,
  text,
  uuid,
  text,
  numeric
) from public, anon;

grant execute on function public.update_catalog_item(
  uuid,
  text,
  text,
  text,
  numeric,
  numeric,
  text,
  uuid,
  text,
  numeric
) to authenticated;

revoke all on function private.set_product_status(
  uuid,
  public.product_status
) from public, anon;

grant execute on function private.set_product_status(
  uuid,
  public.product_status
) to authenticated;

revoke all on function public.set_product_status(
  uuid,
  public.product_status
) from public, anon;

grant execute on function public.set_product_status(
  uuid,
  public.product_status
) to authenticated;

-- Realtime delivery for catalog edits.
--
-- The publication already carries products and product_variants, but with
-- default (primary-key) replica identity an UPDATE or DELETE arrives without
-- enough of the row for the anon RLS check to run, so the event is dropped.
-- Full identity is what makes "hide a product" reach a shopper.
alter table public.products replica identity full;
alter table public.product_variants replica identity full;
alter table public.categories replica identity full;

do $$
declare
  catalog_table text;
begin
  foreach catalog_table in array array[
    'products',
    'product_variants',
    'categories'
  ]
  loop
    if not exists (
      select 1
      from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = catalog_table
    ) then
      execute format(
        'alter publication supabase_realtime add table public.%I',
        catalog_table
      );
    end if;
  end loop;
end;
$$;

commit;
