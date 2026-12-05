begin;

-- Let a shopper without a session actually read the catalog.
--
-- 20260727000900 grants public.get_storefront_catalog to anon precisely so the
-- storefront renders before a shopper session exists, and app/commerce-context
-- loads the catalog before it calls ensureShopperSession. The wrapper is
-- security invoker, though, so its body runs as the caller, and anon has no
-- usage on schema private: 20260727000100 revokes it from public, anon and
-- authenticated, and only 20260727000300 grants it back, to authenticated
-- alone. The delegation to private.get_storefront_catalog therefore fails on
-- schema permission for a logged-out visitor, the error is swallowed, and the
-- shopper silently keeps the authored fallback catalog instead of live stock.
--
-- Running the wrapper as its owner is what makes the delegation legal. Nothing
-- widens: the private function is untouched, still filters to active products
-- and variants, and still exposes the aggregate sellable figure only, never
-- on_hand, reserved, damaged, in_transit or cost.
--
-- Every other public wrapper in this schema is reachable only by authenticated
-- callers, which do hold usage on private, so this is the one that needs it.
create or replace function public.get_storefront_catalog()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select private.get_storefront_catalog();
$$;

revoke all on function public.get_storefront_catalog() from public;

grant execute on function public.get_storefront_catalog() to anon, authenticated;

commit;
