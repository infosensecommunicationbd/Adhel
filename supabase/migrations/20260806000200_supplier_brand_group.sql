begin;

-- Vendors gain the same two organising fields products already have: the
-- brand/product line they carry, and the staff-side group (A–E). Both flow
-- into the purchase-order form, where the vendor picker shows them so staff
-- order from the right vendor for a brand at a glance.
alter table public.suppliers
  add column if not exists brand text;

alter table public.suppliers
  add column if not exists vendor_group text;

comment on column public.suppliers.brand is
  'Main brand/product line this vendor carries, e.g. ACI, Fresh, Pran.';

comment on column public.suppliers.vendor_group is
  'Staff-side vendor group (A–E), the same scheme as product stock groups.';

commit;
