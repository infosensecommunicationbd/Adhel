insert into public.inventory_locations (id, code, name, address)
values (
  '10000000-0000-0000-0000-000000000001',
  'MAIN',
  'Main Warehouse',
  '{"city":"Dhaka","country":"Bangladesh"}'::jsonb
)
on conflict (id) do update set
  code = excluded.code,
  name = excluded.name,
  address = excluded.address;

insert into public.categories (id, name, slug, description, sort_order)
values
  ('20000000-0000-0000-0000-000000000001', 'Rice', 'rice', 'Miniket, nazirshail, and everyday rice.', 10),
  ('20000000-0000-0000-0000-000000000002', 'Dal', 'dal', 'Lentils and everyday pulses.', 20),
  ('20000000-0000-0000-0000-000000000003', 'Cooking Oil', 'cooking-oil', 'Soybean and mustard cooking oil.', 30),
  ('20000000-0000-0000-0000-000000000004', 'Grocery', 'grocery', 'Sugar, salt, flour, and pantry staples.', 40),
  ('20000000-0000-0000-0000-000000000005', 'Beverage', 'beverage', 'Tea, coffee, and everyday drinks.', 50),
  ('20000000-0000-0000-0000-000000000006', 'Vegetables', 'vegetables', 'Fresh daily vegetables.', 60),
  ('20000000-0000-0000-0000-000000000007', 'Spices', 'spices', 'Garlic, ginger, and seasoning.', 70)
on conflict (id) do update set
  name = excluded.name,
  slug = excluded.slug,
  description = excluded.description,
  sort_order = excluded.sort_order;

