-- Every storefront order must carry a Bangladeshi mobile number the shop can
-- ring to confirm the delivery, stored as 01XXXXXXXXX whatever the shopper
-- typed ("+880 1712-345678" and "01712345678" are the same customer).
--
-- public.place_order is edited in place: the installed body is read with
-- pg_get_functiondef and only the four spots below change, each anchored on
-- text that must occur exactly once, so no older copy of the function is
-- ever reinstalled by accident (see CLAUDE.md, "Rewriting an installed
-- function"). The edits:
--   1. declare v_phone (digits only, 880 prefix folded into the leading 0)
--      and refuse anything that is not an 01x mobile number;
--   2. the first-order coupon check uses v_phone;
--   3. private.place_order receives v_phone;
--   4. the post-placement coupon check uses v_phone.

do $migration$
declare
  v_def text;
  v_new text;
  v_old text;
  v_rep text;
  v_count integer;
begin
  v_def := pg_get_functiondef(
    'public.place_order(jsonb,text,text,text,jsonb,text,text,uuid,text,text,text)'::regprocedure
  );
  v_new := v_def;

  -- 1. declare + validate
  v_old := $old$  v_total numeric(14, 2);
begin
$old$;
  v_rep := $new$  v_total numeric(14, 2);
  v_phone text := regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g');
begin
  -- A real Bangladeshi mobile number, stored as 01XXXXXXXXX whatever was
  -- typed: the shop rings it to confirm every delivery and the customer
  -- record is matched by it. The checkout applies the same rule first; this
  -- is the one that decides.
  if length(v_phone) = 13 and left(v_phone, 3) = '880' then
    v_phone := '0' || substr(v_phone, 4);
  end if;
  if v_phone !~ '^01[3-9][0-9]{8}$' then
    raise exception using
      errcode = '22023',
      message = 'Enter a Bangladeshi mobile number, for example 01712345678';
  end if;
$new$;
  v_count := (length(v_new) - length(replace(v_new, v_old, ''))) / length(v_old);
  if v_count <> 1 then
    raise exception 'place_order migration: declare anchor found % times, expected 1', v_count;
  end if;
  v_new := replace(v_new, v_old, v_rep);

  -- 2. first-order coupon check
  v_old := 'private.coupon_check(v_coupon, null, phone, null)';
  v_rep := 'private.coupon_check(v_coupon, null, v_phone, null)';
  v_count := (length(v_new) - length(replace(v_new, v_old, ''))) / length(v_old);
  if v_count <> 1 then
    raise exception 'place_order migration: coupon anchor found % times, expected 1', v_count;
  end if;
  v_new := replace(v_new, v_old, v_rep);

  -- 3. the call into private.place_order
  v_old := $old$    email,
    phone,
    shipping_address,
$old$;
  v_rep := $new$    email,
    v_phone,
    shipping_address,
$new$;
  v_count := (length(v_new) - length(replace(v_new, v_old, ''))) / length(v_old);
  if v_count <> 1 then
    raise exception 'place_order migration: call anchor found % times, expected 1', v_count;
  end if;
  v_new := replace(v_new, v_old, v_rep);

  -- 4. the post-placement coupon check
  v_old := $old$      (v_result ->> 'subtotal')::numeric,
      phone,
      v_order_id
$old$;
  v_rep := $new$      (v_result ->> 'subtotal')::numeric,
      v_phone,
      v_order_id
$new$;
  v_count := (length(v_new) - length(replace(v_new, v_old, ''))) / length(v_old);
  if v_count <> 1 then
    raise exception 'place_order migration: second coupon anchor found % times, expected 1', v_count;
  end if;
  v_new := replace(v_new, v_old, v_rep);

  execute v_new;
end
$migration$;
