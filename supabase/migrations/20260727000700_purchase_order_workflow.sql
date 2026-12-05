begin;

create table public.purchase_order_operations (
  id uuid primary key default extensions.gen_random_uuid(),
  purchase_order_id uuid references public.purchase_orders (id) on delete restrict,
  actor_id uuid not null references public.profiles (id) on delete restrict,
  operation_type text not null,
  request_hash text not null,
  status public.inventory_operation_status not null default 'processing',
  result jsonb,
  idempotency_key uuid not null unique,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

alter table public.purchase_order_operations enable row level security;

revoke all on public.purchase_order_operations from public, anon, authenticated;
grant select on public.purchase_order_operations to authenticated;

create policy purchase_order_operations_staff_read
on public.purchase_order_operations for select
to authenticated
using ((select private.is_staff()));

create or replace function private.prevent_completed_purchase_order_operation_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' or old.status = 'completed' then
    raise exception using
      errcode = '55000',
      message = 'Completed purchase-order operations are immutable';
  end if;
  return new;
end;
$$;

create trigger purchase_order_operations_are_immutable
before update or delete on public.purchase_order_operations
for each row execute function private.prevent_completed_purchase_order_operation_change();

drop policy if exists purchase_orders_manager_write on public.purchase_orders;
drop policy if exists purchase_order_items_manager_write on public.purchase_order_items;
revoke insert, update, delete on public.purchase_orders from authenticated;
revoke insert, update, delete on public.purchase_order_items from authenticated;

create or replace function private.create_purchase_order(
  p_supplier_id uuid,
  p_destination_location_id uuid,
  p_expected_at date,
  p_notes text,
  p_lines jsonb,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid := (select auth.uid());
  v_role public.app_role;
  v_request_hash text;
  v_inserted integer;
  v_operation public.purchase_order_operations%rowtype;
  v_purchase_order_id uuid;
  v_order_number text;
  v_subtotal numeric(14, 2);
  v_result jsonb;
begin
  select role
  into v_role
  from public.profiles
  where id = v_actor_id
    and is_active;

  if v_role not in ('admin', 'manager') then
    raise exception using
      errcode = '42501',
      message = 'An admin or manager role is required to create purchase orders';
  end if;

  if p_idempotency_key is null then
    raise exception using errcode = '22004', message = 'An idempotency key is required';
  end if;

  if not exists (
    select 1
    from public.suppliers
    where id = p_supplier_id
      and is_active
  ) then
    raise exception using errcode = '23503', message = 'The supplier is not active';
  end if;

  if not exists (
    select 1
    from public.inventory_locations
    where id = p_destination_location_id
      and is_active
  ) then
    raise exception using errcode = '23503', message = 'The destination location is not active';
  end if;

  if jsonb_typeof(p_lines) is distinct from 'array'
    or jsonb_array_length(p_lines) = 0
    or jsonb_array_length(p_lines) > 100
  then
    raise exception using
      errcode = '22023',
      message = 'A purchase order requires between 1 and 100 lines';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_lines) line
    where nullif(line ->> 'variant_id', '') is null
      or coalesce((line ->> 'quantity')::numeric, 0) <= 0
      or coalesce((line ->> 'unit_cost')::numeric, -1) < 0
  ) then
    raise exception using
      errcode = '22023',
      message = 'Every purchase-order line requires a variant, positive quantity, and non-negative unit cost';
  end if;

  if (
    select count(*)
    from jsonb_array_elements(p_lines)
  ) <> (
    select count(distinct (line ->> 'variant_id')::uuid)
    from jsonb_array_elements(p_lines) line
  ) then
    raise exception using
      errcode = '23505',
      message = 'A product variant can appear only once on a purchase order';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_lines) line
    left join public.product_variants variant
      on variant.id = (line ->> 'variant_id')::uuid
      and variant.status = 'active'
    where variant.id is null
  ) then
    raise exception using errcode = '23503', message = 'A purchase-order variant is not active';
  end if;

  v_request_hash := encode(
    extensions.digest(
      convert_to(
        jsonb_build_object(
          'supplier_id', p_supplier_id,
          'destination_location_id', p_destination_location_id,
          'expected_at', p_expected_at,
          'notes', nullif(btrim(coalesce(p_notes, '')), ''),
          'lines', p_lines
        )::text,
        'UTF8'
      ),
      'sha256'
    ),
    'hex'
  );

  insert into public.purchase_order_operations (
    actor_id,
    operation_type,
    request_hash,
    idempotency_key
  )
  values (
    v_actor_id,
    'create',
    v_request_hash,
    p_idempotency_key
  )
  on conflict (idempotency_key) do nothing;

  get diagnostics v_inserted = row_count;

  select *
  into v_operation
  from public.purchase_order_operations
  where idempotency_key = p_idempotency_key
  for update;

  if v_operation.request_hash <> v_request_hash then
    raise exception using
      errcode = '23505',
      message = 'The idempotency key was already used for a different purchase-order request';
  end if;

  if v_inserted = 0 then
    if v_operation.status <> 'completed' or v_operation.result is null then
      raise exception using
        errcode = '40001',
        message = 'The matching purchase-order operation is still processing';
    end if;
    return v_operation.result || jsonb_build_object('idempotent', true);
  end if;

  select round(sum(
    (line ->> 'quantity')::numeric * (line ->> 'unit_cost')::numeric
  ), 2)
  into v_subtotal
  from jsonb_array_elements(p_lines) line;

  v_order_number :=
    'PO-' || to_char(current_date, 'YYYYMMDD') || '-' ||
    upper(substr(replace(p_idempotency_key::text, '-', ''), 1, 8));

  insert into public.purchase_orders (
    order_number,
    supplier_id,
    destination_location_id,
    status,
    expected_at,
    subtotal,
    notes,
    created_by
  )
  values (
    v_order_number,
    p_supplier_id,
    p_destination_location_id,
    'draft',
    p_expected_at,
    v_subtotal,
    nullif(btrim(coalesce(p_notes, '')), ''),
    v_actor_id
  )
  returning id into v_purchase_order_id;

  insert into public.purchase_order_items (
    purchase_order_id,
    variant_id,
    quantity_ordered,
    unit_cost
  )
  select
    v_purchase_order_id,
    (line ->> 'variant_id')::uuid,
    (line ->> 'quantity')::numeric,
    (line ->> 'unit_cost')::numeric
  from jsonb_array_elements(p_lines) line;

  insert into public.audit_events (
    actor_id,
    event_type,
    entity_type,
    entity_id,
    new_data,
    metadata
  )
  values (
    v_actor_id,
    'purchase_order.created',
    'purchase_order',
    v_purchase_order_id,
    jsonb_build_object(
      'order_number', v_order_number,
      'supplier_id', p_supplier_id,
      'subtotal', v_subtotal,
      'line_count', jsonb_array_length(p_lines)
    ),
    jsonb_build_object('idempotency_key', p_idempotency_key)
  );

  v_result := jsonb_build_object(
    'purchase_order_id', v_purchase_order_id,
    'order_number', v_order_number,
    'status', 'draft',
    'subtotal', v_subtotal,
    'line_count', jsonb_array_length(p_lines),
    'idempotent', false
  );

  update public.purchase_order_operations
  set
    purchase_order_id = v_purchase_order_id,
    status = 'completed',
    result = v_result,
    completed_at = now()
  where id = v_operation.id;

  return v_result;
