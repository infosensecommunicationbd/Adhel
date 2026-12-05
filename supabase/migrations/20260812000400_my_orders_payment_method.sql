begin;

-- Tell a shopper's own order history how the order was paid for.
--
-- get_my_orders returned the order and its events but never the payment
-- intent, so the storefront had no way to tell a bKash order from a cash one.
-- Both therefore read "Order received" — which is fair for cash, where nothing
-- is owed until the rider arrives, and misleading for bKash, where the shopper
-- has already sent money and is waiting to hear that it landed.
--
-- The staff view has had these three fields since get_staff_orders_page. This
-- is the same data, narrowed to the caller's own orders by the existing
-- customer join.
create or replace function private.get_my_orders()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', o.id,
        'order_number', o.order_number,
        'status', o.status,
        'total', o.total,
        'currency', o.currency,
        'created_at', o.created_at,
        'reservation_expires_at', o.reservation_expires_at,
        'shipping_address', o.shipping_address,
        -- The three added fields. Defaulted the way the staff view defaults
        -- them, so an order predating payment intents still reads as cash
        -- rather than as nothing at all.
        'payment_method', coalesce(pi.provider, 'cash_on_delivery'),
        'payment_status', coalesce(pi.status, 'created'),
        -- Their own transaction ID, echoed back so they can check they typed
        -- it correctly while there is still time to tell the shop.
        'payment_reference', pi.provider_reference,
        'items', (
          select coalesce(
            jsonb_agg(
              jsonb_build_object(
                'id', oi.id,
                'name', oi.product_name,
                'variant', oi.variant_name,
                'sku', oi.sku,
                'quantity', oi.quantity,
                'unit_price', oi.unit_price
              )
              order by oi.created_at
            ),
            '[]'::jsonb
          )
          from public.order_items oi
          where oi.order_id = o.id
        ),
        'events', (
          select coalesce(
            jsonb_agg(
              jsonb_build_object(
                'status', ose.status,
                'note', ose.note,
                'created_at', ose.created_at
              )
              order by ose.created_at
            ),
            '[]'::jsonb
          )
          from public.order_status_events ose
          where ose.order_id = o.id
        )
      )
      order by o.created_at desc
    ),
    '[]'::jsonb
  )
  from public.orders o
  join public.customers c on c.id = o.customer_id
  -- The newest intent per order, matching how the staff view picks one. An
  -- order has at most one open intent, but a retried payment can leave older
  -- closed rows behind.
  left join lateral (
    select p.provider, p.status, p.provider_reference
    from public.payment_intents p
    where p.order_id = o.id
    order by p.created_at desc, p.id desc
    limit 1
  ) pi on true
  where c.user_id = (select auth.uid());
$function$;

commit;
