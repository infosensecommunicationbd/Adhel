begin;

-- Delivery charge and the basket size that makes it free.
--
-- Both numbers were written into three places at once: the storefront's
-- commerce-totals module, the copy on five pages, and a literal inside
-- place_order. Changing the price therefore meant a deploy, and any of the
-- three could be edited without the others — a shop advertising free delivery
-- at one figure while the database charged against another.
--
-- They live here instead, so the staff portal edits them and place_order reads
-- the same row the storefront quotes from.
create table public.delivery_settings (
  id uuid primary key default extensions.gen_random_uuid(),
  -- Charged per order when the basket is under the threshold.
  delivery_fee numeric(14, 2) not null default 60
    check (delivery_fee >= 0 and delivery_fee <= 100000),
  -- At or above this subtotal, delivery costs nothing. Zero would make every
  -- order free, which is a legitimate thing to want, so it is allowed.
  free_delivery_threshold numeric(14, 2) not null default 1000
    check (free_delivery_threshold >= 0 and free_delivery_threshold <= 10000000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- One delivery policy exists site-wide, expressed the same way
-- hero_banner_settings says it: a unique index on a constant.
create unique index delivery_settings_singleton
  on public.delivery_settings ((true));

create trigger delivery_settings_set_updated_at
  before update on public.delivery_settings
  for each row execute function private.set_updated_at();

alter table public.delivery_settings enable row level security;

grant select on public.delivery_settings to anon, authenticated;
grant insert, update on public.delivery_settings to authenticated;

-- A shopper has to read it: the fee is quoted before they are asked to sign in.
create policy delivery_settings_public_read
on public.delivery_settings for select
to anon, authenticated
using (true);

create policy delivery_settings_manager_write
on public.delivery_settings for all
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

-- The shop opens on 60 taka delivery, free from 1000.
insert into public.delivery_settings (delivery_fee, free_delivery_threshold)
values (60, 1000)
on conflict do nothing;

-- One place decides what delivery costs.
--
-- Falls back to the seeded figures if the row is ever missing, so an empty
-- table can never make checkout quote nothing by accident. An empty basket is
-- free because there is nothing to deliver.
create function private.delivery_fee_for(p_subtotal numeric)
returns numeric
language sql
stable
security definer
set search_path to ''
as $function$
  select case
    when coalesce(p_subtotal, 0) <= 0 then 0::numeric
    when coalesce(p_subtotal, 0) >= coalesce(
      (select s.free_delivery_threshold from public.delivery_settings s limit 1),
      1000
    ) then 0::numeric
    else coalesce(
      (select s.delivery_fee from public.delivery_settings s limit 1),
      60
    )
  end;
$function$;

revoke execute on function private.delivery_fee_for(numeric) from public;
revoke execute on function private.delivery_fee_for(numeric) from anon;
grant execute on function private.delivery_fee_for(numeric) to authenticated;

-- place_order, unchanged except that the delivery fee is now looked up rather
-- than written into the function body. Replaced in full because that is what
-- create or replace requires; the only altered statement is marked below.
create or replace function private.place_order(
  p_items jsonb,
  p_customer_name text,
  p_email text,
  p_phone text,
  p_shipping_address jsonb,
  p_payment_method text,
  p_notes text,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_user_id uuid := (select auth.uid());
  v_customer_id uuid;
  v_location_id uuid;
  v_operation public.commerce_operations%rowtype;
  v_request_hash text;
  v_inserted integer;
  v_items_count integer;
  v_catalog_count integer;
  v_subtotal numeric(14, 2);
  v_delivery_fee numeric(14, 2);
  v_total numeric(14, 2);
  v_order_id uuid;
  v_order_number text;
  v_order_item_id uuid;
  v_payment_intent_id uuid;
  v_reservation_expires_at timestamptz := now() + interval '20 minutes';
  v_item record;
  v_result jsonb;
begin
  if v_user_id is null then
    raise exception using errcode = '42501', message = 'Authentication is required';
  end if;

  if p_idempotency_key is null then
    raise exception using errcode = '22004', message = 'An idempotency key is required';
  end if;

  if jsonb_typeof(p_items) <> 'array' then
    raise exception using errcode = '22023', message = 'Order items must be an array';
  end if;

  v_items_count := jsonb_array_length(p_items);
  if v_items_count < 1 or v_items_count > 50 then
    raise exception using
      errcode = '22023',
      message = 'An order must contain between 1 and 50 lines';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_items) item
    where btrim(coalesce(item ->> 'sku', '')) = ''
      or coalesce((item ->> 'quantity')::numeric, 0) <= 0
      or (item ->> 'quantity')::numeric > 999
  ) then
    raise exception using errcode = '22023', message = 'Every order line needs a valid SKU and quantity';
  end if;

  if (
    select count(distinct lower(item ->> 'sku'))
    from jsonb_array_elements(p_items) item
  ) <> v_items_count then
    raise exception using errcode = '22023', message = 'Duplicate SKUs are not allowed in an order';
  end if;

  if btrim(coalesce(p_customer_name, '')) = ''
    or btrim(coalesce(p_phone, '')) = ''
    or btrim(coalesce(p_shipping_address ->> 'address_line_1', '')) = ''
    or btrim(coalesce(p_shipping_address ->> 'city', '')) = ''
  then
    raise exception using
      errcode = '22023',
      message = 'Name, phone, street address, and city are required';
  end if;

  if p_payment_method not in ('cash_on_delivery', 'bkash', 'nagad', 'card') then
    raise exception using errcode = '22023', message = 'Unsupported payment method';
  end if;

  v_request_hash := encode(
    extensions.digest(
      convert_to(
        jsonb_build_object(
          'items', p_items,
          'customer_name', p_customer_name,
          'email', p_email,
          'phone', p_phone,
          'shipping_address', p_shipping_address,
          'payment_method', p_payment_method,
          'notes', p_notes
        )::text,
        'UTF8'
      ),
      'sha256'
    ),
    'hex'
  );

  insert into public.commerce_operations (
    idempotency_key,
    actor_id,
    operation_type,
    request_hash
  )
  values (
    p_idempotency_key,
    v_user_id,
    'place_order',
    v_request_hash
  )
  on conflict (idempotency_key) do nothing;

  get diagnostics v_inserted = row_count;

  select *
  into v_operation
  from public.commerce_operations
  where idempotency_key = p_idempotency_key
  for update;

  if v_operation.request_hash <> v_request_hash then
    raise exception using
      errcode = '23505',
      message = 'The idempotency key was already used for a different checkout';
  end if;

  if v_inserted = 0 then
    if v_operation.status <> 'completed' or v_operation.result is null then
      raise exception using errcode = '40001', message = 'The checkout is still processing';
    end if;
    return v_operation.result || jsonb_build_object('idempotent', true);
  end if;

  select id
  into v_customer_id
  from public.customers
  where user_id = v_user_id
  for update;

  if v_customer_id is null then
    raise exception using errcode = 'P0002', message = 'The customer profile was not found';
  end if;

  update public.customers
  set
    full_name = btrim(p_customer_name),
    email = coalesce(nullif(lower(btrim(coalesce(p_email, ''))), ''), email),
    phone = btrim(p_phone)
  where id = v_customer_id;

  select id
  into v_location_id
  from public.inventory_locations
  where is_active
  order by case when code = 'MAIN' then 0 else 1 end, created_at
  limit 1;

  if v_location_id is null then
    raise exception using errcode = 'P0002', message = 'No active fulfillment location is available';
  end if;

  select count(*), sum(v.price * (item ->> 'quantity')::numeric)
  into v_catalog_count, v_subtotal
  from jsonb_array_elements(p_items) item
  join public.product_variants v on lower(v.sku) = lower(item ->> 'sku')
  join public.products p on p.id = v.product_id
  where v.status = 'active'
    and p.status = 'active';

  if v_catalog_count <> v_items_count then
    raise exception using errcode = 'P0002', message = 'One or more products are unavailable';
  end if;

  -- The one changed statement: this was a literal 1500/80 pair.
  v_delivery_fee := private.delivery_fee_for(v_subtotal);
  v_total := v_subtotal + v_delivery_fee;
  v_order_number := 'ORD-' || to_char(now(), 'YYYY') || '-' ||
    lpad(nextval('public.order_number_sequence')::text, 6, '0');

  insert into public.orders (
    order_number,
    customer_id,
    fulfillment_location_id,
    status,
    subtotal,
    delivery_fee,
    total,
    shipping_address,
    reservation_expires_at,
    notes
  )
  values (
    v_order_number,
    v_customer_id,
    v_location_id,
    'pending_payment',
    v_subtotal,
    v_delivery_fee,
    v_total,
    p_shipping_address || jsonb_build_object(
      'recipient_name', btrim(p_customer_name),
      'phone', btrim(p_phone)
    ),
    v_reservation_expires_at,
    nullif(btrim(coalesce(p_notes, '')), '')
  )
  returning id into v_order_id;

  for v_item in
    select
      v.id as variant_id,
      p.name as product_name,
      v.name as variant_name,
      v.sku,
      (item ->> 'quantity')::numeric as quantity,
      v.price,
      v.weighted_average_cost
    from jsonb_array_elements(p_items) item
    join public.product_variants v on lower(v.sku) = lower(item ->> 'sku')
    join public.products p on p.id = v.product_id
  loop
    insert into public.order_items (
      order_id,
      variant_id,
      product_name,
      variant_name,
      sku,
      quantity,
      unit_price,
      unit_cost
    )
    values (
      v_order_id,
      v_item.variant_id,
      v_item.product_name,
      v_item.variant_name,
      v_item.sku,
      v_item.quantity,
      v_item.price,
      v_item.weighted_average_cost
    )
    returning id into v_order_item_id;

    perform private.reserve_order_item(
      v_order_item_id,
      v_location_id,
      v_item.quantity,
      v_reservation_expires_at,
      extensions.gen_random_uuid()
    );
  end loop;

  insert into public.payment_intents (
    order_id,
    provider,
    status,
    amount,
    idempotency_key
  )
  values (
    v_order_id,
    p_payment_method,
    case when p_payment_method = 'cash_on_delivery' then 'pending' else 'created' end,
    v_total,
    extensions.gen_random_uuid()
  )
  returning id into v_payment_intent_id;

  insert into public.order_status_events (order_id, status, note, actor_id)
  values (
    v_order_id,
    'pending_payment',
    case
      when p_payment_method = 'cash_on_delivery' then 'Cash on delivery selected'
      else 'Awaiting payment-provider confirmation'
    end,
    v_user_id
  );

  update public.shopping_carts
  set status = 'converted'
  where user_id = v_user_id
    and status = 'active';

  v_result := jsonb_build_object(
    'operation_id', v_operation.id,
    'order_id', v_order_id,
    'order_number', v_order_number,
    'status', 'pending_payment',
    'subtotal', v_subtotal,
    'delivery_fee', v_delivery_fee,
    'total', v_total,
    'currency', 'BDT',
    'payment_method', p_payment_method,
    'payment_intent_id', v_payment_intent_id,
    'reservation_expires_at', v_reservation_expires_at,
    'idempotent', false
  );

  update public.commerce_operations
  set
    status = 'completed',
    result = v_result,
    completed_at = now()
  where id = v_operation.id;

  return v_result;
end;
$function$;

commit;
