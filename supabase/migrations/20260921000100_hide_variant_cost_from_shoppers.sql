-- Hide the buying cost and reorder figures from the storefront key.
--
-- 20260727000400 granted plain SELECT on public.product_variants to anon and
-- authenticated so the storefront could read prices. The table also carries
-- weighted_average_cost, reorder_point and reorder_quantity, and a table-level
-- grant hands those over too: anyone holding the publishable key (it is in
-- every page's source) could list every margin with one REST call, and the
-- realtime change feed sent the same columns with every edit.
--
-- The storefront never read the table directly (private.get_storefront_catalog
-- builds its rows key by key), so the public grant shrinks to the columns a
-- shopper is meant to see. Staff keep the whole row through a role-guarded
-- function; the portal and the MCP connector read from that instead.

create or replace function public.get_staff_variants()
returns setof public.product_variants
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_staff() then
    raise exception using
      errcode = '42501',
      message = 'Only staff can read product costs';
  end if;

  return query
    select *
    from public.product_variants;
end;
$$;

revoke all on function public.get_staff_variants() from public, anon;
grant execute on function public.get_staff_variants() to authenticated;

revoke select on public.product_variants from anon, authenticated;

grant select (
  id,
  product_id,
  name,
  sku,
  unit_name,
  package_quantity,
  price,
  compare_at_price,
  status,
  created_at,
  updated_at
) on public.product_variants to anon, authenticated;
