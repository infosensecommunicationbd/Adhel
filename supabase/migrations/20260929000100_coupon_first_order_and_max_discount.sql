begin;

-- Coupons: "first order only" and a maximum discount.
--
-- first_order_only: the code works only for a shopper with no earlier order
-- that still counts. An order counts unless it is cancelled or a draft, and
-- it belongs to the shopper when it is on the same account (auth user) or
-- carries the same phone number, compared by its last ten digits so
-- +8801712345678, 8801712345678 and 01712345678 are one number. Placeholder
-- phones such as 'walk-in' have no digits and never match anyone.
--
-- max_discount: a ceiling in taka on what a percentage coupon takes off, so
-- "10% off, up to 50" is one coupon. The percentage is worked out and rounded
-- first, then held to the ceiling, then to the basket.
--
-- Both are decided here, not in the browser. public.place_order re-checks
-- them for the order it has just created (excluding that order from the
-- first-order test) inside the same transaction, after taking the coupon's
-- row lock, so two checkouts racing on one first-order code cannot both win.
-- lib/supabase/coupons.ts mirrors the arithmetic for the preview.
alter table public.coupons
  add column if not exists first_order_only boolean not null default false,
  add column if not exists max_discount numeric(14, 2);

alter table public.coupons
  drop constraint if exists coupons_max_discount_valid;
alter table public.coupons
  add constraint coupons_max_discount_valid check (
    max_discount is null or (kind = 'percent' and max_discount > 0)
  );

-- The signatures change (phone, and the order to leave out), so the old
-- ones are dropped rather than left behind as overloads.
drop function if exists public.check_coupon(text, numeric);
drop function if exists private.coupon_check(text, numeric);

