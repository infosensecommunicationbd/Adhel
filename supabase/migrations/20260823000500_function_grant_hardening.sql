begin;

-- Two gaps in how functions are locked down, both against this repo's own
-- established convention rather than against a hypothetical.
--
-- 1. public.sync_supplier_product is the only security definer function in
--    the schema that does not pin an empty search_path -- 122 others do. It
--    returns trigger, so PostgREST keeps it out of the schema cache and it is
--    not callable as an RPC, and its body already schema-qualifies both
--    tables it touches; this closes the gap rather than fixing a live hole.
--    create or replace keeps the OID, so the trigger on
--    purchase_order_items goes on pointing at it.
--
-- 2. Five staff RPCs revoke EXECUTE from `public` but never from `anon`.
--    Supabase grants EXECUTE on new public-schema functions to anon
--    explicitly, and revoking from PUBLIC does not remove an explicit grant
--    -- so those five stayed anon-executable. Each one gates internally on
--    public.profiles for auth.uid(), so an anonymous caller is refused rather
--    than served, but every sibling in this schema revokes `from public, anon`
--    and these should not be the exceptions.
create or replace function public.sync_supplier_product()
returns trigger
language plpgsql
security definer
set search_path = ''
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

revoke all on function public.sync_supplier_product() from public, anon;

revoke execute on function private.clear_variant_movement_log(uuid) from anon;
revoke execute on function public.clear_variant_movement_log(uuid) from anon;
revoke execute on function private.update_staff_customer(uuid, text, text, text, text, text) from anon;
revoke execute on function public.update_staff_customer(uuid, text, text, text, text, text) from anon;
revoke execute on function private.delete_staff_customer(text) from anon;
revoke execute on function public.delete_staff_customer(text) from anon;
revoke execute on function private.delete_staff_order(uuid) from anon;
revoke execute on function public.delete_staff_order(uuid) from anon;
revoke execute on function private.update_staff_order(uuid, text, text, text, text, text, jsonb, uuid) from anon;
revoke execute on function public.update_staff_order(uuid, text, text, text, text, text, jsonb, uuid) from anon;

commit;
