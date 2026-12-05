begin;

create sequence public.order_number_sequence start with 10001;

create table public.shopping_carts (
  id uuid primary key default extensions.gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  status text not null default 'active' check (
    status in ('active', 'converted', 'abandoned')
  ),
  currency char(3) not null default 'BDT',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index shopping_carts_one_active_per_user
  on public.shopping_carts (user_id)
  where status = 'active';

create table public.shopping_cart_items (
  id uuid primary key default extensions.gen_random_uuid(),
  cart_id uuid not null references public.shopping_carts (id) on delete cascade,
  variant_id uuid not null references public.product_variants (id) on delete restrict,
  quantity numeric(14, 3) not null check (quantity > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (cart_id, variant_id)
);

create table public.commerce_operations (
  id uuid primary key default extensions.gen_random_uuid(),
  idempotency_key uuid not null unique,
  actor_id uuid not null references public.profiles (id) on delete restrict,
  operation_type text not null,
  request_hash text not null,
  status text not null default 'processing' check (
    status in ('processing', 'completed', 'failed')
  ),
  result jsonb,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

create table public.payment_intents (
  id uuid primary key default extensions.gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete restrict,
  provider text not null check (
    provider in ('cash_on_delivery', 'bkash', 'nagad', 'card')
  ),
  status text not null default 'created' check (
    status in (
      'created',
      'pending',
      'authorized',
      'paid',
      'failed',
      'cancelled',
      'refunded'
    )
  ),
  amount numeric(14, 2) not null check (amount >= 0),
  currency char(3) not null default 'BDT',
  provider_reference text,
  idempotency_key uuid not null unique,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index payment_intents_one_open_per_order
  on public.payment_intents (order_id)
  where status in ('created', 'pending', 'authorized');

create table public.payment_webhook_events (
  id uuid primary key default extensions.gen_random_uuid(),
  provider text not null,
  provider_event_id text not null,
  event_type text not null,
  signature_verified boolean not null,
  payload jsonb not null,
  processing_status text not null default 'received' check (
    processing_status in ('received', 'processed', 'ignored', 'failed')
  ),
  error_message text,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  unique (provider, provider_event_id)
);

create table public.order_status_events (
  id uuid primary key default extensions.gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  status public.order_status not null,
  note text,
  actor_id uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

create index order_status_events_order_created_idx
  on public.order_status_events (order_id, created_at);

create trigger shopping_carts_set_updated_at
  before update on public.shopping_carts
  for each row execute function private.set_updated_at();
create trigger shopping_cart_items_set_updated_at
  before update on public.shopping_cart_items
  for each row execute function private.set_updated_at();
create trigger payment_intents_set_updated_at
  before update on public.payment_intents
  for each row execute function private.set_updated_at();

alter table public.shopping_carts enable row level security;
alter table public.shopping_cart_items enable row level security;
alter table public.commerce_operations enable row level security;
alter table public.payment_intents enable row level security;
alter table public.payment_webhook_events enable row level security;
alter table public.order_status_events enable row level security;

revoke all on public.shopping_carts, public.shopping_cart_items,
  public.commerce_operations, public.payment_intents,
  public.payment_webhook_events, public.order_status_events
from anon, authenticated;

grant select on public.shopping_carts, public.shopping_cart_items,
  public.commerce_operations, public.payment_intents,
  public.order_status_events
to authenticated;

create policy shopping_carts_owner_or_staff_read
on public.shopping_carts for select
to authenticated
using (
  user_id = (select auth.uid())
  or (select private.is_staff())
);

create policy shopping_cart_items_owner_or_staff_read
on public.shopping_cart_items for select
to authenticated
using (
  exists (
    select 1
    from public.shopping_carts c
    where c.id = cart_id
      and (
        c.user_id = (select auth.uid())
        or (select private.is_staff())
      )
  )
);

create policy commerce_operations_actor_or_staff_read
on public.commerce_operations for select
to authenticated
using (
  actor_id = (select auth.uid())
  or (select private.is_staff())
);

create policy payment_intents_owner_or_staff_read
on public.payment_intents for select
to authenticated
using (
  (select private.owns_order(order_id))
  or (select private.is_staff())
);

create policy order_status_events_owner_or_staff_read
on public.order_status_events for select
to authenticated
using (
  (select private.owns_order(order_id))
  or (select private.is_staff())
);

create or replace function private.get_my_cart()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'cart_id', c.id,
    'currency', coalesce(c.currency, 'BDT'),
    'lines',
      coalesce(
        jsonb_agg(
          jsonb_build_object(
            'variant_id', v.id,
            'product_id', p.id,
            'name', p.name,
            'variant', v.name,
            'sku', v.sku,
            'quantity', ci.quantity,
            'price', v.price,
            'available', coalesce(b.available, 0)
          )
          order by ci.created_at
        ) filter (where ci.id is not null),
        '[]'::jsonb
      )
  )
  from (
    select *
    from public.shopping_carts
    where user_id = (select auth.uid())
      and status = 'active'
    limit 1
  ) c
  left join public.shopping_cart_items ci on ci.cart_id = c.id
  left join public.product_variants v on v.id = ci.variant_id
  left join public.products p on p.id = v.product_id
  left join lateral (
    select sum(ib.available) as available
    from public.inventory_balances ib
    where ib.variant_id = v.id
  ) b on true
  group by c.id, c.currency;
$$;

create or replace function public.get_my_cart()
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select coalesce(
    private.get_my_cart(),
    jsonb_build_object('cart_id', null, 'currency', 'BDT', 'lines', '[]'::jsonb)
  );
$$;

create or replace function private.set_cart_item(
  p_sku text,
  p_quantity numeric
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_cart_id uuid;
  v_variant_id uuid;
begin
  if v_user_id is null then
    raise exception using errcode = '42501', message = 'Authentication is required';
  end if;

  if p_quantity < 0 or p_quantity > 999 then
    raise exception using
      errcode = '22023',
      message = 'Cart quantity must be between 0 and 999';
  end if;

  select v.id
  into v_variant_id
  from public.product_variants v
  join public.products p on p.id = v.product_id
  where lower(v.sku) = lower(btrim(p_sku))
    and v.status = 'active'
    and p.status = 'active';

  if v_variant_id is null then
    raise exception using errcode = 'P0002', message = 'The product SKU was not found';
  end if;

  insert into public.shopping_carts (user_id)
  values (v_user_id)
  on conflict (user_id) where status = 'active'
  do update set updated_at = now()
  returning id into v_cart_id;

  if p_quantity = 0 then
    delete from public.shopping_cart_items
    where cart_id = v_cart_id
      and variant_id = v_variant_id;
  else
    insert into public.shopping_cart_items (cart_id, variant_id, quantity)
    values (v_cart_id, v_variant_id, p_quantity)
    on conflict (cart_id, variant_id)
    do update set quantity = excluded.quantity, updated_at = now();
  end if;

  return private.get_my_cart();
end;
$$;

create or replace function public.set_cart_item(
  sku text,
  quantity numeric
)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select private.set_cart_item(sku, quantity);
$$;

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
set search_path = ''
as $$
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

  v_delivery_fee := case when v_subtotal >= 1500 then 0 else 80 end;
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
$$;

create or replace function public.place_order(
  items jsonb,
  customer_name text,
  email text,
  phone text,
  shipping_address jsonb,
  payment_method text,
  notes text,
  idempotency_key uuid
)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select private.place_order(
    items,
    customer_name,
    email,
    phone,
    shipping_address,
    payment_method,
    notes,
    idempotency_key
  );
$$;

create or replace function private.get_my_orders()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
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
  where c.user_id = (select auth.uid());
$$;

create or replace function public.get_my_orders()
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select private.get_my_orders();
$$;

create or replace function private.cancel_order(
  p_order_id uuid,
  p_reason text,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_operation public.commerce_operations%rowtype;
  v_request_hash text;
  v_inserted integer;
  v_order record;
  v_reservation record;
  v_remaining numeric;
  v_result jsonb;
begin
  if v_user_id is null then
    raise exception using errcode = '42501', message = 'Authentication is required';
  end if;

  v_request_hash := encode(
    extensions.digest(
      convert_to(
        jsonb_build_object(
          'order_id', p_order_id,
          'reason', p_reason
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
    'cancel_order',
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
    raise exception using errcode = '23505', message = 'Idempotency key conflict';
  end if;

  if v_inserted = 0 then
    if v_operation.status <> 'completed' or v_operation.result is null then
      raise exception using errcode = '40001', message = 'Cancellation is still processing';
    end if;
    return v_operation.result || jsonb_build_object('idempotent', true);
  end if;

  select o.*, c.user_id as customer_user_id
  into v_order
  from public.orders o
  join public.customers c on c.id = o.customer_id
  where o.id = p_order_id
  for update of o;

  if not found then
    raise exception using errcode = 'P0002', message = 'Order was not found';
  end if;

  if not private.is_staff() and v_order.customer_user_id <> v_user_id then
    raise exception using errcode = '42501', message = 'The order does not belong to the current user';
  end if;

  if v_order.status not in ('pending_payment', 'paid', 'processing') then
    raise exception using errcode = '55000', message = 'The order can no longer be cancelled';
  end if;

  if exists (
    select 1 from public.payment_intents
    where order_id = p_order_id
      and status in ('paid', 'refunded')
  ) then
    raise exception using
      errcode = '55000',
      message = 'Paid orders require a verified refund before cancellation';
  end if;

  for v_reservation in
    select *
    from public.inventory_reservations
    where order_id = p_order_id
      and status in ('active', 'partially_fulfilled')
    for update
  loop
    v_remaining := (
      v_reservation.quantity
      - v_reservation.released_quantity
      - v_reservation.fulfilled_quantity
    );
    if v_remaining > 0 then
      perform private.release_reservation(
        v_reservation.id,
        v_remaining,
        coalesce(nullif(btrim(coalesce(p_reason, '')), ''), 'Order cancelled'),
        extensions.gen_random_uuid()
      );
    end if;
  end loop;

  update public.orders
  set status = 'cancelled'
  where id = p_order_id;

  update public.payment_intents
  set status = 'cancelled'
  where order_id = p_order_id
    and status in ('created', 'pending', 'authorized');

  insert into public.order_status_events (order_id, status, note, actor_id)
  values (
    p_order_id,
    'cancelled',
    coalesce(nullif(btrim(coalesce(p_reason, '')), ''), 'Order cancelled'),
    v_user_id
  );

  v_result := jsonb_build_object(
    'operation_id', v_operation.id,
    'order_id', p_order_id,
    'order_number', v_order.order_number,
    'status', 'cancelled',
    'idempotent', false
  );

  update public.commerce_operations
  set status = 'completed', result = v_result, completed_at = now()
  where id = v_operation.id;

  return v_result;
end;
$$;

create or replace function public.cancel_order(
  order_id uuid,
  reason text,
  idempotency_key uuid
)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select private.cancel_order(order_id, reason, idempotency_key);
$$;

create or replace function private.get_staff_orders()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  if not private.is_staff() then
    raise exception using errcode = '42501', message = 'A staff role is required';
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', o.id,
        'order_number', o.order_number,
        'customer', coalesce(c.full_name, c.email, c.phone, 'Guest customer'),
        'status', o.status,
        'total', o.total,
        'items', (select count(*) from public.order_items oi where oi.order_id = o.id),
        'placed_at', o.created_at,
        'address', concat_ws(
          ', ',
          nullif(o.shipping_address ->> 'area', ''),
          nullif(o.shipping_address ->> 'city', '')
        ),
        'payment_method', coalesce(pi.provider, 'cash_on_delivery'),
        'payment_status', coalesce(pi.status, 'created')
      )
      order by o.created_at desc
    ),
    '[]'::jsonb
  )
  into v_result
  from (
    select *
    from public.orders
    order by created_at desc
    limit 100
  ) o
  join public.customers c on c.id = o.customer_id
  left join lateral (
    select provider, status
    from public.payment_intents
    where order_id = o.id
    order by created_at desc
    limit 1
  ) pi on true;

  return v_result;
end;
$$;

create or replace function public.get_staff_orders()
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select private.get_staff_orders();
$$;

create or replace function private.update_order_status(
  p_order_id uuid,
  p_status public.order_status,
  p_note text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_reservation public.inventory_reservations%rowtype;
  v_remaining numeric;
begin
  if not private.is_staff() then
    raise exception using errcode = '42501', message = 'A staff role is required';
  end if;

  select *
  into v_order
  from public.orders
  where id = p_order_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'Order was not found';
  end if;

  if v_order.status = p_status then
    return jsonb_build_object(
      'order_id', v_order.id,
      'order_number', v_order.order_number,
      'status', v_order.status,
      'idempotent', true
    );
  end if;

  if p_status = 'cancelled' then
    return private.cancel_order(
      p_order_id,
      coalesce(nullif(btrim(coalesce(p_note, '')), ''), 'Cancelled by staff'),
      extensions.gen_random_uuid()
    );
  end if;

  if not (
    (v_order.status = 'pending_payment' and p_status in ('paid', 'processing'))
    or (v_order.status = 'paid' and p_status = 'processing')
    or (v_order.status = 'processing' and p_status = 'fulfilled')
    or (v_order.status = 'partially_fulfilled' and p_status = 'fulfilled')
  ) then
    raise exception using errcode = '55000', message = 'The order status transition is not allowed';
  end if;

  if p_status = 'paid'
    and not private.has_any_role(
      array['admin'::public.app_role, 'manager'::public.app_role]
    )
  then
    raise exception using
      errcode = '42501',
      message = 'A manager role is required to confirm payment manually';
  end if;

  if p_status = 'fulfilled' then
    for v_reservation in
      select *
      from public.inventory_reservations
      where order_id = p_order_id
        and status in ('active', 'partially_fulfilled')
      for update
    loop
      v_remaining := (
        v_reservation.quantity
        - v_reservation.released_quantity
        - v_reservation.fulfilled_quantity
      );
      if v_remaining > 0 then
        perform private.fulfill_reservation(
          v_reservation.id,
          v_remaining,
          extensions.gen_random_uuid()
        );
      end if;
    end loop;

    update public.payment_intents
    set status = 'paid'
    where order_id = p_order_id
      and provider = 'cash_on_delivery'
      and status = 'pending';
  elsif p_status = 'paid' then
    update public.payment_intents
    set status = 'paid'
    where order_id = p_order_id
      and status in ('created', 'pending', 'authorized');
  end if;

  update public.orders
  set status = p_status
  where id = p_order_id;

  insert into public.order_status_events (order_id, status, note, actor_id)
  values (
    p_order_id,
    p_status,
    nullif(btrim(coalesce(p_note, '')), ''),
    (select auth.uid())
  );

  return jsonb_build_object(
    'order_id', v_order.id,
    'order_number', v_order.order_number,
    'status', p_status,
    'idempotent', false
  );
end;
$$;

create or replace function public.update_order_status(
  order_id uuid,
  status public.order_status,
  note text
)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select private.update_order_status(order_id, status, note);
$$;

revoke all on function private.get_my_cart() from public, anon;
revoke all on function private.set_cart_item(text, numeric) from public, anon;
revoke all on function private.place_order(
  jsonb, text, text, text, jsonb, text, text, uuid
) from public, anon;
revoke all on function private.get_my_orders() from public, anon;
revoke all on function private.cancel_order(uuid, text, uuid) from public, anon;
revoke all on function private.get_staff_orders() from public, anon;
revoke all on function private.update_order_status(
  uuid, public.order_status, text
) from public, anon;

grant execute on function private.get_my_cart() to authenticated;
grant execute on function private.set_cart_item(text, numeric) to authenticated;
grant execute on function private.place_order(
  jsonb, text, text, text, jsonb, text, text, uuid
) to authenticated;
grant execute on function private.get_my_orders() to authenticated;
grant execute on function private.cancel_order(uuid, text, uuid) to authenticated;
grant execute on function private.get_staff_orders() to authenticated;
grant execute on function private.update_order_status(
  uuid, public.order_status, text
) to authenticated;

revoke all on function public.get_my_cart() from public, anon;
revoke all on function public.set_cart_item(text, numeric) from public, anon;
revoke all on function public.place_order(
  jsonb, text, text, text, jsonb, text, text, uuid
) from public, anon;
revoke all on function public.get_my_orders() from public, anon;
revoke all on function public.cancel_order(uuid, text, uuid) from public, anon;
revoke all on function public.get_staff_orders() from public, anon;
revoke all on function public.update_order_status(
  uuid, public.order_status, text
) from public, anon;

grant execute on function public.get_my_cart() to authenticated;
grant execute on function public.set_cart_item(text, numeric) to authenticated;
grant execute on function public.place_order(
  jsonb, text, text, text, jsonb, text, text, uuid
) to authenticated;
grant execute on function public.get_my_orders() to authenticated;
grant execute on function public.cancel_order(uuid, text, uuid) to authenticated;
grant execute on function public.get_staff_orders() to authenticated;
grant execute on function public.update_order_status(
  uuid, public.order_status, text
) to authenticated;

alter publication supabase_realtime add table
  public.shopping_carts,
  public.shopping_cart_items,
  public.payment_intents,
  public.order_status_events;

commit;
