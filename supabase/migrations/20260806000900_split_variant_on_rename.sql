-- Renaming a variant of a multi-variant product used to rename the shared
-- product row, so every sibling variant's name changed with it. Now a rename
-- on a variant that has siblings splits that variant out into its own product
-- carrying the new name (stock, history, and barcodes follow the variant id);
-- the siblings keep the old product untouched. Edits that keep the product
-- name behave exactly as before. Same signature, so the public wrapper and
-- grants from 20260806000100_product_group.sql still apply.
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
  v_current_name text;
  v_status public.products.status%type;
  v_has_siblings boolean;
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

  select name, status
  into v_current_name, v_status
  from public.products
  where id = v_product_id;

  select exists (
    select 1
    from public.product_variants
    where product_id = v_product_id
      and id <> p_variant_id
  )
  into v_has_siblings;

  if v_has_siblings and btrim(p_product_name) <> v_current_name then
    -- The rename applies to this variant only: give it a product of its own.
    -- Hidden products stay hidden after the split.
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
      v_status,
      v_actor_id
    )
    returning id into v_product_id;

    update public.product_variants
    set
      product_id = v_product_id,
      name = btrim(p_variant_name),
      unit_name = coalesce(nullif(btrim(coalesce(p_unit_name, '')), ''), 'piece'),
      price = p_price,
      compare_at_price = p_compare_at_price,
      reorder_point = coalesce(p_reorder_point, reorder_point),
      updated_at = now()
    where id = p_variant_id;

    return jsonb_build_object(
      'product_id', v_product_id,
      'variant_id', p_variant_id,
      'split', true
    );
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
    'variant_id', p_variant_id,
    'split', false
  );
end;
$function$;
