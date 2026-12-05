-- Purchase orders for products that are not (yet) on sale.
--
-- Confirming PO-20260905-8C739482 failed with "The product variant is not
-- active": both of its lines were archived products, and approval records
-- the incoming stock through apply_inventory_change, whose guard refused any
-- movement for a retired product. Raising the order had only checked the
-- variant, so the draft saved and then could not be confirmed. The same wall
-- stood in front of a brand-new draft product -- the ordinary case of
-- ordering a line the shop has never stocked.
--
-- Now a purchase order can be raised, confirmed, and received for a product
-- at any status. Receiving is the step that puts it on sale: the delivery
-- activates the variant and its product, so it appears on the storefront
-- without a separate publish step. Adjustments and fresh customer
-- reservations on a retired product are refused exactly as before.
--
-- Every function below is rewritten from its installed body (md5 of prosrc
-- checked against the migration it came from), with only the guard and the
-- activation step changed.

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
    where variant.id is null
  ) then
    raise exception using errcode = '23503', message = 'A purchase-order variant does not exist';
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

create or replace function private.update_purchase_order(
  p_purchase_order_id uuid,
  p_supplier_id uuid,
  p_expected_at date,
  p_notes text,
  p_lines jsonb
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
  v_subtotal numeric(14, 2);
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

  select *
  into v_order
  from public.purchase_orders
  where id = p_purchase_order_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'The purchase order was not found';
  end if;

  if v_order.status <> 'draft' then
    raise exception using
      errcode = '55000',
      message = 'Only a draft purchase order can be edited';
  end if;

  if not exists (
    select 1
    from public.suppliers
    where id = p_supplier_id
      and is_active
  ) then
    raise exception using errcode = '23503', message = 'The supplier is not active';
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
    where variant.id is null
  ) then
    raise exception using errcode = '23503', message = 'A purchase-order variant does not exist';
  end if;

  select round(sum(
    (line ->> 'quantity')::numeric * (line ->> 'unit_cost')::numeric
  ), 2)
  into v_subtotal
  from jsonb_array_elements(p_lines) line;

  delete from public.purchase_order_items
  where purchase_order_id = v_order.id;

  insert into public.purchase_order_items (
    purchase_order_id,
    variant_id,
    quantity_ordered,
    unit_cost
  )
  select
    v_order.id,
    (line ->> 'variant_id')::uuid,
    (line ->> 'quantity')::numeric,
    (line ->> 'unit_cost')::numeric
  from jsonb_array_elements(p_lines) line;

  update public.purchase_orders
  set
    supplier_id = p_supplier_id,
    expected_at = p_expected_at,
    subtotal = v_subtotal,
    notes = nullif(btrim(coalesce(p_notes, '')), '')
  where id = v_order.id;

  insert into public.audit_events (
    actor_id,
    event_type,
    entity_type,
    entity_id,
    previous_data,
    new_data
  )
  values (
    v_actor_id,
    'purchase_order.draft_edited',
    'purchase_order',
    v_order.id,
    jsonb_build_object('subtotal', v_order.subtotal, 'supplier_id', v_order.supplier_id),
    jsonb_build_object(
      'subtotal', v_subtotal,
      'supplier_id', p_supplier_id,
      'line_count', jsonb_array_length(p_lines)
    )
  );

  return jsonb_build_object(
    'purchase_order_id', v_order.id,
    'order_number', v_order.order_number,
    'status', 'draft',
    'subtotal', v_subtotal,
    'line_count', jsonb_array_length(p_lines)
  );
end;
$$;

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
set search_path to ''
as $function$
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

  -- A retired product takes no new sale. An order that already holds it may
  -- still be cancelled, deleted, fulfilled, or returned, otherwise its
  -- reservation is stuck for good. A purchase order may move its stock at
  -- any status -- in transit on approval, back out on cancel, onto the shelf
  -- on receipt -- because receiving is what puts a product on sale (see
  -- receive_purchase_order_item). Adjustments and fresh reservations on a
  -- retired product are still refused.
  if not exists (
    select 1
    from public.product_variants v
    join public.products p on p.id = v.product_id
    where v.id = p_variant_id
      and v.status = 'active'
      and p.status = 'active'
  )
  and not (
    p_reference_type = 'order'
    and p_movement_type <> 'reservation'
    and exists (
      select 1
      from public.order_items oi
      where oi.order_id = p_reference_id
        and oi.variant_id = p_variant_id
    )
  )
  and not (
    p_reference_type = 'purchase_order'
    and exists (
      select 1
      from public.purchase_order_items poi
      where poi.purchase_order_id = p_reference_id
        and poi.variant_id = p_variant_id
    )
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
$function$;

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
  v_product_id uuid;
  v_previous_product_status public.product_status;
  v_previous_variant_status public.product_status;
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

  -- Stock that has physically arrived is stock the shop means to sell: a
  -- draft or archived product goes live on the storefront the moment its
  -- delivery is received, so a new line ordered on a PO needs no separate
  -- "publish" step and cannot sit in the back room invisible to shoppers.
  select v.product_id, v.status, p.status
  into v_product_id, v_previous_variant_status, v_previous_product_status
  from public.product_variants v
  join public.products p on p.id = v.product_id
  where v.id = v_item.variant_id;

  if v_previous_variant_status <> 'active' then
    update public.product_variants
    set status = 'active',
        updated_at = now()
    where id = v_item.variant_id;
  end if;

  if v_previous_product_status <> 'active' then
    update public.products
    set status = 'active',
        updated_at = now()
    where id = v_product_id;
  end if;

  if v_previous_variant_status <> 'active'
    or v_previous_product_status <> 'active'
  then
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
      (select auth.uid()),
      'product.activated_by_receipt',
      'product',
      v_product_id,
      jsonb_build_object(
        'product_status', v_previous_product_status,
        'variant_status', v_previous_variant_status
      ),
      jsonb_build_object('product_status', 'active', 'variant_status', 'active'),
      jsonb_build_object(
        'purchase_order_id', v_item.po_id,
        'variant_id', v_item.variant_id,
        'receipt_id', v_receipt_id
      )
    );
  end if;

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
