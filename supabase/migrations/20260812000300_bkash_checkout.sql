begin;

-- bKash at storefront checkout, alongside cash on delivery.
--
-- private.place_order has always accepted 'bkash' as a provider; it was the
-- public wrapper that refused everything except cash, because there was no way
-- for a shopper to tell the shop that they had paid. There still is no bKash
-- API here: the shopper scans the shop's merchant QR in their own bKash app,
-- then types back the transaction ID and the number they sent from. Staff match
-- those two against the merchant statement before dispatch.
--
-- That makes the reference the only evidence an order was paid, so it is
-- required, it is stored on the payment intent rather than buried in the order
-- note, and no two orders may claim the same transaction.

-- One bKash transaction pays for one order. Without this, a shopper could paste
-- a neighbour's transaction ID — or their own, twice — and both orders would
-- look settled. Case-insensitive because bKash prints IDs in upper case but
-- people retype them in any case at all. Rows with no reference (cash on
-- delivery, and every staff POS sale) are not constrained.
create unique index payment_intents_bkash_reference_unique
  on public.payment_intents (lower(provider_reference))
  where provider = 'bkash' and provider_reference is not null;

-- The eight-argument wrapper is dropped rather than left beside this one.
-- PostgREST picks an overload from the argument names in the request body, and
-- two candidates differing only by optional trailing arguments is exactly the
-- shape that resolves ambiguously.
drop function if exists public.place_order(
  jsonb, text, text, text, jsonb, text, text, uuid
);

create function public.place_order(
  items jsonb,
  customer_name text,
  email text,
  phone text,
  shipping_address jsonb,
  payment_method text,
  notes text,
  idempotency_key uuid,
  payment_reference text default null,
  payment_sender text default null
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
  jsonb, text, text, text, jsonb, text, text, uuid, text, text
) from public, anon;
grant execute on function public.place_order(
  jsonb, text, text, text, jsonb, text, text, uuid, text, text
) to authenticated;

commit;
