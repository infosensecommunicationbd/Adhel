begin;

-- 20260806001300 (get_staff_orders_page) was committed but never applied to
-- the hosted project: the portal polled it every minute, got PGRST202 (404),
-- and fell back to reading the order tables. Installing it as written then
-- failed at runtime, because it selects `o.order_source` and the column that
-- 20260806001200 adds is not on the hosted orders table either. A runtime
-- error is worse than the 404 — the client only falls back on "function
-- missing", so the Orders page would have stopped loading altogether.
--
-- This is the installed body with one line changed: order_source is read
-- through to_jsonb, so the function compiles and runs whether or not the
-- column exists, and starts returning the real value the day it does.
-- set_staff_order_notes from the same migration installed unchanged.
create or replace function private.get_staff_orders_page(
  p_page integer default 1,
  p_page_size integer default 50,
  p_search text default null,
  p_status public.order_status default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_page integer := coalesce(p_page, 1);
  v_page_size integer := coalesce(p_page_size, 50);
  v_search text := nullif(btrim(coalesce(p_search, '')), '');
  v_total bigint;
  v_total_pages integer;
  v_data jsonb;
begin
  if not private.is_staff() then
    raise exception using errcode = '42501', message = 'A staff role is required';
  end if;

  if v_page < 1 then
    raise exception using errcode = '22023', message = 'Page must be at least 1';
  end if;

  if v_page_size < 1 or v_page_size > 100 then
    raise exception using
      errcode = '22023',
      message = 'Page size must be between 1 and 100';
  end if;

  select count(*)
  into v_total
  from public.orders o
  join public.customers c on c.id = o.customer_id
  where (p_status is null or o.status = p_status)
    and (
      v_search is null
      or o.order_number ilike '%' || v_search || '%'
      or coalesce(c.full_name, '') ilike '%' || v_search || '%'
      or coalesce(c.phone, '') ilike '%' || v_search || '%'
      or coalesce(c.email, '') ilike '%' || v_search || '%'
      or o.shipping_address::text ilike '%' || v_search || '%'
    );

  v_total_pages := case
    when v_total = 0 then 0
    else ceil(v_total::numeric / v_page_size)::integer
  end;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', page_row.id,
        'order_number', page_row.order_number,
        'customer_id', page_row.customer_id,
        'customer', page_row.customer_name,
        'customer_name', page_row.customer_name,
        'phone', page_row.phone,
        'email', page_row.email,
        'status', page_row.status,
        'order_source', page_row.order_source,
        'currency', page_row.currency,
        'subtotal', page_row.subtotal,
        'discount', page_row.discount,
        'delivery_fee', page_row.delivery_fee,
        'tax', page_row.tax,
        'total', page_row.total,
        'shipping_address', page_row.shipping_address,
        'notes', page_row.notes,
        'fulfillment_location_id', page_row.fulfillment_location_id,
        'reservation_expires_at', page_row.reservation_expires_at,
        'item_line_count', page_row.item_line_count,
        'item_quantity', page_row.item_quantity,
        'items', page_row.item_line_count,
        'payment_intent_id', page_row.payment_intent_id,
        'payment_method', page_row.payment_method,
        'payment_status', page_row.payment_status,
        'payment_amount', page_row.payment_amount,
        'payment_currency', page_row.payment_currency,
        'payment_reference', page_row.payment_reference,
        'payment_metadata', page_row.payment_metadata,
        'payment_created_at', page_row.payment_created_at,
        'payment', case
          when page_row.payment_intent_id is null then null
          else jsonb_build_object(
            'id', page_row.payment_intent_id,
            'provider', page_row.payment_method,
            'status', page_row.payment_status,
            'amount', page_row.payment_amount,
            'currency', page_row.payment_currency,
            'provider_reference', page_row.payment_reference,
            'metadata', page_row.payment_metadata,
            'created_at', page_row.payment_created_at
          )
        end,
        'placed_at', page_row.created_at,
        'created_at', page_row.created_at,
        'updated_at', page_row.updated_at
      )
      order by page_row.created_at desc, page_row.id desc
    ),
    '[]'::jsonb
  )
  into v_data
  from (
    select
      o.id,
      o.order_number,
      o.customer_id,
      coalesce(c.full_name, c.email, c.phone, 'Guest customer') as customer_name,
      c.phone,
      c.email,
      o.status,
      (to_jsonb(o) ->> 'order_source') as order_source,
      o.currency,
      o.subtotal,
      o.discount,
      o.delivery_fee,
      o.tax,
      o.total,
      o.shipping_address,
      o.notes,
      o.fulfillment_location_id,
      o.reservation_expires_at,
      coalesce(item_summary.line_count, 0) as item_line_count,
      coalesce(item_summary.quantity, 0) as item_quantity,
      payment.id as payment_intent_id,
      payment.provider as payment_method,
      payment.status as payment_status,
      payment.amount as payment_amount,
      payment.currency as payment_currency,
      payment.provider_reference as payment_reference,
      payment.metadata as payment_metadata,
      payment.created_at as payment_created_at,
      o.created_at,
      o.updated_at
    from public.orders o
    join public.customers c on c.id = o.customer_id
    left join lateral (
      select
        count(*) as line_count,
        coalesce(sum(oi.quantity), 0) as quantity
      from public.order_items oi
      where oi.order_id = o.id
    ) item_summary on true
    left join lateral (
      select
        pi.id,
        pi.provider,
        pi.status,
        pi.amount,
        pi.currency,
        pi.provider_reference,
        pi.metadata,
        pi.created_at
      from public.payment_intents pi
      where pi.order_id = o.id
      order by pi.created_at desc, pi.id desc
      limit 1
    ) payment on true
    where (p_status is null or o.status = p_status)
      and (
        v_search is null
        or o.order_number ilike '%' || v_search || '%'
        or coalesce(c.full_name, '') ilike '%' || v_search || '%'
        or coalesce(c.phone, '') ilike '%' || v_search || '%'
        or coalesce(c.email, '') ilike '%' || v_search || '%'
        or o.shipping_address::text ilike '%' || v_search || '%'
      )
    order by o.created_at desc, o.id desc
    limit v_page_size
    offset (v_page - 1) * v_page_size
  ) page_row;

  return jsonb_build_object(
    'data', v_data,
    'pagination', jsonb_build_object(
      'page', v_page,
      'page_size', v_page_size,
      'total', v_total,
      'total_pages', v_total_pages,
      'has_previous', v_page > 1,
      'has_next', v_page < v_total_pages
    )
  );
end;
$$;

commit;
