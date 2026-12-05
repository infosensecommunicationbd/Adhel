-- The owner wants one number per product: every variant's primary barcode
-- becomes its SKU, including the ones that carried a manufacturer EAN-13.
-- The old pack codes are deactivated, not deleted, so re-entering them
-- later through Edit product loses nothing. Idempotent: a second run finds
-- every active barcode already equal to the SKU and does nothing.
update product_barcodes b
set is_active = false, is_primary = false
from product_variants v
where v.id = b.variant_id
  and b.is_active
  and b.barcode <> v.sku;

insert into product_barcodes (variant_id, barcode, symbology, is_primary)
select v.id, v.sku, 'MANUAL', true
from product_variants v
where not exists (
  select 1 from product_barcodes b
  where b.variant_id = v.id and b.is_active
);
