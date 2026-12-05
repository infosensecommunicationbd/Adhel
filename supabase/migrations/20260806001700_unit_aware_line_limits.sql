begin;

/* Preserve the original safety ceiling of 999 major units while allowing an
   equivalent quantity when the catalog's stored unit is grams or ml. Without
   this, a perfectly ordinary 1 kg entry becomes 1000 g and is rejected before
   stock validation by cart, checkout, POS, and order-edit RPCs. */
create or replace function private.max_stored_sale_quantity(
  p_unit_name text
)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select case
    when lower(btrim(coalesce(p_unit_name, ''))) in (
      'g', 'gm', 'gram', 'grams',
      'ml', 'milliliter', 'milliliters', 'millilitre', 'millilitres'
    ) then 999000::numeric
    else 999::numeric
  end;
$$;

revoke all on function private.max_stored_sale_quantity(text)
from public, anon, authenticated;

/* These four functions predate unit-aware inputs and contain the same literal
   line ceiling inside otherwise substantial, independently hardened bodies.
   Re-create the deployed definitions in place after replacing only that
   predicate. pg_get_functiondef preserves their latest security, locking,
   idempotency, and inventory logic; strict replacement checks make schema
   drift fail the migration instead of silently leaving one path inconsistent. */
do $migration$
declare
  v_signature text;
  v_target regprocedure;
  v_definition text;
  v_rewritten text;
begin
  foreach v_signature in array array[
    'private.set_cart_item(text,numeric)',
    'private.place_order(jsonb,text,text,text,jsonb,text,text,uuid)',
    'private.create_staff_sale(text,text,text,jsonb,text,jsonb,text,uuid)',
    'private.update_staff_order(uuid,text,text,text,text,text,jsonb,uuid)'
  ]
  loop
    v_target := to_regprocedure(v_signature);
    if v_target is null then
      raise exception 'Required quantity function is missing: %', v_signature;
    end if;

    v_definition := pg_get_functiondef(v_target);
    if v_signature = 'private.set_cart_item(text,numeric)' then
      v_rewritten := replace(
        v_definition,
        $needle$p_quantity < 0 or p_quantity > 999$needle$,
        $replacement$p_quantity < 0 or p_quantity > coalesce(
      (
        select private.max_stored_sale_quantity(v.unit_name)
        from public.product_variants v
        where lower(v.sku) = lower(btrim(p_sku))
        limit 1
      ),
      999
    )$replacement$
      );
      v_rewritten := replace(
        v_rewritten,
        'Cart quantity must be between 0 and 999',
        'Cart quantity exceeds the supported limit for this product unit'
      );
    else
      v_rewritten := replace(
        v_definition,
        $needle$or (item ->> 'quantity')::numeric > 999$needle$,
        $replacement$or (item ->> 'quantity')::numeric > coalesce(
        (
          select private.max_stored_sale_quantity(v.unit_name)
          from public.product_variants v
          where lower(v.sku) = lower(btrim(item ->> 'sku'))
          limit 1
        ),
        999
      )$replacement$
      );
    end if;

    if v_rewritten = v_definition then
      raise exception
        'Unit-aware quantity predicate was not installed in %',
        v_signature;
    end if;

    execute v_rewritten;
  end loop;
end;
$migration$;

commit;