insert into public.products (id, category_id, name, slug, brand, image_url, status, is_featured)
values
  ('30000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'Miniket Rice', 'miniket-rice', 'Fresh', 'https://images.unsplash.com/photo-1586201375761-83865001e31c?w=600&q=80', 'active', true),
  ('30000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000001', 'Premium Nazirshail Rice', 'premium-nazirshail-rice', 'Fresh', 'https://images.unsplash.com/photo-1536304993881-ff6e9e5f5670?w=600&q=80', 'active', true),
  ('30000000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000002', 'Moshur Dal', 'moshur-dal', 'Fresh', 'https://images.unsplash.com/photo-1515543904379-3d757afe72e4?w=600&q=80', 'active', true),
  ('30000000-0000-0000-0000-000000000004', '20000000-0000-0000-0000-000000000003', 'Soybean Oil', 'soybean-oil', 'Fresh', 'https://images.unsplash.com/photo-1474979266404-7eaacbcd87c5?w=600&q=80', 'active', true),
  ('30000000-0000-0000-0000-000000000005', '20000000-0000-0000-0000-000000000003', 'Mustard Oil', 'mustard-oil', 'Fresh', 'https://images.unsplash.com/photo-1474979266404-7eaacbcd87c5?w=600&q=80', 'active', false),
  ('30000000-0000-0000-0000-000000000006', '20000000-0000-0000-0000-000000000004', 'Fresh Sugar', 'fresh-sugar', 'Fresh', 'https://images.unsplash.com/photo-1550583724-b2692b85b150?w=600&q=80', 'active', false),
  ('30000000-0000-0000-0000-000000000007', '20000000-0000-0000-0000-000000000004', 'Salt', 'salt', 'ACI', 'https://images.unsplash.com/photo-1518110925495-5fe2a8f6f7e5?w=600&q=80', 'active', true),
  ('30000000-0000-0000-0000-000000000008', '20000000-0000-0000-0000-000000000005', 'Tea Premium', 'tea-premium', 'Ispahani', 'https://images.unsplash.com/photo-1594631252845-29fc4cc8cde9?w=600&q=80', 'active', true),
  ('30000000-0000-0000-0000-000000000009', '20000000-0000-0000-0000-000000000006', 'Potato', 'potato', 'Fresh', 'https://images.unsplash.com/photo-1518977676601-b53f82aba655?w=600&q=80', 'active', true),
  ('30000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000006', 'Onion', 'onion', 'Fresh', 'https://images.unsplash.com/photo-1618512496248-a07fe83aa8cb?w=600&q=80', 'active', false),
  ('30000000-0000-0000-0000-00000000000b', '20000000-0000-0000-0000-000000000007', 'Garlic', 'garlic', 'Fresh', 'https://images.unsplash.com/photo-1615477550927-6ec6f8b2d1c1?w=600&q=80', 'active', false),
  ('30000000-0000-0000-0000-00000000000c', '20000000-0000-0000-0000-000000000004', 'Wheat Flour (Atta)', 'wheat-flour-atta', 'Fresh', 'https://images.unsplash.com/photo-1509440159596-0249088772ff?w=600&q=80', 'active', true)
on conflict (id) do update set
  category_id = excluded.category_id,
  name = excluded.name,
  slug = excluded.slug,
  brand = excluded.brand,
  image_url = excluded.image_url,
  status = excluded.status,
  is_featured = excluded.is_featured;

insert into public.product_variants (
  id,
  product_id,
  name,
  sku,
  unit_name,
  package_quantity,
  price,
  compare_at_price,
  weighted_average_cost,
  reorder_point,
  reorder_quantity,
  status
)
values
  ('40000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', '25 KG', 'ADM-RIC-M25', 'bag', 25, 1850, 1950, 1620, 12, 24, 'active'),
  ('40000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000002', '25 KG', 'ADM-RIC-N25', 'bag', 25, 2100, null, 1840, 10, 20, 'active'),
  ('40000000-0000-0000-0000-000000000003', '30000000-0000-0000-0000-000000000003', '1 KG', 'ADM-DAL-001', 'pack', 1, 150, null, 122, 25, 50, 'active'),
  ('40000000-0000-0000-0000-000000000004', '30000000-0000-0000-0000-000000000004', '5 Liter', 'ADM-OIL-S05', 'bottle', 5, 850, null, 735, 15, 30, 'active'),
  ('40000000-0000-0000-0000-000000000005', '30000000-0000-0000-0000-000000000005', '1 Liter', 'ADM-OIL-M01', 'bottle', 1, 220, null, 178, 20, 40, 'active'),
  ('40000000-0000-0000-0000-000000000006', '30000000-0000-0000-0000-000000000006', '1 KG', 'ADM-SUG-001', 'pack', 1, 130, 140, 108, 30, 60, 'active'),
  ('40000000-0000-0000-0000-000000000007', '30000000-0000-0000-0000-000000000007', '1 KG', 'ADM-SLT-001', 'pack', 1, 45, null, 34, 40, 80, 'active'),
  ('40000000-0000-0000-0000-000000000008', '30000000-0000-0000-0000-000000000008', '400 GM', 'ADM-TEA-P40', 'pack', 0.4, 240, null, 190, 20, 40, 'active'),
  ('40000000-0000-0000-0000-000000000009', '30000000-0000-0000-0000-000000000009', '1 KG', 'ADM-VEG-POT', 'pack', 1, 50, null, 38, 50, 100, 'active'),
  ('40000000-0000-0000-0000-00000000000a', '30000000-0000-0000-0000-00000000000a', '1 KG', 'ADM-VEG-ONI', 'pack', 1, 80, 90, 62, 40, 80, 'active'),
  ('40000000-0000-0000-0000-00000000000b', '30000000-0000-0000-0000-00000000000b', '250 GM', 'ADM-SPC-GAR', 'pack', 0.25, 90, null, 70, 25, 50, 'active'),
  ('40000000-0000-0000-0000-00000000000c', '30000000-0000-0000-0000-00000000000c', '2 KG', 'ADM-ATA-002', 'pack', 2, 160, null, 128, 25, 50, 'active')
on conflict (id) do update set
  product_id = excluded.product_id,
  name = excluded.name,
  sku = excluded.sku,
  unit_name = excluded.unit_name,
  package_quantity = excluded.package_quantity,
  price = excluded.price,
  compare_at_price = excluded.compare_at_price,
  weighted_average_cost = excluded.weighted_average_cost,
  reorder_point = excluded.reorder_point,
  reorder_quantity = excluded.reorder_quantity,
  status = excluded.status;

insert into public.product_barcodes (
  id,
  variant_id,
  barcode,
  symbology,
  is_primary
)
values
  ('50000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001', '8941100500013', 'EAN_13', true),
  ('50000000-0000-0000-0000-000000000002', '40000000-0000-0000-0000-000000000002', '8941100500020', 'EAN_13', true),
  ('50000000-0000-0000-0000-000000000003', '40000000-0000-0000-0000-000000000003', '8941100500037', 'EAN_13', true),
  ('50000000-0000-0000-0000-000000000004', '40000000-0000-0000-0000-000000000004', '8941100500044', 'EAN_13', true),
  ('50000000-0000-0000-0000-000000000005', '40000000-0000-0000-0000-000000000005', '8941100500051', 'EAN_13', true),
  ('50000000-0000-0000-0000-000000000006', '40000000-0000-0000-0000-000000000006', '8941100500068', 'EAN_13', true),
  ('50000000-0000-0000-0000-000000000007', '40000000-0000-0000-0000-000000000007', '8941100500075', 'EAN_13', true),
  ('50000000-0000-0000-0000-000000000008', '40000000-0000-0000-0000-000000000008', '8941100500082', 'EAN_13', true),
  ('50000000-0000-0000-0000-000000000009', '40000000-0000-0000-0000-000000000009', '8941100500099', 'EAN_13', true),
  ('50000000-0000-0000-0000-00000000000a', '40000000-0000-0000-0000-00000000000a', '8941100500105', 'EAN_13', true),
  ('50000000-0000-0000-0000-00000000000b', '40000000-0000-0000-0000-00000000000b', '8941100500112', 'EAN_13', true),
  ('50000000-0000-0000-0000-00000000000c', '40000000-0000-0000-0000-00000000000c', '8941100500129', 'EAN_13', true)
on conflict (id) do update set
  variant_id = excluded.variant_id,
  barcode = excluded.barcode,
  symbology = excluded.symbology,
  is_primary = excluded.is_primary,
  is_active = true;

insert into public.suppliers (
  id,
  name,
  contact_name,
  email,
  phone,
  payment_terms
)
values (
  '60000000-0000-0000-0000-000000000001',
  'Adhel Wholesale Supply',
  'Supply Desk',
  'supply@example.com',
  '+8801000000000',
  'Net 15'
)
on conflict (id) do update set
  name = excluded.name,
  contact_name = excluded.contact_name,
  email = excluded.email,
  phone = excluded.phone,
  payment_terms = excluded.payment_terms;

insert into public.supplier_products (
  supplier_id,
  variant_id,
  supplier_sku,
  last_cost,
  minimum_order_quantity,
  lead_time_days,
  is_preferred
)
select
  '60000000-0000-0000-0000-000000000001'::uuid,
  v.id,
  'SUP-' || v.sku,
  v.weighted_average_cost,
  greatest(v.reorder_quantity, 1),
  3,
  true
from public.product_variants v
where v.id::text like '40000000-0000-0000-0000-%'
on conflict (supplier_id, variant_id) do update set
  supplier_sku = excluded.supplier_sku,
  last_cost = excluded.last_cost,
  minimum_order_quantity = excluded.minimum_order_quantity,
  lead_time_days = excluded.lead_time_days,
  is_preferred = excluded.is_preferred;

-- Opening stock mirrors data/products/products.js so a seeded database matches
-- the preview catalog. Seeded directly rather than through receive_stock, which
-- needs an actor profile a fresh database does not have; the movement ledger
-- stays empty by design.
insert into public.inventory_balances (variant_id, location_id, on_hand)
values
  ('40000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 35),
  ('40000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', 20),
  ('40000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000001', 80),
  ('40000000-0000-0000-0000-000000000004', '10000000-0000-0000-0000-000000000001', 45),
  ('40000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000001', 60),
  ('40000000-0000-0000-0000-000000000006', '10000000-0000-0000-0000-000000000001', 100),
  ('40000000-0000-0000-0000-000000000007', '10000000-0000-0000-0000-000000000001', 150),
  ('40000000-0000-0000-0000-000000000008', '10000000-0000-0000-0000-000000000001', 55),
  ('40000000-0000-0000-0000-000000000009', '10000000-0000-0000-0000-000000000001', 200),
  ('40000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-000000000001', 120),
  ('40000000-0000-0000-0000-00000000000b', '10000000-0000-0000-0000-000000000001', 70),
  ('40000000-0000-0000-0000-00000000000c', '10000000-0000-0000-0000-000000000001', 90)
on conflict (variant_id, location_id) do update set
  on_hand = excluded.on_hand;

-- Hero banner. The homepage slider reads these rows and the admin panel edits
-- them; a single slide renders as a static banner rather than starting the
-- slider, which is the seeded state.
-- The overlay is off because the seeded artwork is a light product lineup:
-- the dark wash exists to make white copy readable over dark photography and
-- only greys out a banner like this one.
insert into public.hero_banner_settings (
  id,
  button_text,
  button_url,
  overlay_enabled,
  overlay_opacity
)
values (
  '90000000-0000-0000-0000-000000000001',
  'Shop essentials',
  '#shop',
  false,
  0
)
on conflict (id) do update set
  button_text = excluded.button_text,
  button_url = excluded.button_url,
  overlay_enabled = excluded.overlay_enabled,
  overlay_opacity = excluded.overlay_opacity;

-- image_path stays null: this artwork ships in public/ rather than the
-- hero-banners bucket, so there is no storage object to clean up behind it.
insert into public.hero_banner_slides (
  id,
  image_url,
  image_path,
  heading,
  description,
  text_position,
  text_color,
  sort_order,
  is_active
)
values (
  '90000000-0000-0000-0000-000000000002',
  -- Bump the version tag when the artwork is replaced under the same filename.
  '/banners/aci-pure-promo.png?v=20260730',
  null,
  'Good choices for your everyday home',
  'Trusted food, household, and family essentials, carefully stocked and ready when you need them.',
  'left',
  'dark',
  0,
  true
)
on conflict (id) do update set
  image_url = excluded.image_url,
  image_path = excluded.image_path,
  heading = excluded.heading,
  description = excluded.description,
  text_position = excluded.text_position,
  text_color = excluded.text_color,
  sort_order = excluded.sort_order,
  is_active = excluded.is_active;

-- Homepage sections. One seeded row so a fresh database demonstrates the
-- feature rather than leaving the admin module looking broken. The storefront
-- resolves these references against the live catalog, so the section shows
-- whatever these variants currently cost and have in stock.
insert into public.homepage_sections (
  id,
  title,
  title_alignment,
  max_products,
  sort_order,
  is_active
)
values (
  'a0000000-0000-0000-0000-000000000001',
  'Trending this week',
  'center',
  8,
  0,
  true
)
on conflict (id) do update set
  title = excluded.title,
  title_alignment = excluded.title_alignment,
  max_products = excluded.max_products,
  sort_order = excluded.sort_order,
  is_active = excluded.is_active;

-- sort_order is the order the carousel renders in, so these are listed the way
-- a merchandiser would want them read: the discounted lines first.
insert into public.homepage_section_products (
  id,
  section_id,
  variant_id,
  sort_order
)
values
  ('a1000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-00000000000a', 0),
  ('a1000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000006', 1),
  ('a1000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001', 2),
  ('a1000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000004', 3),
  ('a1000000-0000-0000-0000-000000000005', 'a0000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000008', 4),
  ('a1000000-0000-0000-0000-000000000006', 'a0000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-00000000000c', 5)
on conflict (id) do update set
  section_id = excluded.section_id,
  variant_id = excluded.variant_id,
  sort_order = excluded.sort_order;
