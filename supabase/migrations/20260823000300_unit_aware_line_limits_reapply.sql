begin;

/* Re-applying the unit-aware line ceiling that two later migrations undid.

   20260806001700 replaced the flat `> 999` line cap in four quantity
   functions with private.max_stored_sale_quantity(), so a product stored in
   grams or millilitres can be sold in the amounts it is actually stocked in.
   It rewrote the deployed bodies in place through pg_get_functiondef exactly
   so the surrounding hardening would survive the edit.

   Two later migrations re-created three of those four functions from their
   pre-patch text and carried the flat cap back in with them:

     20260807000200_custom_line_amounts -> private.create_staff_sale
                                           private.update_staff_order
     20260812000100_delivery_settings   -> private.place_order

   Only private.set_cart_item kept the fix, because nothing re-created it —
   and that split is worse than a clean revert. The cart accepts 2000 g of
   loose rice and prints a correct total; checkout, the counter sale and the
   order editor then refuse the same basket with "Every order line needs a
   valid SKU and quantity", a message naming neither the product nor the
   limit. Anything stocked in g or ml is unsellable above 999 of its stored
   unit, which is under one kilogram.

   Same in-place technique as the original, and idempotent: a body already
   carrying the unit-aware predicate is skipped, so this is safe on a database
   that was never reverted. A body matching neither shape is schema drift and
   fails the migration rather than being silently passed over. */
do $migration$
declare
  v_signature text;
  v_target regprocedure;
  v_definition text;
  v_rewritten text;
begin
  if to_regprocedure('private.max_stored_sale_quantity(text)') is null then
    raise exception
      'private.max_stored_sale_quantity(text) is missing; 20260806001700 did not install';
  end if;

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

    /* Still unit-aware, so this one was never reverted. */
    if position('private.max_stored_sale_quantity' in v_definition) > 0 then
      continue;
    end if;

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
        'Unit-aware quantity predicate could not be re-applied to %; the installed body matches neither the flat cap nor the unit-aware one',
        v_signature;
    end if;

    execute v_rewritten;
  end loop;
end;
$migration$;

commit;
