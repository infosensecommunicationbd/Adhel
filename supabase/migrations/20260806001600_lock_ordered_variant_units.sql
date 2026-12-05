begin;

-- Quantity-bearing tables store numeric values but not a unit snapshot. Once
-- a variant has stock, movement/history, procurement, a cart, or an order,
-- changing kg to g (or ltr to ml) would make those values mean something
-- different. The unit is only editable while the variant is genuinely unused.
create or replace function private.prevent_ordered_variant_unit_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.unit_name is distinct from old.unit_name
    and (
      exists (
        select 1
        from public.inventory_balances ib
        where ib.variant_id = old.id
          and (
            ib.on_hand <> 0
            or ib.reserved <> 0
            or ib.damaged <> 0
            or ib.in_transit <> 0
          )
      )
      or exists (
        select 1 from public.stock_movements sm
        where sm.variant_id = old.id
      )
      or exists (
        select 1 from public.purchase_order_items poi
        where poi.variant_id = old.id
      )
      or exists (
        select 1 from public.shopping_cart_items sci
        where sci.variant_id = old.id
      )
      or exists (
        select 1 from public.order_items oi
        where oi.variant_id = old.id
      )
    )
  then
    raise exception using
      errcode = '55000',
      message = 'The unit cannot change after a product variant has quantity history or stock';
  end if;

  return new;
end;
$$;

drop trigger if exists product_variants_lock_ordered_unit
on public.product_variants;

create trigger product_variants_lock_ordered_unit
before update of unit_name on public.product_variants
for each row
execute function private.prevent_ordered_variant_unit_change();

revoke all on function private.prevent_ordered_variant_unit_change()
from public, anon, authenticated;

commit;
