begin;

-- Product descriptions are authored on products and must travel with the live
-- catalog. Previously the browser filled this field from data/products, which
-- meant seeded SKUs could show copy that was not in the database while newly
-- created products had no copy at all.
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
        'description', entry.description,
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
      v.sku,
      p.name as product_name,
      p.description,
      v.name as variant_name,
      v.unit_name,
      p.brand,
      p.image_url,
      c.name as category_name,
      coalesce(c.sort_order, 2147483647) as category_sort,
      v.price,
      v.compare_at_price,
      p.is_featured,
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

-- The private function remains an implementation detail. The existing public
-- security-definer wrapper is the only anonymous entry point.
revoke all on function private.get_storefront_catalog() from public, anon;

commit;
