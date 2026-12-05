begin;

create or replace function private.current_app_role()
returns public.app_role
language sql
stable
security definer
set search_path = ''
as $$
  select p.role
  from public.profiles p
  where p.id = (select auth.uid())
    and p.is_active
$$;

create or replace function private.has_any_role(allowed_roles public.app_role[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select private.current_app_role()) = any(allowed_roles), false)
$$;

create or replace function private.is_staff()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role, 'staff'::public.app_role]
  )
$$;

create or replace function private.prevent_immutable_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception using
    errcode = '55000',
    message = format('%I is immutable; create a reversing record instead', tg_table_name);
end;
$$;

create trigger stock_movements_are_immutable
  before update or delete on public.stock_movements
  for each row execute function private.prevent_immutable_change();

create trigger audit_events_are_immutable
  before update or delete on public.audit_events
  for each row execute function private.prevent_immutable_change();

create or replace function private.apply_inventory_change(
  p_variant_id uuid,
  p_location_id uuid,
  p_movement_type public.stock_movement_type,
  p_quantity numeric,
  p_on_hand_delta numeric,
  p_reserved_delta numeric,
  p_damaged_delta numeric,
  p_in_transit_delta numeric,
  p_reference_type text,
  p_reference_id uuid,
  p_note text,
  p_idempotency_key uuid,
  p_allow_negative_available boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid := (select auth.uid());
  v_actor_role public.app_role;
  v_request_hash text;
  v_inserted integer;
  v_operation public.inventory_operations%rowtype;
  v_balance public.inventory_balances%rowtype;
  v_movement_id uuid;
  v_new_on_hand numeric(14, 3);
  v_new_reserved numeric(14, 3);
  v_new_damaged numeric(14, 3);
  v_new_in_transit numeric(14, 3);
  v_previous_available numeric(14, 3);
  v_new_available numeric(14, 3);
  v_result jsonb;
begin
  if v_actor_id is null then
    raise exception using errcode = '42501', message = 'Authentication is required';
  end if;

  select p.role
  into v_actor_role
  from public.profiles p
  where p.id = v_actor_id
    and p.is_active;

  if v_actor_role is null then
    raise exception using errcode = '42501', message = 'The user is not an active Adhel Mart member';
  end if;

  if p_idempotency_key is null then
    raise exception using errcode = '22004', message = 'An idempotency key is required';
  end if;

  if p_quantity = 0
    or (
      coalesce(p_on_hand_delta, 0) = 0
      and coalesce(p_reserved_delta, 0) = 0
      and coalesce(p_damaged_delta, 0) = 0
      and coalesce(p_in_transit_delta, 0) = 0
    )
  then
    raise exception using errcode = '22023', message = 'The inventory change must have a non-zero quantity';
  end if;

  if btrim(coalesce(p_reference_type, '')) = '' then
    raise exception using errcode = '22023', message = 'A reference type is required';
  end if;

  if p_allow_negative_available and v_actor_role <> 'admin' then
    raise exception using errcode = '42501', message = 'Only an administrator can override available stock';
  end if;

  if p_allow_negative_available and btrim(coalesce(p_note, '')) = '' then
    raise exception using errcode = '22023', message = 'A reason is required for a negative-stock override';
  end if;

  if not exists (
    select 1
    from public.product_variants v
    join public.products p on p.id = v.product_id
    where v.id = p_variant_id
      and v.status = 'active'
      and p.status = 'active'
  ) then
    raise exception using errcode = '23503', message = 'The product variant is not active';
  end if;

  if not exists (
    select 1
    from public.inventory_locations l
    where l.id = p_location_id
      and l.is_active
  ) then
    raise exception using errcode = '23503', message = 'The inventory location is not active';
  end if;

  v_request_hash := encode(
    extensions.digest(
      convert_to(
        jsonb_build_object(
          'variant_id', p_variant_id,
          'location_id', p_location_id,
          'movement_type', p_movement_type,
          'quantity', p_quantity,
          'on_hand_delta', coalesce(p_on_hand_delta, 0),
          'reserved_delta', coalesce(p_reserved_delta, 0),
          'damaged_delta', coalesce(p_damaged_delta, 0),
          'in_transit_delta', coalesce(p_in_transit_delta, 0),
          'reference_type', p_reference_type,
          'reference_id', p_reference_id,
          'note', p_note,
          'allow_negative_available', p_allow_negative_available
        )::text,
        'UTF8'
      ),
      'sha256'
    ),
    'hex'
  );

  insert into public.inventory_operations (
    idempotency_key,
    actor_id,
    operation_type,
    request_hash
  )
  values (
    p_idempotency_key,
    v_actor_id,
    p_movement_type::text,
    v_request_hash
  )
  on conflict (idempotency_key) do nothing;

  get diagnostics v_inserted = row_count;

  select *
  into v_operation
  from public.inventory_operations
  where idempotency_key = p_idempotency_key
  for update;

  if v_operation.request_hash <> v_request_hash then
    raise exception using
      errcode = '23505',
      message = 'The idempotency key was already used for a different inventory request';
  end if;

  if v_inserted = 0 then
    if v_operation.status <> 'completed' or v_operation.result is null then
      raise exception using
        errcode = '40001',
        message = 'The matching inventory operation is still processing';
    end if;

    return v_operation.result || jsonb_build_object('idempotent', true);
  end if;

  insert into public.inventory_balances (variant_id, location_id)
  values (p_variant_id, p_location_id)
  on conflict (variant_id, location_id) do nothing;

  select *
  into v_balance
  from public.inventory_balances
  where variant_id = p_variant_id
    and location_id = p_location_id
  for update;

  v_previous_available := v_balance.on_hand - v_balance.reserved - v_balance.damaged;
  v_new_on_hand := v_balance.on_hand + coalesce(p_on_hand_delta, 0);
  v_new_reserved := v_balance.reserved + coalesce(p_reserved_delta, 0);
  v_new_damaged := v_balance.damaged + coalesce(p_damaged_delta, 0);
  v_new_in_transit := v_balance.in_transit + coalesce(p_in_transit_delta, 0);
  v_new_available := v_new_on_hand - v_new_reserved - v_new_damaged;

  if v_new_on_hand < 0 then
    raise exception using errcode = '23514', message = 'On-hand stock cannot be negative';
  end if;
  if v_new_reserved < 0 then
    raise exception using errcode = '23514', message = 'Reserved stock cannot be negative';
  end if;
  if v_new_damaged < 0 then
    raise exception using errcode = '23514', message = 'Damaged stock cannot be negative';
  end if;
  if v_new_in_transit < 0 then
    raise exception using errcode = '23514', message = 'In-transit stock cannot be negative';
  end if;
  if v_new_available < 0 and not p_allow_negative_available then
    raise exception using
      errcode = '23514',
      message = format(
        'Insufficient available stock: requested change would produce %s',
        v_new_available
      );
  end if;

  update public.inventory_balances
  set
    on_hand = v_new_on_hand,
    reserved = v_new_reserved,
    damaged = v_new_damaged,
    in_transit = v_new_in_transit,
    version = version + 1,
    updated_at = now()
  where id = v_balance.id;

  insert into public.stock_movements (
    operation_id,
    variant_id,
    location_id,
    movement_type,
    quantity,
    on_hand_delta,
    reserved_delta,
    damaged_delta,
    in_transit_delta,
    previous_on_hand,
    new_on_hand,
    previous_reserved,
    new_reserved,
    previous_damaged,
    new_damaged,
    previous_in_transit,
    new_in_transit,
    previous_available,
    new_available,
    actor_id,
    reference_type,
    reference_id,
    note,
    idempotency_key
  )
  values (
    v_operation.id,
    p_variant_id,
    p_location_id,
    p_movement_type,
    p_quantity,
    coalesce(p_on_hand_delta, 0),
    coalesce(p_reserved_delta, 0),
    coalesce(p_damaged_delta, 0),
    coalesce(p_in_transit_delta, 0),
    v_balance.on_hand,
    v_new_on_hand,
    v_balance.reserved,
    v_new_reserved,
    v_balance.damaged,
    v_new_damaged,
    v_balance.in_transit,
    v_new_in_transit,
    v_previous_available,
    v_new_available,
    v_actor_id,
    p_reference_type,
    p_reference_id,
    nullif(btrim(coalesce(p_note, '')), ''),
    p_idempotency_key
  )
  returning id into v_movement_id;

  v_result := jsonb_build_object(
    'operation_id', v_operation.id,
    'movement_id', v_movement_id,
    'variant_id', p_variant_id,
    'location_id', p_location_id,
    'previous_on_hand', v_balance.on_hand,
    'new_on_hand', v_new_on_hand,
    'previous_reserved', v_balance.reserved,
    'new_reserved', v_new_reserved,
    'previous_damaged', v_balance.damaged,
    'new_damaged', v_new_damaged,
    'previous_in_transit', v_balance.in_transit,
    'new_in_transit', v_new_in_transit,
    'previous_available', v_previous_available,
    'new_available', v_new_available,
    'idempotent', false
  );

  update public.inventory_operations
  set
    status = 'completed',
    result = v_result,
    completed_at = now()
  where id = v_operation.id;

  return v_result;
end;
$$;

create or replace function private.adjust_inventory(
  p_variant_id uuid,
  p_location_id uuid,
  p_quantity_delta numeric,
  p_reference_id uuid,
  p_reason text,
  p_idempotency_key uuid,
  p_allow_negative_available boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ) then
    raise exception using errcode = '42501', message = 'A manager role is required';
  end if;

  if p_quantity_delta = 0 then
    raise exception using errcode = '22023', message = 'Adjustment quantity cannot be zero';
  end if;

  if btrim(coalesce(p_reason, '')) = '' then
    raise exception using errcode = '22023', message = 'An adjustment reason is required';
  end if;

  return private.apply_inventory_change(
    p_variant_id,
    p_location_id,
    case
      when p_quantity_delta > 0 then 'adjustment_in'::public.stock_movement_type
      else 'adjustment_out'::public.stock_movement_type
    end,
    p_quantity_delta,
    p_quantity_delta,
    0,
    0,
    0,
    'inventory_adjustment',
    p_reference_id,
    p_reason,
    p_idempotency_key,
    p_allow_negative_available
  );
end;
$$;

create or replace function private.receive_stock(
  p_variant_id uuid,
  p_location_id uuid,
  p_quantity numeric,
  p_reference_type text,
  p_reference_id uuid,
  p_note text,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_staff() then
    raise exception using errcode = '42501', message = 'A staff role is required';
  end if;

  if p_quantity <= 0 then
    raise exception using errcode = '22023', message = 'Received quantity must be positive';
  end if;

  return private.apply_inventory_change(
    p_variant_id,
    p_location_id,
    'receipt',
    p_quantity,
    p_quantity,
    0,
    0,
    0,
    coalesce(nullif(btrim(p_reference_type), ''), 'stock_receipt'),
    p_reference_id,
    p_note,
    p_idempotency_key,
    false
  );
end;
$$;

create or replace function private.receive_purchase_order_item(
  p_purchase_order_item_id uuid,
  p_quantity numeric,
  p_note text,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item record;
  v_result jsonb;
  v_receipt_id uuid;
  v_all_received boolean;
  v_previous_on_hand numeric;
begin
  if not private.is_staff() then
    raise exception using errcode = '42501', message = 'A staff role is required';
  end if;

  if p_quantity <= 0 then
    raise exception using errcode = '22023', message = 'Received quantity must be positive';
  end if;

  select
    poi.*,
    po.status as purchase_order_status,
    po.destination_location_id,
    po.id as po_id
  into v_item
  from public.purchase_order_items poi
  join public.purchase_orders po on po.id = poi.purchase_order_id
  where poi.id = p_purchase_order_item_id
  for update of poi, po;

  if not found then
    raise exception using errcode = 'P0002', message = 'Purchase-order item was not found';
  end if;

  if v_item.purchase_order_status not in (
    'approved',
    'partially_received'
  ) then
    raise exception using
      errcode = '55000',
      message = 'The purchase order is not approved for receiving';
  end if;

  if v_item.quantity_received + p_quantity > v_item.quantity_ordered then
    raise exception using errcode = '23514', message = 'The receipt exceeds the ordered quantity';
  end if;

  v_result := private.apply_inventory_change(
    v_item.variant_id,
    v_item.destination_location_id,
    'receipt',
    p_quantity,
    p_quantity,
    0,
    0,
    0,
    'purchase_order',
    v_item.po_id,
    p_note,
    p_idempotency_key,
    false
  );

  if (v_result ->> 'idempotent')::boolean then
    return v_result;
  end if;

  v_previous_on_hand := (v_result ->> 'previous_on_hand')::numeric;

  insert into public.purchase_order_receipts (
    receipt_number,
    purchase_order_id,
    location_id,
    received_by,
    notes
  )
  values (
    'RCV-' || upper(substr(replace(p_idempotency_key::text, '-', ''), 1, 12)),
    v_item.po_id,
    v_item.destination_location_id,
    (select auth.uid()),
    nullif(btrim(coalesce(p_note, '')), '')
  )
  returning id into v_receipt_id;

  insert into public.purchase_order_receipt_items (
    receipt_id,
    purchase_order_item_id,
    stock_movement_id,
    quantity_received,
    unit_cost
  )
  values (
    v_receipt_id,
    p_purchase_order_item_id,
    (v_result ->> 'movement_id')::uuid,
    p_quantity,
    v_item.unit_cost
  );

  update public.purchase_order_items
  set quantity_received = quantity_received + p_quantity
  where id = p_purchase_order_item_id;

  update public.product_variants
  set weighted_average_cost = case
    when v_previous_on_hand + p_quantity = 0 then v_item.unit_cost
    else round(
      (
        weighted_average_cost * v_previous_on_hand
        + v_item.unit_cost * p_quantity
      ) / (v_previous_on_hand + p_quantity),
      4
    )
  end
  where id = v_item.variant_id;

  select bool_and(quantity_received = quantity_ordered)
  into v_all_received
  from public.purchase_order_items
  where purchase_order_id = v_item.po_id;

  update public.purchase_orders
  set status = case
    when v_all_received then 'received'::public.purchase_order_status
    else 'partially_received'::public.purchase_order_status
  end
  where id = v_item.po_id;

  v_result := v_result || jsonb_build_object('receipt_id', v_receipt_id);

  update public.inventory_operations
  set result = v_result
  where id = (v_result ->> 'operation_id')::uuid;

  return v_result;
end;
$$;

create or replace function private.reserve_order_item(
  p_order_item_id uuid,
  p_location_id uuid,
  p_quantity numeric,
  p_expires_at timestamptz,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item record;
  v_result jsonb;
begin
  if p_quantity <= 0 then
    raise exception using errcode = '22023', message = 'Reservation quantity must be positive';
  end if;

  select
    oi.*,
    o.status as order_status,
    o.customer_id,
    c.user_id as customer_user_id
  into v_item
  from public.order_items oi
  join public.orders o on o.id = oi.order_id
  join public.customers c on c.id = o.customer_id
  where oi.id = p_order_item_id
  for update of oi, o;

  if not found then
    raise exception using errcode = 'P0002', message = 'Order item was not found';
  end if;

  if not private.is_staff() and v_item.customer_user_id <> (select auth.uid()) then
    raise exception using errcode = '42501', message = 'The order does not belong to the current user';
  end if;

  if v_item.order_status not in ('draft', 'pending_payment', 'paid') then
    raise exception using errcode = '55000', message = 'The order cannot reserve inventory in its current state';
  end if;

  if v_item.reserved_quantity + v_item.fulfilled_quantity + p_quantity > v_item.quantity then
    raise exception using errcode = '23514', message = 'Reservation exceeds the unallocated order quantity';
  end if;

  v_result := private.apply_inventory_change(
    v_item.variant_id,
    p_location_id,
    'reservation',
    p_quantity,
    0,
    p_quantity,
    0,
    0,
    'order',
    v_item.order_id,
    'Inventory reserved for order',
    p_idempotency_key,
    false
  );

  if (v_result ->> 'idempotent')::boolean then
    return v_result;
  end if;

  insert into public.inventory_reservations (
    order_id,
    order_item_id,
    variant_id,
    location_id,
    quantity,
    expires_at
  )
  values (
    v_item.order_id,
    p_order_item_id,
    v_item.variant_id,
    p_location_id,
    p_quantity,
    p_expires_at
  )
  on conflict (order_item_id, location_id)
  do update set
    quantity = public.inventory_reservations.quantity + excluded.quantity,
    expires_at = greatest(public.inventory_reservations.expires_at, excluded.expires_at),
    status = 'active';

  update public.order_items
  set reserved_quantity = reserved_quantity + p_quantity
  where id = p_order_item_id;

  return v_result;
end;
$$;

create or replace function private.release_reservation(
  p_reservation_id uuid,
  p_quantity numeric,
  p_reason text,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reservation record;
  v_remaining numeric;
  v_result jsonb;
begin
  if p_quantity <= 0 then
    raise exception using errcode = '22023', message = 'Release quantity must be positive';
  end if;

  select
    r.*,
    c.user_id as customer_user_id
  into v_reservation
  from public.inventory_reservations r
  join public.orders o on o.id = r.order_id
  join public.customers c on c.id = o.customer_id
  where r.id = p_reservation_id
  for update of r;

  if not found then
    raise exception using errcode = 'P0002', message = 'Reservation was not found';
  end if;

  if not private.is_staff() and v_reservation.customer_user_id <> (select auth.uid()) then
    raise exception using errcode = '42501', message = 'The reservation does not belong to the current user';
  end if;

  v_remaining := (
    v_reservation.quantity
    - v_reservation.released_quantity
    - v_reservation.fulfilled_quantity
  );

  if p_quantity > v_remaining then
    raise exception using errcode = '23514', message = 'Release exceeds the active reservation quantity';
  end if;

  v_result := private.apply_inventory_change(
    v_reservation.variant_id,
    v_reservation.location_id,
    'reservation_release',
    -p_quantity,
    0,
    -p_quantity,
    0,
    0,
    'order',
    v_reservation.order_id,
    coalesce(nullif(btrim(p_reason), ''), 'Reservation released'),
    p_idempotency_key,
    false
  );

  if (v_result ->> 'idempotent')::boolean then
    return v_result;
  end if;

  update public.inventory_reservations
  set
    released_quantity = released_quantity + p_quantity,
    status = case
      when released_quantity + p_quantity + fulfilled_quantity = quantity
        then 'released'::public.reservation_status
      else status
    end
  where id = p_reservation_id;

  update public.order_items
  set reserved_quantity = reserved_quantity - p_quantity
  where id = v_reservation.order_item_id;

  return v_result;
end;
$$;

create or replace function private.fulfill_reservation(
  p_reservation_id uuid,
  p_quantity numeric,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reservation public.inventory_reservations%rowtype;
  v_remaining numeric;
  v_result jsonb;
begin
  if not private.is_staff() then
    raise exception using errcode = '42501', message = 'A staff role is required';
  end if;

  if p_quantity <= 0 then
    raise exception using errcode = '22023', message = 'Fulfillment quantity must be positive';
  end if;

  select *
  into v_reservation
  from public.inventory_reservations
  where id = p_reservation_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'Reservation was not found';
  end if;

  v_remaining := (
    v_reservation.quantity
    - v_reservation.released_quantity
    - v_reservation.fulfilled_quantity
  );

  if p_quantity > v_remaining then
    raise exception using errcode = '23514', message = 'Fulfillment exceeds the active reservation quantity';
  end if;

  v_result := private.apply_inventory_change(
    v_reservation.variant_id,
    v_reservation.location_id,
    'fulfillment',
    -p_quantity,
    -p_quantity,
    -p_quantity,
    0,
    0,
    'order',
    v_reservation.order_id,
    'Order fulfilled',
    p_idempotency_key,
    false
  );

  if (v_result ->> 'idempotent')::boolean then
    return v_result;
  end if;

  update public.inventory_reservations
  set
    fulfilled_quantity = fulfilled_quantity + p_quantity,
    status = case
      when fulfilled_quantity + p_quantity + released_quantity = quantity
        then 'fulfilled'::public.reservation_status
      else 'partially_fulfilled'::public.reservation_status
    end
  where id = p_reservation_id;

  update public.order_items
  set
    reserved_quantity = reserved_quantity - p_quantity,
    fulfilled_quantity = fulfilled_quantity + p_quantity
  where id = v_reservation.order_item_id;

  return v_result;
end;
$$;

create or replace function private.record_damage(
  p_variant_id uuid,
  p_location_id uuid,
  p_quantity numeric,
  p_reference_id uuid,
  p_reason text,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_staff() then
    raise exception using errcode = '42501', message = 'A staff role is required';
  end if;
  if p_quantity <= 0 then
    raise exception using errcode = '22023', message = 'Damaged quantity must be positive';
  end if;
  if btrim(coalesce(p_reason, '')) = '' then
    raise exception using errcode = '22023', message = 'A damage reason is required';
  end if;

  return private.apply_inventory_change(
    p_variant_id,
    p_location_id,
    'damage',
    p_quantity,
    0,
    0,
    p_quantity,
    0,
    'damage_record',
    p_reference_id,
    p_reason,
    p_idempotency_key,
    false
  );
end;
$$;

create or replace function private.dispose_damaged_stock(
  p_variant_id uuid,
  p_location_id uuid,
  p_quantity numeric,
  p_reference_id uuid,
  p_reason text,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ) then
    raise exception using errcode = '42501', message = 'A manager role is required';
  end if;
  if p_quantity <= 0 then
    raise exception using errcode = '22023', message = 'Disposed quantity must be positive';
  end if;
  if btrim(coalesce(p_reason, '')) = '' then
    raise exception using errcode = '22023', message = 'A disposal reason is required';
  end if;

  return private.apply_inventory_change(
    p_variant_id,
    p_location_id,
    'damage_disposal',
    -p_quantity,
    -p_quantity,
    0,
    -p_quantity,
    0,
    'damage_disposal',
    p_reference_id,
    p_reason,
    p_idempotency_key,
    false
  );
end;
$$;

create or replace function private.set_user_role(
  p_user_id uuid,
  p_role public.app_role,
  p_is_active boolean default true
)
returns public.profiles
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_previous public.profiles%rowtype;
  v_updated public.profiles%rowtype;
begin
  if (select private.current_app_role()) <> 'admin' then
    raise exception using errcode = '42501', message = 'An administrator role is required';
  end if;

  select *
  into v_previous
  from public.profiles
  where id = p_user_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'The user profile was not found';
  end if;

  if p_user_id = (select auth.uid())
    and (p_role <> 'admin' or not p_is_active)
    and not exists (
      select 1
      from public.profiles
      where role = 'admin'
        and is_active
        and id <> p_user_id
    )
  then
    raise exception using errcode = '23514', message = 'The final active administrator cannot be removed';
  end if;

  update public.profiles
  set role = p_role, is_active = p_is_active
  where id = p_user_id
  returning * into v_updated;

  insert into public.audit_events (
    actor_id,
    event_type,
    entity_type,
    entity_id,
    previous_data,
    new_data
  )
  values (
    (select auth.uid()),
    'user_role_changed',
    'profile',
    p_user_id,
    to_jsonb(v_previous),
    to_jsonb(v_updated)
  );

  return v_updated;
end;
$$;

create or replace function public.adjust_inventory(
  variant_id uuid,
  location_id uuid,
  quantity_delta numeric,
  reference_id uuid,
  reason text,
  idempotency_key uuid,
  allow_negative_available boolean default false
)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select private.adjust_inventory(
    variant_id,
    location_id,
    quantity_delta,
    reference_id,
    reason,
    idempotency_key,
    allow_negative_available
  )
$$;

create or replace function public.receive_stock(
  variant_id uuid,
  location_id uuid,
  quantity numeric,
  reference_type text,
  reference_id uuid,
  note text,
  idempotency_key uuid
)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select private.receive_stock(
    variant_id,
    location_id,
    quantity,
    reference_type,
    reference_id,
    note,
    idempotency_key
  )
$$;

create or replace function public.receive_purchase_order_item(
  purchase_order_item_id uuid,
  quantity numeric,
  note text,
  idempotency_key uuid
)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select private.receive_purchase_order_item(
    purchase_order_item_id,
    quantity,
    note,
    idempotency_key
  )
$$;

create or replace function public.reserve_order_item(
  order_item_id uuid,
  location_id uuid,
  quantity numeric,
  expires_at timestamptz,
  idempotency_key uuid
)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select private.reserve_order_item(
    order_item_id,
    location_id,
    quantity,
    expires_at,
    idempotency_key
  )
$$;

create or replace function public.release_reservation(
  reservation_id uuid,
  quantity numeric,
  reason text,
  idempotency_key uuid
)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select private.release_reservation(
    reservation_id,
    quantity,
    reason,
    idempotency_key
  )
$$;

create or replace function public.fulfill_reservation(
  reservation_id uuid,
  quantity numeric,
  idempotency_key uuid
)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select private.fulfill_reservation(
    reservation_id,
    quantity,
    idempotency_key
  )
$$;

create or replace function public.record_damage(
  variant_id uuid,
  location_id uuid,
  quantity numeric,
  reference_id uuid,
  reason text,
  idempotency_key uuid
)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select private.record_damage(
    variant_id,
    location_id,
    quantity,
    reference_id,
    reason,
    idempotency_key
  )
$$;

create or replace function public.dispose_damaged_stock(
  variant_id uuid,
  location_id uuid,
  quantity numeric,
  reference_id uuid,
  reason text,
  idempotency_key uuid
)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select private.dispose_damaged_stock(
    variant_id,
    location_id,
    quantity,
    reference_id,
    reason,
    idempotency_key
  )
$$;

create or replace function public.set_user_role(
  user_id uuid,
  role public.app_role,
  is_active boolean default true
)
returns public.profiles
language sql
security invoker
set search_path = ''
as $$
  select private.set_user_role(user_id, role, is_active)
$$;

revoke all on function public.adjust_inventory(uuid, uuid, numeric, uuid, text, uuid, boolean) from public, anon;
revoke all on function public.receive_stock(uuid, uuid, numeric, text, uuid, text, uuid) from public, anon;
revoke all on function public.receive_purchase_order_item(uuid, numeric, text, uuid) from public, anon;
revoke all on function public.reserve_order_item(uuid, uuid, numeric, timestamptz, uuid) from public, anon;
revoke all on function public.release_reservation(uuid, numeric, text, uuid) from public, anon;
revoke all on function public.fulfill_reservation(uuid, numeric, uuid) from public, anon;
revoke all on function public.record_damage(uuid, uuid, numeric, uuid, text, uuid) from public, anon;
revoke all on function public.dispose_damaged_stock(uuid, uuid, numeric, uuid, text, uuid) from public, anon;
revoke all on function public.set_user_role(uuid, public.app_role, boolean) from public, anon;

grant usage on schema private to authenticated;
grant execute on function private.adjust_inventory(uuid, uuid, numeric, uuid, text, uuid, boolean) to authenticated;
grant execute on function private.receive_stock(uuid, uuid, numeric, text, uuid, text, uuid) to authenticated;
grant execute on function private.receive_purchase_order_item(uuid, numeric, text, uuid) to authenticated;
grant execute on function private.reserve_order_item(uuid, uuid, numeric, timestamptz, uuid) to authenticated;
grant execute on function private.release_reservation(uuid, numeric, text, uuid) to authenticated;
grant execute on function private.fulfill_reservation(uuid, numeric, uuid) to authenticated;
grant execute on function private.record_damage(uuid, uuid, numeric, uuid, text, uuid) to authenticated;
grant execute on function private.dispose_damaged_stock(uuid, uuid, numeric, uuid, text, uuid) to authenticated;
grant execute on function private.set_user_role(uuid, public.app_role, boolean) to authenticated;

grant execute on function public.adjust_inventory(uuid, uuid, numeric, uuid, text, uuid, boolean) to authenticated;
grant execute on function public.receive_stock(uuid, uuid, numeric, text, uuid, text, uuid) to authenticated;
grant execute on function public.receive_purchase_order_item(uuid, numeric, text, uuid) to authenticated;
grant execute on function public.reserve_order_item(uuid, uuid, numeric, timestamptz, uuid) to authenticated;
grant execute on function public.release_reservation(uuid, numeric, text, uuid) to authenticated;
grant execute on function public.fulfill_reservation(uuid, numeric, uuid) to authenticated;
grant execute on function public.record_damage(uuid, uuid, numeric, uuid, text, uuid) to authenticated;
grant execute on function public.dispose_damaged_stock(uuid, uuid, numeric, uuid, text, uuid) to authenticated;
grant execute on function public.set_user_role(uuid, public.app_role, boolean) to authenticated;

commit;
