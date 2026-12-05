begin;

-- Listing copy for search engines, written by the staff portal's listing
-- assistant and the MCP's product tools.
--
-- seo_title        what the product page is called in a search result; the
--                  page falls back to "<name> — <unit>" when it is empty.
-- seo_description  the meta description under that title; falls back to the
--                  sentence the product page already assembles from the row.
-- tags             search terms and synonyms ("miniket", "premium rice") shown
--                  on the product page as links into the shop's own search,
--                  and matched by the storefront search box.
--
-- The lengths are what a search result actually prints; anything longer is
-- cut by Google anyway, so the constraint keeps the portal honest rather than
-- letting a 400-character draft look saved.
alter table public.products
  add column if not exists seo_title text,
  add column if not exists seo_description text,
  add column if not exists tags text[] not null default '{}';

alter table public.products
  drop constraint if exists products_seo_title_length,
  add constraint products_seo_title_length
    check (seo_title is null or char_length(seo_title) <= 120),
  drop constraint if exists products_seo_description_length,
  add constraint products_seo_description_length
    check (seo_description is null or char_length(seo_description) <= 320),
  drop constraint if exists products_tags_count,
  add constraint products_tags_count check (cardinality(tags) <= 20);

-- The storefront reads the catalog through one function that names every
-- column it returns, so the three fields reach no shopper until they are
-- listed here. This body is the installed one (20260823000400, verified with
-- pg_get_functiondef before this migration was written) plus the three new
-- keys and their three select lines; nothing else moves.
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
        'seo_title', entry.seo_title,
        'seo_description', entry.seo_description,
        'tags', entry.tags,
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
      p.seo_title as seo_title,
      p.seo_description as seo_description,
      to_jsonb(coalesce(p.tags, '{}'::text[])) as tags,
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
