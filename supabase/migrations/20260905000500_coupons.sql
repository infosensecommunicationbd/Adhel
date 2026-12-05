begin;

-- Coupon codes.
--
-- A flat amount or a percentage off the basket, typed by the shopper at
-- checkout. Staff create them from the portal with a value, an optional
-- window, a minimum basket, and an optional use limit. The pop-up offer can
-- print one, and checkout applies it.
--
-- The discount is decided here, not in the browser: public.place_order
-- re-checks the code at the moment of ordering and writes the discount
-- itself, so a code that expires between the preview and the order is
-- refused rather than honoured. lib/supabase/coupons.ts mirrors the
-- arithmetic below for the preview; the two must agree to the taka.
create table public.coupons (
  id uuid primary key default extensions.gen_random_uuid(),
  -- Upper-case, no spaces; compared case-insensitively by normalising the
  -- shopper's input to the same form.
  code text not null check (code ~ '^[A-Z0-9_-]{2,32}$'),
  kind text not null check (kind in ('flat', 'percent')),
  value numeric(14, 2) not null check (value > 0),
  min_subtotal numeric(14, 2) not null default 0 check (min_subtotal >= 0),
  starts_at timestamptz,
  ends_at timestamptz,
  is_active boolean not null default true,
  max_uses integer check (max_uses is null or max_uses >= 1),
  times_used integer not null default 0 check (times_used >= 0),
  note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- The owner's rule: a percentage can never exceed the whole basket.
  constraint coupons_percent_cap check (kind <> 'percent' or value <= 100),
  constraint coupons_window check (
    starts_at is null or ends_at is null or ends_at > starts_at
  )
);

create unique index coupons_code_unique on public.coupons (code);

create trigger coupons_set_updated_at
  before update on public.coupons
  for each row execute function private.set_updated_at();

alter table public.coupons enable row level security;

-- Shoppers never read the table: they ask check_coupon about one code. Staff
-- read the list, and managers and administrators edit it.
grant select, insert, update, delete on public.coupons to authenticated;

create policy coupons_staff_read
on public.coupons for select
to authenticated
using ((select private.is_staff()));

create policy coupons_manager_write
on public.coupons for all
to authenticated
using (
  (select private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ))
)
with check (
  (select private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ))
);

-- Which code an order used, beside the discount it earned. orders.discount
-- already exists; it was written as zero by every storefront order so far.
alter table public.orders add column if not exists coupon_code text;

-- One answer for "does this code work for this basket". A null subtotal is
-- the pop-up asking whether a code is worth printing: the window and the
-- use limit are checked, the minimum basket is not.
create or replace function private.coupon_check(p_code text, p_subtotal numeric)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_code text := upper(btrim(coalesce(p_code, '')));
  v_coupon public.coupons%rowtype;
  v_status text := 'ok';
  v_discount numeric(14, 2) := 0;
begin
  if v_code = '' then
    return jsonb_build_object('status', 'not_found', 'code', v_code);
  end if;

  select * into v_coupon from public.coupons where code = v_code;
  if not found then
    return jsonb_build_object('status', 'not_found', 'code', v_code);
  end if;

  if not v_coupon.is_active then
    v_status := 'inactive';
  elsif v_coupon.starts_at is not null and v_coupon.starts_at > now() then
    v_status := 'not_started';
  elsif v_coupon.ends_at is not null and v_coupon.ends_at <= now() then
    v_status := 'expired';
  elsif v_coupon.max_uses is not null and v_coupon.times_used >= v_coupon.max_uses then
    v_status := 'exhausted';
  elsif p_subtotal is not null and p_subtotal < v_coupon.min_subtotal then
    v_status := 'min_subtotal';
  end if;

  if v_status = 'ok' and p_subtotal is not null and p_subtotal > 0 then
    v_discount := least(
      p_subtotal,
      round(
        case
          when v_coupon.kind = 'percent'
            then p_subtotal * least(v_coupon.value, 100) / 100
          else v_coupon.value
        end,
        2
      )
    );
  end if;

  return jsonb_build_object(
    'status', v_status,
    'code', v_coupon.code,
    'kind', v_coupon.kind,
    'value', v_coupon.value,
    'discount', v_discount,
    'min_subtotal', v_coupon.min_subtotal,
    'ends_at', v_coupon.ends_at
  );
