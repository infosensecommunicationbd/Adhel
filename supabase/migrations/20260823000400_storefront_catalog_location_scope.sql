begin;

-- Putting the storefront's stock figure back on the location checkout sells
-- from.
--
-- 20260806001200 scoped availability to private.default_fulfillment_location_id()
-- and said why in its own header: "Storefront availability must describe stock
-- at the exact location checkout reserves from... prevents catalog and cart
-- reads from drifting away from the MAIN-first rule used by place_order and
-- create_staff_sale."
--
-- 20260808000200 rebuilt this function from the pre-1200 body to add ratings.
-- That is the rebuild that dropped 'description' for two weeks; the location
-- scope was its second casualty and 20260823000100 restored only the first.
-- The join came back as a lateral summing every location's inventory_balances
-- row, so the catalog now advertises stock the storefront cannot sell:
-- private.get_my_cart is still scoped (…001200:124) and place_order reserves
-- MAIN-first, so a second stocked location would put a larger number on the
-- product card than the cart line, and the reservation would then fail at a
-- location that never had the goods.
--
-- The helper is created here rather than assumed. The hosted database never
-- received 20260806001200 at all: it has one location (MAIN), nothing is
-- scoped, and private.get_my_cart is not scoped there either -- so this reads
-- identically there today, and without creating the helper the migration
-- would fail outright on `db push` against it.
--
-- Only the availability join changes in the catalog itself. description, the
-- ratings lateral, the key order and the active-status filters are exactly as
-- the installed body has them, diffed against it with pg_get_functiondef
-- rather than rebuilt from an older migration -- which is the mistake this
-- function has now suffered twice.
create or replace function private.default_fulfillment_location_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select l.id
  from public.inventory_locations l
  where l.is_active
  order by case when l.code = 'MAIN' then 0 else 1 end, l.created_at
  limit 1;
$$;

revoke all on function private.default_fulfillment_location_id()
from public, anon, authenticated;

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
      coalesce(ib.available, 0) as available,
      r.rating_average as rating_average,
      coalesce(r.rating_count, 0) as rating_count
    from public.product_variants v
    join public.products p on p.id = v.product_id
    left join public.categories c on c.id = p.category_id
    left join public.inventory_balances ib
      on ib.variant_id = v.id
     and ib.location_id = private.default_fulfillment_location_id()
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
