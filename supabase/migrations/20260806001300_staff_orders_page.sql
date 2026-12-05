begin;

-- A bounded, searchable staff order feed. The legacy get_staff_orders RPC is
-- intentionally left untouched for compatibility; new clients can page the
-- full history and receive the customer, address, line-summary, and latest
-- payment data needed for detail/edit flows without follow-up guesses.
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
      o.order_source,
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

create or replace function public.get_staff_orders_page(
  page integer default 1,
  page_size integer default 50,
  search text default null,
  status public.order_status default null
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select private.get_staff_orders_page(page, page_size, search, status);
$$;

revoke all on function private.get_staff_orders_page(
  integer, integer, text, public.order_status
) from public, anon;
grant execute on function private.get_staff_orders_page(
  integer, integer, text, public.order_status
) to authenticated;

revoke all on function public.get_staff_orders_page(
  integer, integer, text, public.order_status
) from public, anon;
grant execute on function public.get_staff_orders_page(
  integer, integer, text, public.order_status
) to authenticated;

comment on function public.get_staff_orders_page(
  integer, integer, text, public.order_status
) is
  'Staff-only paginated order history with full customer, shipping, item summary, and latest payment data.';

-- update_staff_order intentionally treats blank notes as "leave unchanged".
-- This narrow companion RPC gives managers an explicit way to replace or
-- clear only the note after a successful order edit, without touching stock,
-- prices, customer data, or order status.
create or replace function private.set_staff_order_notes(
  p_order_id uuid,
  p_notes text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid := (select auth.uid());
  v_previous_notes text;
  v_notes text := nullif(btrim(coalesce(p_notes, '')), '');
  v_order_number text;
begin
  if not private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ) then
    raise exception using
      errcode = '42501',
      message = 'Only an administrator or manager can update order notes';
  end if;

  select o.order_number, o.notes
  into v_order_number, v_previous_notes
  from public.orders o
  where o.id = p_order_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'Order was not found';
  end if;

  update public.orders
  set notes = v_notes
  where id = p_order_id;

  insert into public.audit_events (
    actor_id,
    event_type,
    entity_type,
    entity_id,
    previous_data,
    new_data,
    metadata
  )
  values (
    v_actor_id,
    'staff_order_notes_updated',
    'order',
    p_order_id,
    jsonb_build_object('notes', v_previous_notes),
    jsonb_build_object('notes', v_notes),
    jsonb_build_object('order_number', v_order_number)
  );

  return jsonb_build_object(
    'order_id', p_order_id,
    'order_number', v_order_number,
    'notes', v_notes
  );
end;
$$;

create or replace function public.set_staff_order_notes(
  order_id uuid,
  notes text
)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select private.set_staff_order_notes(order_id, notes);
$$;

revoke all on function private.set_staff_order_notes(uuid, text)
from public, anon;
grant execute on function private.set_staff_order_notes(uuid, text)
to authenticated;

revoke all on function public.set_staff_order_notes(uuid, text)
from public, anon;
grant execute on function public.set_staff_order_notes(uuid, text)
to authenticated;

commit;
