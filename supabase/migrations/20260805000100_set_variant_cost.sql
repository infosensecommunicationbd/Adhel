begin;

-- Buy-rate correction.
--
-- weighted_average_cost is normally derived, not entered: receiving stock
-- blends the purchase price into it, and that is the right behaviour for a
-- rate that feeds stock valuation and every profit figure in Reports.
--
-- What it left no room for is the case where the stored rate is simply wrong —
-- a product opened with a placeholder cost, a receipt entered at the carton
-- price instead of the unit price, a range whose supplier price changed and
-- whose next delivery is weeks away. Until now the only way to move the rate
-- was to receive stock the shop had not received.
--
-- So this is a correction, deliberately narrow: it sets the rate and nothing
-- else. It moves no stock, writes no movement, and touches no order, which is
-- why it can be safe on a product with a full audit trail behind it where
-- delete_catalog_item is not. Past orders keep the unit_cost snapshot they
-- were written with, so already-booked profit does not move retroactively;
-- only the valuation of stock still on hand and profit booked from here on
-- follow the new rate.
create or replace function private.set_variant_cost(
  p_variant_id uuid,
  p_unit_cost numeric
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid := (select auth.uid());
  v_role public.app_role;
  v_previous numeric;
  v_label text;
begin
  select role into v_role
  from public.profiles
  where id = v_actor_id
    and is_active;

  -- The same role gate every other catalog mutation uses.
  if v_role is null or v_role not in ('admin', 'manager') then
    raise exception using
      errcode = '42501',
      message = 'Only an administrator or manager can change a buy rate';
  end if;

  if p_unit_cost is null or p_unit_cost < 0 then
    raise exception using
      errcode = '22023',
      message = 'The buy rate cannot be negative';
  end if;

  select v.weighted_average_cost, p.name || ' · ' || v.name
  into v_previous, v_label
  from public.product_variants v
  join public.products p on p.id = v.product_id
  where v.id = p_variant_id;

  if v_label is null then
    raise exception using
      errcode = 'P0002',
      message = 'That product variant no longer exists';
  end if;

  update public.product_variants
  set weighted_average_cost = round(p_unit_cost, 4)
  where id = p_variant_id;

  return jsonb_build_object(
    'variant_id', p_variant_id,
    'label', v_label,
    'previous_unit_cost', v_previous,
    'unit_cost', round(p_unit_cost, 4)
  );
end;
$$;

create or replace function public.set_variant_cost(
  variant_id uuid,
  unit_cost numeric
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select private.set_variant_cost(variant_id, unit_cost);
$$;

revoke all on function private.set_variant_cost(uuid, numeric) from public, anon;
grant execute on function private.set_variant_cost(uuid, numeric) to authenticated;

revoke all on function public.set_variant_cost(uuid, numeric) from public, anon;
grant execute on function public.set_variant_cost(uuid, numeric) to authenticated;

commit;
