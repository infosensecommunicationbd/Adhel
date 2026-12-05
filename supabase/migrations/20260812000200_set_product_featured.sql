begin;

-- Curating the Featured badge.
--
-- products.is_featured has existed since the core schema and drives two things
-- a shopper sees: the "Featured" flag on a product card, and the whole Hot
-- products page, which is nothing but the featured list. Until now no function
-- wrote it — the column could only be changed by hand in SQL, so the shop
-- could not curate its own front page.
--
-- Mirrors set_product_status: the same admin-or-manager gate and the same
-- product-grained shape, so both flags on a product are turned the same way.
create function private.set_product_featured(
  p_product_id uuid,
  p_featured boolean
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_actor_id uuid := (select auth.uid());
begin
  if v_actor_id is null
    or not private.has_any_role(
      array['admin'::public.app_role, 'manager'::public.app_role]
    )
  then
    raise exception using
      errcode = '42501',
      message = 'Only an administrator or manager can feature products';
  end if;

  if not exists (select 1 from public.products where id = p_product_id) then
    raise exception using errcode = '23503', message = 'The product does not exist';
  end if;

  update public.products
  set
    is_featured = coalesce(p_featured, false),
    updated_at = now()
  where id = p_product_id;

  return jsonb_build_object(
    'product_id', p_product_id,
    'is_featured', coalesce(p_featured, false)
  );
end;
$function$;

create function public.set_product_featured(
  product_id uuid,
  featured boolean
)
returns jsonb
language sql
security invoker
set search_path to ''
as $function$
  select private.set_product_featured(product_id, featured);
$function$;

revoke execute on function private.set_product_featured(uuid, boolean) from public;
revoke execute on function public.set_product_featured(uuid, boolean) from public;
revoke execute on function private.set_product_featured(uuid, boolean) from anon;
revoke execute on function public.set_product_featured(uuid, boolean) from anon;
grant execute on function private.set_product_featured(uuid, boolean) to authenticated;
grant execute on function public.set_product_featured(uuid, boolean) to authenticated, service_role;

commit;
