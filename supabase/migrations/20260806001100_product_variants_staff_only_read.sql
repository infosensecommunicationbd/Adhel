begin;

-- product_variants contains weighted_average_cost and replenishment settings.
-- Row-level filtering of active rows did not hide those columns: anon users
-- and anonymous-auth shoppers could select the base table directly. Public
-- product data is already exposed through get_storefront_catalog, whose
-- deliberately narrow payload omits internal cost and reorder information.
drop policy if exists variants_public_read on public.product_variants;

create policy variants_staff_read
on public.product_variants for select
to authenticated
using ((select private.is_staff()));

-- Staff keep their existing authenticated table grant for the administration
-- workspace. Anon loses the base-table grant and continues through the public
-- security-definer catalog RPC instead.
revoke select on public.product_variants from anon;
grant select on public.product_variants to authenticated;

commit;
