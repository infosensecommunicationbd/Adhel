-- Search-tag restore for the hosted project (adhel-mart, <your-project-ref>).
-- Date: 2026-10-24. NOT a migration.
-- STATUS: APPLIED on 2026-10-24 (15 rows, each UPDATE guarded by id and the
-- exact damaged value; 0 damaged rows remained afterwards).
--
-- Cause: lib/supabase/admin.ts setProductListing normalised tags with
-- tag.replace(/s+/g, " ") - a whitespace regex that had lost its backslash -
-- so every save through the portal's listing editor turned each letter s into
-- a space ("fresh sugar" -> "fre h  ugar", "snack" -> "nack"). Fixed in the
-- same commit as this file.
--
-- Restore method: each damaged tag was rebuilt only from words that already
-- exist in that product's own name, brand, category or description, or in
-- the tags of undamaged products; the two fragments with no unambiguous
-- source ("ra un" on both garlic products) were dropped rather than guessed.
update public.products set tags = array['aci salt', 'aci', 'salt', 'grocery', '1 kg', 'nobon']::text[], updated_at = now() where id = '30000000-0000-0000-0000-000000000007' and tags = array['aci  alt', 'aci', 'alt', 'grocery', '1 kg', 'nobon']::text[];
update public.products set tags = array['bashundhara', 'kitchen tissue', 'tissue paper', 'household', 'cleaning tissue', 'bashundhara tissue']::text[], updated_at = now() where id = '7fe19235-8316-445f-953b-ece328aa265c' and tags = array['ba hundhara', 'kitchen ti ue', 'ti ue paper', 'hou ehold', 'cleaning ti ue', 'ba hundhara ti ue']::text[];
update public.products set tags = array['choco boost', 'chocolate', 'snack', 'confectionery', 'choco', 'sweets']::text[], updated_at = now() where id = 'f403b4f1-e2c9-4f54-ac6c-c2e1b5df9fbd' and tags = array['choco boo t', 'chocolate', 'nack', 'confectionery', 'choco', 'weet']::text[];
update public.products set tags = array['fresh masoor dal', 'fresh', 'dal', 'pulses', 'masur dal', '1 kg', 'grocery', 'musur dal']::text[], updated_at = now() where id = '30000000-0000-0000-0000-000000000003' and tags = array['fre h ma oor dal', 'fre h', 'dal', 'pul e', 'ma ur dal', '1 kg', 'grocery', 'mu ur dal']::text[];
update public.products set tags = array['fresh', 'miniket rice', 'rice', '25 kg', 'chal', 'grocery', 'fresh rice']::text[], updated_at = now() where id = '30000000-0000-0000-0000-000000000001' and tags = array['fre h', 'miniket rice', 'rice', '25 kg', 'chal', 'grocery', 'fre h rice']::text[];
update public.products set tags = array['fresh', 'soybean oil', 'cooking oil', '5 l', 'soyabean tel', 'fresh oil', 'grocery']::text[], updated_at = now() where id = '30000000-0000-0000-0000-000000000004' and tags = array['fre h', 'oybean oil', 'cooking oil', '5 l', 'oyabean tel', 'fre h oil', 'grocery']::text[];
update public.products set tags = array['fresh sugar', 'fresh', 'grocery', 'sugar', 'chini', '1 kg']::text[], updated_at = now() where id = '30000000-0000-0000-0000-000000000006' and tags = array['fre h  ugar', 'fre h', 'grocery', 'ugar', 'chini', '1 kg']::text[];
update public.products set tags = array['chocolate cake', 'kazi farms kitchen', 'cake', 'sliced cake', 'kazi farm', 'sweet treat', 'dessert', '1 pc']::text[], updated_at = now() where id = '9813ad96-2890-4c57-ba85-22473f33c8f0' and tags = array['chocolate cake', 'kazi farm  kitchen', 'cake', 'liced cake', 'kazi farm', 'weet treat', 'de ert', '1 pc']::text[];
update public.products set tags = array['large roshun', 'garlic', 'grocery', '1 kg', 'rosun']::text[], updated_at = now() where id = '1aecb9ba-1f2f-4e1a-9acd-05a6a0107fef' and tags = array['large ro hun', 'garlic', 'grocery', '1 kg', 'ro un', 'ra un']::text[];
update public.products set tags = array['maggi', 'masala noodles', 'noodles', 'pasta', 'maggi noodles', '4 pc', 'instant noodles', 'noodul']::text[], updated_at = now() where id = 'dbfadb5b-4421-46d4-8554-5f2b21fcd61b' and tags = array['maggi', 'ma ala noodle', 'noodle', 'pa ta', 'maggi noodle', '4 pc', 'in tant noodle', 'noodul']::text[];
update public.products set tags = array['piyaj', 'fresh', 'vegetable', 'onion', '1 kg', 'peaj', 'fresh piyaj']::text[], updated_at = now() where id = '30000000-0000-0000-0000-00000000000a' and tags = array['piyaj', 'fre h', 'vegetable', 'onion', '1 kg', 'peaj', 'fre h piyaj']::text[];
update public.products set tags = array['sada alu', 'potato', 'vegetable', '1 kg', 'alu', 'sabji']::text[], updated_at = now() where id = '30000000-0000-0000-0000-000000000009' and tags = array['ada alu', 'potato', 'vegetable', '1 kg', 'alu', 'abji']::text[];
update public.products set tags = array['select plus', 'square toiletries', 'household', '200 ml', '75 ml', 'cleaning', 'square']::text[], updated_at = now() where id = 'a4cfae10-74d1-4789-ada4-d5863a1ce58d' and tags = array['elect plu', 'quare toiletrie', 'hou ehold', '200 ml', '75 ml', 'cleaning', 'quare']::text[];
update public.products set tags = array['small roshun', 'garlic', 'grocery', '1 kg', 'roshun']::text[], updated_at = now() where id = 'd3b2c9f2-7e3a-44d3-8a3f-bb4be467fcb1' and tags = array['mall ro hun', 'garlic', 'grocery', '1 kg', 'ro hun', 'ra un']::text[];
update public.products set tags = array['starship', 'mango juice', 'beverage', '125ml', 'mango drink', 'aam er juice']::text[], updated_at = now() where id = 'cc2824f1-1880-47f7-a4b3-743d31d8080d' and tags = array['tar hip', 'mango juice', 'beverage', '125ml', 'mango drink', 'aam er juice']::text[];
