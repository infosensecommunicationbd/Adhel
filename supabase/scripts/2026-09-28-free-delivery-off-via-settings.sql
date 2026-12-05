-- Live staff Delivery settings (public.delivery_settings) — applied 2026-09-28.
-- Prefer this path over hardcoding: Settings → Delivery in the staff portal
-- writes the same row; storefront, cart, checkout, and private.delivery_fee_for
-- all read it.
--
-- Goal: free delivery OFF, flat ৳60, no free-from threshold on display.
-- free_delivery_enabled stays false (migration 20260928000100 default).
-- free_delivery_threshold cleared to 0 so the staff UI does not show
-- "free from 1500" while the offer is off.

update public.delivery_settings
set
  delivery_fee = 60,
  free_delivery_enabled = false,
  free_delivery_threshold = 0,
  updated_at = now()
where true;

-- Category rename (display + slug). Storefront derives slugs from names;
-- middleware keeps /category/house-hold → /category/household.
update public.categories
set name = 'Household', slug = 'household', updated_at = now()
where name = 'House Hold' or slug = 'house-hold';

-- Strip shop suffix from SEO titles so the page template does not double it.
update public.products
set seo_title = trim(both from regexp_replace(seo_title, '\s*[|–—-]\s*Adhel Mart\s*$', '', 'i'))
where seo_title ~* 'Adhel Mart\s*$';
