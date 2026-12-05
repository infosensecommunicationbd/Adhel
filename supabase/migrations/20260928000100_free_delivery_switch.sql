begin;

-- Free delivery becomes a switch, and the switch is off.
--
-- The shop no longer waives the delivery charge above a basket size. Rather
-- than delete the threshold, which would make bringing the offer back a
-- deploy, the row gains a flag that says whether the threshold means anything.
-- It defaults to off, so the existing row stops offering free delivery the
-- moment this runs, and every basket with something in it pays the charge.
--
-- lib/commerce-totals.ts (calculateCommerceTotals) mirrors the rule below and
-- the two must agree exactly: that one decides what the shopper is shown, this
-- one decides what place_order bills.
alter table public.delivery_settings
  add column free_delivery_enabled boolean not null default false;

-- The installed body was fetched with pg_get_functiondef before this rewrite
-- and matched 20260812000100 line for line; the only change is the flag test
-- in front of the threshold. An empty basket is still free because there is
-- nothing to deliver, and a missing row still falls back to the seeded
-- figures — with the offer off, so an empty table can never quote free
-- delivery by accident.
create or replace function private.delivery_fee_for(p_subtotal numeric)
returns numeric
language sql
stable
security definer
set search_path to ''
as $function$
  select case
    when coalesce(p_subtotal, 0) <= 0 then 0::numeric
    when coalesce(
      (select s.free_delivery_enabled from public.delivery_settings s limit 1),
      false
    )
    and coalesce(p_subtotal, 0) >= coalesce(
      (select s.free_delivery_threshold from public.delivery_settings s limit 1),
      1000
    ) then 0::numeric
    else coalesce(
      (select s.delivery_fee from public.delivery_settings s limit 1),
      60
    )
  end;
$function$;

-- create or replace keeps the grants from 20260812000100: revoked from public
-- and anon, executable by authenticated. Restated so a fresh database ends up
-- the same way.
revoke execute on function private.delivery_fee_for(numeric) from public;
revoke execute on function private.delivery_fee_for(numeric) from anon;
grant execute on function private.delivery_fee_for(numeric) to authenticated;

commit;
