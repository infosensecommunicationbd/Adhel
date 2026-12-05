-- Clears one variant's slice of the stock ledger on staff request (the
-- product-details "Clear log" button). Balances live in inventory_balances
-- and are not touched — stock numbers do not move, only history disappears.
-- Reuses the transaction-local adhel.allow_ledger_purge escape introduced by
-- allow_ledger_purge_on_product_delete; audit_events remain immutable.
create function private.clear_variant_movement_log(p_variant_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_actor_id uuid := (select auth.uid());
  v_role public.app_role;
  v_name text;
  v_cleared integer;
begin
  select role into v_role
  from public.profiles
  where id = v_actor_id
    and is_active;

  if v_role is null or v_role not in ('admin', 'manager') then
    raise exception using
      errcode = '42501',
      message = 'Only an administrator or manager can clear a movement log';
  end if;

  select p.name || ' · ' || v.name into v_name
  from public.product_variants v
  join public.products p on p.id = v.product_id
  where v.id = p_variant_id;

  if v_name is null then
    raise exception using
      errcode = 'P0002',
      message = 'That product no longer exists';
  end if;

  -- Receipt lines must go with their movements (NOT NULL link); adjustment,
  -- count, and return lines merely lose the pointer and keep their records.
  delete from public.purchase_order_receipt_items
  where stock_movement_id in (
    select id from public.stock_movements where variant_id = p_variant_id
  );

  update public.inventory_adjustment_items
  set stock_movement_id = null
  where stock_movement_id in (
    select id from public.stock_movements where variant_id = p_variant_id
  );

  update public.stock_count_items
  set stock_movement_id = null
  where stock_movement_id in (
    select id from public.stock_movements where variant_id = p_variant_id
  );

  update public.return_items
  set stock_movement_id = null
  where stock_movement_id in (
    select id from public.stock_movements where variant_id = p_variant_id
  );

  perform set_config('adhel.allow_ledger_purge', 'on', true);
  delete from public.stock_movements where variant_id = p_variant_id;
  get diagnostics v_cleared = row_count;
  perform set_config('adhel.allow_ledger_purge', '', true);

  return jsonb_build_object('cleared', v_cleared, 'name', v_name);
end;
$function$;

create function public.clear_variant_movement_log(variant_id uuid)
returns jsonb
language sql
set search_path to ''
as $function$
  select private.clear_variant_movement_log(variant_id);
$function$;

revoke execute on function private.clear_variant_movement_log(uuid) from public;
revoke execute on function public.clear_variant_movement_log(uuid) from public;
grant execute on function private.clear_variant_movement_log(uuid) to authenticated;
grant execute on function public.clear_variant_movement_log(uuid) to authenticated, service_role;
