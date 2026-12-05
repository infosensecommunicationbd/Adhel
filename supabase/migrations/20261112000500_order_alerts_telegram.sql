begin;

-- Telegram order alerts.
--
-- Until now a website order rang a bell only in a browser that had the staff
-- portal open. This migration makes the database itself announce the order:
-- a deferred trigger on public.orders posts the order, its lines, and the
-- customer's name, phone and address as JSON to the website's
-- /api/order-alerts route, which forwards it to the shop's Telegram chat.
-- The route holds the bot token (Vercel env); the database holds only the
-- route's address and the shared secret, in Supabase Vault, written once by
-- hand and never by a migration:
--
--   select vault.create_secret('https://www.adhelmart.com/api/order-alerts', 'order_alert_url');
--   select vault.create_secret('<the value of ORDER_ALERT_SECRET on Vercel>', 'order_alert_secret');
--
-- With either secret missing the trigger does nothing, and an order is never
-- refused because an alert could not be queued.

-- Outbound HTTP from Postgres. The request is queued in a table inside the
-- order's own transaction and sent by pg_net's worker after commit, so a
-- rolled-back checkout sends nothing and a committed one is never lost
-- between the two.
create extension if not exists pg_net;

-- -------------------------------------------------------------------------
-- Which orders are the website's.
--
-- 20260806001200 added orders.order_source for exactly this question, but it
-- was never applied to the hosted project (see 20260928000300). The staff
-- bell's catch-up query selects the column, so on the hosted database it has
-- been failing silently and only a realtime insert ever rang the bell. The
-- column, its check and its backfill are repeated here so that a database
-- which skipped the earlier migration ends up in the same state as one that
-- ran it.
alter table public.orders
  add column if not exists order_source text not null default 'staff';

do $$
begin
  if not exists (
    select 1
    from pg_catalog.pg_constraint
    where conrelid = 'public.orders'::regclass
      and conname = 'orders_order_source_check'
  ) then
    alter table public.orders
      add constraint orders_order_source_check
      check (order_source in ('storefront', 'staff'));
  end if;
end;
$$;

update public.orders o
set order_source = 'storefront'
where o.order_source <> 'storefront'
  and exists (
    select 1
    from public.commerce_operations operation
    where operation.operation_type = 'place_order'
      and operation.status = 'completed'
      and operation.result ->> 'order_id' = o.id::text
  );

-- The earlier rule looked at the caller's profile role: a 'customer' placed
-- a storefront order, anyone else a staff sale. That misfiles the one case
-- the owner hits first — testing the checkout while signed in as admin. The
-- precise signal is the operation record: public.place_order opens a
-- commerce_operations row of type 'place_order' before it inserts the order,
-- in the same transaction, so that row carries this transaction's now() and
-- this caller's id. create_staff_sale opens a 'staff_sale' row instead, and
-- the backup restore disables user triggers, so restored rows keep the value
-- they were backed up with.
create or replace function private.set_order_source()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.order_source := case
    when exists (
      select 1
      from public.commerce_operations operation
      where operation.operation_type = 'place_order'
        and operation.actor_id = (select auth.uid())
        and operation.created_at = now()
    ) then 'storefront'
    else 'staff'
  end;
  return new;
end;
$$;

revoke all on function private.set_order_source()
from public, anon, authenticated;

drop trigger if exists orders_set_source on public.orders;
create trigger orders_set_source
  before insert on public.orders
  for each row execute function private.set_order_source();

-- -------------------------------------------------------------------------
-- The alert itself.

