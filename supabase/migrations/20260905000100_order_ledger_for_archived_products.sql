-- An order placed while a product was on sale could not be finished once the
-- product was archived: every stock movement for it -- releasing the
-- reservation on cancel or delete, converting it to a sale on fulfilment,
-- taking it back on a return -- was refused with "The product variant is not
-- active". Four orders for since-archived products sat undeletable in the
-- portal, and the MCP delete_order tool refused them the same way.
--
-- The guard now lets a movement through for an inactive variant or product
-- when it belongs to an order that already holds that variant and is not a
-- new reservation. Anything that would put a retired product back on sale --
-- a fresh reservation, a receipt, an adjustment -- is refused as before. The
-- staff sale functions check product status on their own, so a new sale of
-- an archived product is still refused before it reaches the ledger.
--
-- Rewritten from the installed body (pg_get_functiondef), not from the
-- original migration, so nothing applied since is lost.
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

  -- A retired product takes no new stock and no new sale. An order that
  -- already holds it may still be cancelled, deleted, fulfilled, or returned,
  -- otherwise its reservation is stuck for good.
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
