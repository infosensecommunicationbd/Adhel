-- Variants that never got a real pack barcode take their SKU as a MANUAL
-- barcode, the pattern manual entries already follow — so every product
-- has one scannable number. Variants with any active barcode (the real
-- EAN-13 pack codes) are left untouched, and the NOT EXISTS guard makes
-- the backfill safe to re-run.
insert into product_barcodes (variant_id, barcode, symbology, is_primary)
select v.id, v.sku, 'MANUAL', true
from product_variants v
where not exists (
  select 1 from product_barcodes b
  where b.variant_id = v.id and b.is_active
);