end;
$$;

create or replace function public.create_purchase_order(
  supplier_id uuid,
  destination_location_id uuid,
  expected_at date,
  notes text,
  lines jsonb,
  idempotency_key uuid
)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select private.create_purchase_order(
    supplier_id,
    destination_location_id,
    expected_at,
    notes,
    lines,
    idempotency_key
  );
$$;

create or replace function private.update_purchase_order_status(
  p_purchase_order_id uuid,
  p_status public.purchase_order_status,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid := (select auth.uid());
  v_role public.app_role;
  v_order public.purchase_orders%rowtype;
  v_item public.purchase_order_items%rowtype;
  v_operation public.purchase_order_operations%rowtype;
  v_request_hash text;
  v_inserted integer;
  v_remaining numeric(14, 3);
  v_line_hash text;
  v_line_key uuid;
  v_result jsonb;
begin
  select role
  into v_role
  from public.profiles
  where id = v_actor_id
    and is_active;

  if v_role not in ('admin', 'manager') then
    raise exception using
      errcode = '42501',
      message = 'An admin or manager role is required to update purchase orders';
  end if;

  if p_idempotency_key is null then
    raise exception using errcode = '22004', message = 'An idempotency key is required';
  end if;

  if p_status not in ('submitted', 'approved', 'cancelled') then
    raise exception using
      errcode = '22023',
      message = 'The requested purchase-order status is not supported by this workflow';
  end if;

  v_request_hash := encode(
    extensions.digest(
      convert_to(
        jsonb_build_object(
          'purchase_order_id', p_purchase_order_id,
          'status', p_status
        )::text,
        'UTF8'
      ),
      'sha256'
    ),
    'hex'
  );

  insert into public.purchase_order_operations (
    purchase_order_id,
    actor_id,
    operation_type,
    request_hash,
    idempotency_key
  )
  values (
    p_purchase_order_id,
    v_actor_id,
    'status:' || p_status::text,
    v_request_hash,
    p_idempotency_key
  )
  on conflict (idempotency_key) do nothing;

  get diagnostics v_inserted = row_count;

  select *
  into v_operation
  from public.purchase_order_operations
  where idempotency_key = p_idempotency_key
  for update;

  if v_operation.request_hash <> v_request_hash then
    raise exception using
      errcode = '23505',
      message = 'The idempotency key was already used for a different purchase-order request';
  end if;

  if v_inserted = 0 then
    if v_operation.status <> 'completed' or v_operation.result is null then
      raise exception using
        errcode = '40001',
        message = 'The matching purchase-order operation is still processing';
    end if;
    return v_operation.result || jsonb_build_object('idempotent', true);
  end if;

  select *
  into v_order
  from public.purchase_orders
  where id = p_purchase_order_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'The purchase order was not found';
  end if;

  if not (
    (v_order.status = 'draft' and p_status in ('submitted', 'cancelled'))
    or (v_order.status = 'submitted' and p_status in ('approved', 'cancelled'))
    or (v_order.status in ('approved', 'partially_received') and p_status = 'cancelled')
  ) then
    raise exception using
      errcode = '55000',
      message = format(
        'Purchase order cannot move from %s to %s',
        v_order.status,
        p_status
      );
  end if;

  if p_status = 'approved' then
    for v_item in
      select *
      from public.purchase_order_items
      where purchase_order_id = v_order.id
      order by id
      for update
    loop
      v_remaining := v_item.quantity_ordered - v_item.quantity_received;
      if v_remaining > 0 then
        v_line_hash := md5(p_idempotency_key::text || ':' || v_item.id::text);
        v_line_key := (
          substr(v_line_hash, 1, 8) || '-' ||
          substr(v_line_hash, 9, 4) || '-' ||
          substr(v_line_hash, 13, 4) || '-' ||
          substr(v_line_hash, 17, 4) || '-' ||
          substr(v_line_hash, 21, 12)
        )::uuid;

        perform private.apply_inventory_change(
          v_item.variant_id,
          v_order.destination_location_id,
          'transfer_in',
          v_remaining,
          0,
          0,
          0,
          v_remaining,
          'purchase_order',
          v_order.id,
          'Purchase order approved; stock is now in transit',
          v_line_key,
          false
        );
      end if;
    end loop;
  elsif p_status = 'cancelled'
    and v_order.status in ('approved', 'partially_received')
  then
    for v_item in
      select *
      from public.purchase_order_items
      where purchase_order_id = v_order.id
      order by id
      for update
    loop
      v_remaining := v_item.quantity_ordered - v_item.quantity_received;
      if v_remaining > 0 then
        v_line_hash := md5(p_idempotency_key::text || ':' || v_item.id::text);
        v_line_key := (
          substr(v_line_hash, 1, 8) || '-' ||
          substr(v_line_hash, 9, 4) || '-' ||
          substr(v_line_hash, 13, 4) || '-' ||
          substr(v_line_hash, 17, 4) || '-' ||
          substr(v_line_hash, 21, 12)
        )::uuid;

        perform private.apply_inventory_change(
          v_item.variant_id,
          v_order.destination_location_id,
          'transfer_out',
          -v_remaining,
          0,
          0,
          0,
          -v_remaining,
          'purchase_order',
          v_order.id,
          'Purchase order cancelled; incoming stock removed',
          v_line_key,
          false
        );
      end if;
    end loop;
  end if;

  update public.purchase_orders
  set
    status = p_status,
    approved_by = case when p_status = 'approved' then v_actor_id else approved_by end,
    approved_at = case when p_status = 'approved' then now() else approved_at end
  where id = v_order.id;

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
    'purchase_order.status_changed',
    'purchase_order',
    v_order.id,
    jsonb_build_object('status', v_order.status),
    jsonb_build_object('status', p_status),
    jsonb_build_object('idempotency_key', p_idempotency_key)
  );

  v_result := jsonb_build_object(
    'purchase_order_id', v_order.id,
    'order_number', v_order.order_number,
    'previous_status', v_order.status,
    'status', p_status,
    'idempotent', false
  );

  update public.purchase_order_operations
  set
    status = 'completed',
    result = v_result,
    completed_at = now()
  where id = v_operation.id;

  return v_result;
