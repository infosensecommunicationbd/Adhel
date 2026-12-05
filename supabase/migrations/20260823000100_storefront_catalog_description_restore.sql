begin;

-- 20260806001000 put the product description into the storefront catalog so
-- the product page could show copy that actually came from the database.
-- 20260808000200 then rebuilt this same function to add review ratings and,
-- rebuilding it from the older body, dropped 'description' again. Nothing
-- failed loudly: the key simply stopped arriving, so every product page has
-- rendered an empty Overview since. This restores the field alongside the
-- ratings, which is the only difference from the currently installed body.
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
        'available', entry.available,
        'rating_average', entry.rating_average,
        'rating_count', entry.rating_count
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
      p.description as description,
      v.name as variant_name,
      v.unit_name as unit_name,
      p.brand as brand,
      p.image_url as image_url,
      c.name as category_name,
      coalesce(c.sort_order, 2147483647) as category_sort,
      v.price as price,
      v.compare_at_price as compare_at_price,
      p.is_featured as is_featured,
      coalesce(b.available, 0) as available,
      r.rating_average as rating_average,
      coalesce(r.rating_count, 0) as rating_count
    from public.product_variants v
    join public.products p on p.id = v.product_id
    left join public.categories c on c.id = p.category_id
    left join lateral (
      select sum(ib.available) as available
      from public.inventory_balances ib
      where ib.variant_id = v.id
    ) b on true
    left join lateral (
      select
        round(avg(pr.rating)::numeric, 2) as rating_average,
        count(*)::int as rating_count
      from public.product_reviews pr
      where pr.product_id = p.id
    ) r on true
    where p.status = 'active'
      and v.status = 'active'
  ) entry;
$$;

commit;
