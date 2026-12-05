-- The supplier_products catalog was writable but nothing maintained it, so
-- the vendor page had no answer to "what does this vendor supply and at what
-- cost". Purchase orders are the system's record of exactly that, so each
-- ordered line now upserts the vendor's catalog row, and existing orders are
-- backfilled once below.
create or replace function public.sync_supplier_product()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_supplier uuid;
begin
  select supplier_id into v_supplier
  from public.purchase_orders
  where id = new.purchase_order_id;

  if v_supplier is null then
    return new;
  end if;

  insert into public.supplier_products (supplier_id, variant_id, last_cost)
  values (v_supplier, new.variant_id, new.unit_cost)
  on conflict (supplier_id, variant_id)
    do update set last_cost = excluded.last_cost, updated_at = now();

  return new;
end;
$$;

create trigger purchase_order_items_sync_supplier_product
  after insert or update of unit_cost on public.purchase_order_items
  for each row execute function public.sync_supplier_product();

-- One-time backfill from order history, newest cost per vendor and variant.
insert into public.supplier_products (supplier_id, variant_id, last_cost)
select distinct on (po.supplier_id, poi.variant_id)
  po.supplier_id, poi.variant_id, poi.unit_cost
from public.purchase_order_items poi
join public.purchase_orders po on po.id = poi.purchase_order_id
order by po.supplier_id, poi.variant_id, poi.created_at desc
on conflict (supplier_id, variant_id) do nothing;