end;
$$;

create or replace function public.update_purchase_order_status(
  purchase_order_id uuid,
  status public.purchase_order_status,
  idempotency_key uuid
)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select private.update_purchase_order_status(
    purchase_order_id,
    status,
    idempotency_key
  );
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

  if v_item.purchase_order_status not in ('approved', 'partially_received') then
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
    -p_quantity,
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

revoke all on function private.create_purchase_order(
  uuid, uuid, date, text, jsonb, uuid
) from public, anon;
revoke all on function private.update_purchase_order_status(
  uuid, public.purchase_order_status, uuid
) from public, anon;
revoke all on function public.create_purchase_order(
  uuid, uuid, date, text, jsonb, uuid
) from public, anon;
revoke all on function public.update_purchase_order_status(
  uuid, public.purchase_order_status, uuid
) from public, anon;

grant usage on schema private to authenticated;
grant execute on function private.create_purchase_order(
  uuid, uuid, date, text, jsonb, uuid
) to authenticated;
grant execute on function private.update_purchase_order_status(
  uuid, public.purchase_order_status, uuid
) to authenticated;
grant execute on function public.create_purchase_order(
  uuid, uuid, date, text, jsonb, uuid
) to authenticated;
grant execute on function public.update_purchase_order_status(
  uuid, public.purchase_order_status, uuid
) to authenticated;

commit;