-- Everything the Telegram message says, read at commit time so the lines,
-- the payment intent and a bKash reference written after the order row are
-- all present. The key names are the route's contract (lib/order-alerts.ts).
create or replace function private.order_alert_payload(p_order_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'kind', 'order_placed',
    'order', jsonb_build_object(
      'id', o.id,
      'order_number', o.order_number,
      'placed_at', o.created_at,
      'status', o.status,
      'currency', o.currency,
      'subtotal', o.subtotal,
      'discount', o.discount,
      'delivery_fee', o.delivery_fee,
      'total', o.total,
      'coupon_code', o.coupon_code,
      'payment_method', payment.provider,
      'payment_reference', payment.provider_reference,
      'customer', jsonb_build_object(
        'name', coalesce(nullif(o.shipping_address ->> 'recipient_name', ''), c.full_name),
        'phone', coalesce(nullif(o.shipping_address ->> 'phone', ''), c.phone),
        'email', c.email
      ),
      'address', jsonb_build_object(
        'line1', o.shipping_address ->> 'address_line_1',
        'line2', o.shipping_address ->> 'address_line_2',
        'area', o.shipping_address ->> 'area',
        'city', o.shipping_address ->> 'city',
        'postal_code', o.shipping_address ->> 'postal_code'
      ),
      'items', coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'name', i.product_name,
            'variant', i.variant_name,
            'sku', i.sku,
            'quantity', i.quantity,
            'unit_price', i.unit_price,
            'line_total', round(i.quantity * i.unit_price, 2)
          )
          order by i.created_at, i.id
        )
        from public.order_items i
        where i.order_id = o.id
      ), '[]'::jsonb),
      'notes', o.notes
    )
  )
  from public.orders o
  join public.customers c on c.id = o.customer_id
  left join lateral (
    select p.provider, p.provider_reference
    from public.payment_intents p
    where p.order_id = o.id
    order by p.created_at desc
    limit 1
  ) payment on true
  where o.id = p_order_id
$$;

revoke all on function private.order_alert_payload(uuid)
from public, anon, authenticated;

-- Queues one HTTP POST to the route. Returns the pg_net request id, or null
-- when the vault holds no address or secret — the alert is simply not sent.
create or replace function private.send_order_alert(p_payload jsonb)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
begin
  select s.decrypted_secret into v_url
  from vault.decrypted_secrets s
  where s.name = 'order_alert_url'
  limit 1;

  select s.decrypted_secret into v_secret
  from vault.decrypted_secrets s
  where s.name = 'order_alert_secret'
  limit 1;

  if nullif(btrim(coalesce(v_url, '')), '') is null
    or nullif(btrim(coalesce(v_secret, '')), '') is null
  then
    return null;
  end if;

  return net.http_post(
    url := btrim(v_url),
    body := p_payload,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || btrim(v_secret)
    ),
    timeout_milliseconds := 10000
  );
end;
$$;

revoke all on function private.send_order_alert(jsonb)
from public, anon, authenticated;

-- Fires once per website order, at commit. A constraint trigger that is
-- deferrable and initially deferred runs when the transaction commits rather
-- than right after the insert, which is the only moment the order's lines
-- and payment intent are all there to read. Counter sales recorded by staff
-- are their own doing and are not announced — the same rule as the bell —
-- and a row carrying an old timestamp is a copy of an order, not a new one.
-- Nothing raised in here may reach the shopper: a failure to queue the alert
-- is logged and the order commits regardless.
create or replace function private.queue_order_alert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.order_source is distinct from 'storefront' then
    return null;
  end if;
  if new.created_at < now() - interval '1 hour' then
    return null;
  end if;
  perform private.send_order_alert(private.order_alert_payload(new.id));
  return null;
exception
  when others then
    raise warning 'order alert not queued for order %: %', new.id, sqlerrm;
    return null;
end;
$$;

revoke all on function private.queue_order_alert()
from public, anon, authenticated;

drop trigger if exists orders_queue_alert on public.orders;
create constraint trigger orders_queue_alert
  after insert on public.orders
  deferrable initially deferred
  for each row execute function private.queue_order_alert();

-- A test message through the identical path, for Settings › Order alerts and
-- the MCP connector. It queues and returns; whether Telegram received it is
-- answered by the chat itself, which is the point of the test.
create or replace function public.send_order_alert_test()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request_id bigint;
  v_email text;
begin
  if not private.has_any_role(array['admin'::public.app_role, 'manager'::public.app_role]) then
    raise exception using errcode = '42501', message = 'An admin or manager role is required';
  end if;

  select u.email into v_email
  from auth.users u
  where u.id = (select auth.uid());

  v_request_id := private.send_order_alert(
    jsonb_build_object(
      'kind', 'test',
      'requested_by', v_email,
      'at', now()
    )
  );

  if v_request_id is null then
    raise exception using
      errcode = 'P0001',
      message = 'Order alerts are not set up: the database vault has no order_alert_url / order_alert_secret';
  end if;

  return jsonb_build_object('request_id', v_request_id, 'queued_at', now());
end;
$$;

revoke all on function public.send_order_alert_test() from public, anon;
grant execute on function public.send_order_alert_test() to authenticated;

commit;