-- Whether this phone number or signed-in account has an earlier order that
-- counts. p_exclude_order is the order being placed right now, if any.
create or replace function private.has_prior_order(
  p_phone text,
  p_exclude_order uuid default null
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_customer_id uuid;
  v_digits text := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
  v_tail text;
begin
  if v_user_id is not null then
    select c.id into v_customer_id
    from public.customers c
    where c.user_id = v_user_id;
  end if;

  v_tail := case when length(v_digits) >= 10 then right(v_digits, 10) end;

  if v_customer_id is null and v_tail is null then
    return false;
  end if;

  return exists (
    select 1
    from public.orders o
    left join public.customers oc on oc.id = o.customer_id
    where o.status not in ('cancelled', 'draft')
      and (p_exclude_order is null or o.id <> p_exclude_order)
      and (
        (v_customer_id is not null and o.customer_id = v_customer_id)
        or (
          v_tail is not null
          and (
            (
              length(regexp_replace(coalesce(oc.phone, ''), '[^0-9]', '', 'g')) >= 10
              and right(regexp_replace(coalesce(oc.phone, ''), '[^0-9]', '', 'g'), 10) = v_tail
            )
            or (
              length(regexp_replace(coalesce(o.shipping_address ->> 'phone', ''), '[^0-9]', '', 'g')) >= 10
              and right(regexp_replace(coalesce(o.shipping_address ->> 'phone', ''), '[^0-9]', '', 'g'), 10) = v_tail
            )
          )
        )
      )
  );
end;
$$;

-- One answer for "does this code work for this basket". A null subtotal is
-- the pop-up asking whether a code is worth printing: the window and the use
-- limit are checked, the minimum basket is not. The first-order rule is
-- tested only when there is someone to test: a signed-in account or a phone
-- number. A guest who has not typed a phone yet is passed here and refused at
-- checkout, where place_order supplies the phone.
create or replace function private.coupon_check(
  p_code text,
  p_subtotal numeric,
  p_phone text default null,
  p_exclude_order uuid default null
)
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
  v_raw numeric(14, 2);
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
  elsif v_coupon.first_order_only
    and private.has_prior_order(p_phone, p_exclude_order) then
    v_status := 'not_first_order';
  elsif p_subtotal is not null and p_subtotal < v_coupon.min_subtotal then
    v_status := 'min_subtotal';
  end if;

  if v_status = 'ok' and p_subtotal is not null and p_subtotal > 0 then
    v_raw := round(
      case
        when v_coupon.kind = 'percent'
          then p_subtotal * least(v_coupon.value, 100) / 100
        else v_coupon.value
      end,
      2
    );
    if v_coupon.kind = 'percent' and v_coupon.max_discount is not null then
      v_raw := least(v_raw, v_coupon.max_discount);
    end if;
    v_discount := least(p_subtotal, v_raw);
  end if;

  return jsonb_build_object(
    'status', v_status,
    'code', v_coupon.code,
    'kind', v_coupon.kind,
    'value', v_coupon.value,
    'discount', v_discount,
    'min_subtotal', v_coupon.min_subtotal,
    'ends_at', v_coupon.ends_at,
    'max_discount', v_coupon.max_discount,
    'first_order_only', v_coupon.first_order_only
  );
end;
$$;

-- Definer rather than invoker, for the reason given on the hero banner
-- wrappers. Granted to anon so a guest sees the discount before signing in.
create or replace function public.check_coupon(
  code text,
  subtotal numeric default null,
  phone text default null
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select private.coupon_check(code, subtotal, phone, null);
$$;

revoke all on function private.has_prior_order(text, uuid) from public;
revoke all on function private.coupon_check(text, numeric, text, uuid) from public;
revoke all on function public.check_coupon(text, numeric, text) from public;
grant execute on function public.check_coupon(text, numeric, text) to anon, authenticated;

-- Storefront checkout. The body is the installed one (read back with
-- pg_get_functiondef before this was written, including the coupon row lock
-- and the use-limit guard added by the checkout hardening migration) with
-- three changes: the customer's phone is handed to the coupon check, the
-- order just created is excluded from the first-order test, and the two new
-- refusal sentences.
create or replace function public.place_order(items jsonb, customer_name text, email text, phone text, shipping_address jsonb, payment_method text, notes text, idempotency_key uuid, payment_reference text default null, payment_sender text default null, coupon_code text default null)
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

    if v_reference !~ '^[A-Za-z0-9]{6,20}$' then
      raise exception using
        errcode = '22023',
        message = 'That bKash transaction ID does not look right. Copy it from your bKash payment message.';
    end if;

    if regexp_replace(v_sender, '[^0-9]', '', 'g') !~ '^(880)?01[3-9][0-9]{8}$' then
      raise exception using
        errcode = '22023',
        message = 'Enter the bKash number you paid from, for example 01712345678';
    end if;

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
    v_reference := null;
    v_sender := null;
  end if;

  -- Skipped on an idempotent replay: the shopper's own first order already
  -- exists then, and must not disqualify the retry that returns it.
  if v_coupon <> '' and not exists (
    select 1
    from public.commerce_operations co
    where co.idempotency_key = place_order.idempotency_key
  ) then
    v_check := private.coupon_check(v_coupon, null, phone, null);
    if v_check ->> 'status' <> 'ok' then
      raise exception using
        errcode = '22023',
        message = case v_check ->> 'status'
          when 'not_found' then 'That coupon code was not found'
          when 'expired' then 'That coupon has expired'
          when 'not_started' then 'That coupon is not valid yet'
          when 'exhausted' then 'That coupon has been used up'
          when 'not_first_order' then 'That coupon is for a first order only, and this account or phone number has ordered before'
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

  update public.orders
  set reservation_expires_at = null
  where id = v_order_id;

  update public.inventory_reservations
  set expires_at = null
  where order_id = v_order_id
    and status in ('active', 'partially_fulfilled');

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

  if v_coupon <> '' and not coalesce((v_result ->> 'idempotent')::boolean, false) then
    -- Serialise checkouts racing for the same coupon: the lock is held until
    -- commit, so the check below sees the other transaction's increment.
    perform 1 from public.coupons where code = v_coupon for update;

    -- The order being placed already exists at this point, so it is excluded
    -- from the first-order test; the row lock above makes a second checkout
    -- from the same shopper wait and then see this one.
    v_check := private.coupon_check(
      v_coupon,
      (v_result ->> 'subtotal')::numeric,
      phone,
      v_order_id
    );
    if v_check ->> 'status' <> 'ok' then
      raise exception using
        errcode = '22023',
        message = case v_check ->> 'status'
          when 'min_subtotal' then 'Your basket is below the minimum for that coupon'
          when 'expired' then 'That coupon has expired'
          when 'exhausted' then 'That coupon has been used up'
          when 'not_first_order' then 'That coupon is for a first order only, and this account or phone number has ordered before'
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
    where code = v_coupon
      and (max_uses is null or times_used < max_uses);

    if not found then
      raise exception using
        errcode = '22023',
        message = 'That coupon has been used up';
    end if;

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