end;
$$;

-- Definer rather than invoker, for the reason given on the hero banner
-- wrappers. Granted to anon so a guest sees the discount before signing in.
create or replace function public.check_coupon(code text, subtotal numeric default null)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select private.coupon_check(code, subtotal);
$$;

revoke all on function private.coupon_check(text, numeric) from public;
revoke all on function public.check_coupon(text, numeric) from public;
grant execute on function public.check_coupon(text, numeric) to anon, authenticated;

-- Storefront checkout, now with a coupon.
--
-- The body below is the installed one (diffed against
-- pg_get_functiondef before this was written) with one addition after
-- private.place_order returns: the coupon is checked against the order's
-- subtotal, the discount is written to the order and its payment intent,
-- and the coupon's use is counted. Everything happens in the one
-- transaction, so a refused coupon rolls the order back with it.
--
-- A new parameter changes the signature, and create or replace on a
-- different signature would leave the old overload behind — so the old one
-- is dropped first and the grants are restated.
drop function if exists public.place_order(
  jsonb, text, text, text, jsonb, text, text, uuid, text, text
);

create or replace function public.place_order(
  items jsonb,
  customer_name text,
  email text,
  phone text,
  shipping_address jsonb,
  payment_method text,
  notes text,
  idempotency_key uuid,
  payment_reference text default null,
  payment_sender text default null,
  coupon_code text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
  v_order_id uuid;
  v_reference text := nullif(btrim(coalesce(payment_reference, '')), '');
  v_sender text := nullif(btrim(coalesce(payment_sender, '')), '');
  v_coupon text := upper(btrim(coalesce(coupon_code, '')));
  v_check jsonb;
  v_discount numeric(14, 2);
  v_total numeric(14, 2);
begin
  if payment_method not in ('cash_on_delivery', 'bkash') then
    raise exception using
      errcode = '22023',
      message = 'Storefront checkout supports cash on delivery and bKash only';
  end if;

  if lower(btrim(coalesce(shipping_address ->> 'city', ''))) <> 'dhaka' then
    raise exception using
      errcode = '22023',
      message = 'Storefront delivery is currently available in Dhaka only';
  end if;

  if payment_method = 'bkash' then
    if v_reference is null or v_sender is null then
      raise exception using
        errcode = '22023',
        message = 'A bKash transaction ID and the sending number are required';
    end if;

    -- bKash transaction IDs are ten alphanumeric characters. Checked here as
    -- well as in the browser because the browser is not a place to enforce
    -- anything, and a malformed ID is unmatchable against the statement.
    if v_reference !~ '^[A-Za-z0-9]{6,20}$' then
      raise exception using
        errcode = '22023',
        message = 'That bKash transaction ID does not look right. Copy it from your bKash payment message.';
    end if;

    -- Bangladeshi mobile numbers, with or without the country code.
    if regexp_replace(v_sender, '[^0-9]', '', 'g') !~ '^(880)?01[3-9][0-9]{8}$' then
      raise exception using
        errcode = '22023',
        message = 'Enter the bKash number you paid from, for example 01712345678';
    end if;

    -- Checked before placing the order so the shopper gets this sentence
    -- rather than a unique-violation from the index, which is the real guard.
    if exists (
      select 1
      from public.payment_intents pi
      where pi.provider = 'bkash'
        and lower(pi.provider_reference) = lower(v_reference)
    ) then
      raise exception using
        errcode = '23505',
        message = 'That bKash transaction ID is already recorded against an order.';
    end if;
  else
    -- Cash on delivery carries no reference, whatever the client sent.
    v_reference := null;
    v_sender := null;
  end if;

  -- A code that cannot work is refused before any stock is held, with the
  -- sentence the shopper needs; the minimum basket is checked again below
  -- against the subtotal the order actually came to.
  if v_coupon <> '' then
    v_check := private.coupon_check(v_coupon, null);
    if v_check ->> 'status' <> 'ok' then
      raise exception using
        errcode = '22023',
        message = case v_check ->> 'status'
          when 'not_found' then 'That coupon code was not found'
          when 'expired' then 'That coupon has expired'
          when 'not_started' then 'That coupon is not valid yet'
          when 'exhausted' then 'That coupon has been used up'
          else 'That coupon is not available right now'
        end;
    end if;
  end if;

  v_result := private.place_order(
    items,
    customer_name,
    email,
    phone,
    shipping_address,
    payment_method,
    notes,
    idempotency_key
  );

  v_order_id := (v_result ->> 'order_id')::uuid;
  if v_order_id is null then
    raise exception using
      errcode = 'P0002',
      message = 'Checkout did not return an order';
  end if;

  -- Stock is held without a deadline for both methods. A cash order is held
  -- because the shopper has promised to pay; a bKash order is held because they
  -- say they already have. Either way an order the shop will not honour is
  -- cancelled by staff, not by a timer.
  update public.orders
  set reservation_expires_at = null
  where id = v_order_id;

  update public.inventory_reservations
  set expires_at = null
  where order_id = v_order_id
    and status in ('active', 'partially_fulfilled');

  -- Written after the intent exists rather than passed through
  -- private.place_order, which is shared with the staff POS and is left alone.
  --
  -- On an idempotent replay private.place_order returns the stored result
  -- without creating a second intent, and this rewrites the same two values it
  -- wrote the first time. A replay carrying a *different* transaction ID cannot
  -- reach here: the reference is part of the checkout fingerprint the browser
  -- keys on, so changing it starts a new attempt.
  if v_reference is not null then
    update public.payment_intents pi
    set
      provider_reference = v_reference,
      metadata = pi.metadata || jsonb_build_object(
        'sender_msisdn', regexp_replace(v_sender, '[^0-9]', '', 'g'),
        'entered_by_customer', true
      )
    where pi.order_id = v_order_id
      and pi.provider = 'bkash';
  end if;

  -- The coupon, applied once. A replay returns the stored result, which
  -- already carries the discount, so it is skipped rather than counted twice.
  -- Delivery is decided on the basket before the discount, so a coupon can
  -- never cost a shopper the free delivery their basket earned.
  if v_coupon <> '' and not coalesce((v_result ->> 'idempotent')::boolean, false) then
    v_check := private.coupon_check(v_coupon, (v_result ->> 'subtotal')::numeric);
    if v_check ->> 'status' <> 'ok' then
      raise exception using
        errcode = '22023',
        message = case v_check ->> 'status'
          when 'min_subtotal' then 'Your basket is below the minimum for that coupon'
          when 'expired' then 'That coupon has expired'
          when 'exhausted' then 'That coupon has been used up'
          else 'That coupon is not available right now'
        end;
    end if;

    v_discount := (v_check ->> 'discount')::numeric;
    v_total := (v_result ->> 'subtotal')::numeric
      - v_discount
      + (v_result ->> 'delivery_fee')::numeric;

    update public.orders
    set discount = v_discount, total = v_total, coupon_code = v_coupon
    where id = v_order_id;

    update public.payment_intents
    set amount = v_total
    where order_id = v_order_id;

    update public.coupons
    set times_used = times_used + 1
    where code = v_coupon;

    v_result := v_result || jsonb_build_object(
      'discount', v_discount,
      'total', v_total,
      'coupon_code', v_coupon
    );
  end if;

  v_result := jsonb_set(
    v_result,
    '{reservation_expires_at}',
    'null'::jsonb,
    true
  );

  if v_reference is not null then
    v_result := v_result || jsonb_build_object('payment_reference', v_reference);
  end if;

  update public.commerce_operations
  set result = v_result
  where id = (v_result ->> 'operation_id')::uuid
    and operation_type = 'place_order'
    and status = 'completed';

  return v_result;
end;
$$;

revoke all on function public.place_order(
  jsonb, text, text, text, jsonb, text, text, uuid, text, text, text
) from public, anon;

grant execute on function public.place_order(
  jsonb, text, text, text, jsonb, text, text, uuid, text, text, text
) to authenticated, service_role;

commit;
