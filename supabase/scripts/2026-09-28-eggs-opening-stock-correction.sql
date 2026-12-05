-- Record of a one-off data correction applied to the hosted project
-- (adhel-mart, <your-project-ref>) on 2026-09-28. Not a migration: it has
-- already run, and it targets one SKU by name.
--
-- What was wrong
--   "Eggs - ডিম" (SKU ADM-EGG-DEFA, sold by the piece) carried 20,000,000 on
--   hand. The ledger shows a single adjustment_in of 20,000,000 with the note
--   "Opening stock" on 2026-08-28 07:43 UTC, posted through the portal's
--   add-product path — a typed quantity, not an import or unit-conversion
--   bug. At ৳11.80 buy rate it put ৳236,000,000 into the Overview stock
--   value on its own.
--
-- What was done
--   A physical count was posted through the portal's own RPC, as the shop's
--   admin account, so the correction is an ordinary audited `count` movement
--   (previous 20,000,000 → new 300) rather than a raw UPDATE. 300 pieces (ten
--   trays of 30) is a placeholder for a real shelf count; if the shelf holds
--   something else, post another count from the portal.
--
--   Two trigger bugs blocked the RPC and were fixed first — see
--   supabase/migrations/20260928000200_fix_final_inventory_item_trigger.sql.
--
-- Also noticed, left alone
--   "Kathari Nazir Chal" (SKU ADM-CHA-DEFA) has 50,000 kg from an "Opening
--   stock" entry five minutes later (≈ ৳4,100,000 at buy rate). It looks like
--   the same slip; re-run the block below with that SKU and the real quantity
--   once the owner confirms it.

do $$
declare
  v_variant_id uuid;
  v_location_id uuid;
begin
  -- Act as the admin so post_physical_count attributes the count correctly.
  perform set_config(
    'request.jwt.claims',
    '{"sub":"c000ec4c-5697-4200-a32c-6d27b9b982dd","role":"authenticated"}',
    true
  );

  select v.id, b.location_id
  into v_variant_id, v_location_id
  from public.product_variants v
  join public.inventory_balances b on b.variant_id = v.id
  where v.sku = 'ADM-EGG-DEFA'
    and b.on_hand = 20000000;

  if v_variant_id is null then
    raise notice 'Nothing to correct: ADM-EGG-DEFA is not at 20,000,000.';
    return;
  end if;

  perform public.post_physical_count(
    v_variant_id,
    v_location_id,
    300,
    null,
    'Correction: opening stock was entered as 20,000,000 pieces on 2026-08-28 (typo). Reset to 300 pieces (10 trays) pending a shelf count.',
    'a5e6c0de-2026-0928-8d1e-0000000e6653'
  );
end $$;
