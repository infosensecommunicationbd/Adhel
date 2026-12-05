begin;

create or replace function private.post_physical_count(
  p_variant_id uuid,
  p_location_id uuid,
  p_counted_quantity numeric,
  p_reference_id uuid,
  p_note text,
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
  v_balance public.inventory_balances%rowtype;
  v_count public.stock_counts%rowtype;
  v_count_item public.stock_count_items%rowtype;
  v_count_id uuid := coalesce(p_reference_id, p_idempotency_key);
  v_count_number text;
  v_difference numeric(14, 3);
  v_result jsonb;
begin
  select role
  into v_role
  from public.profiles
  where id = v_actor_id
    and is_active;

  if v_role not in ('admin', 'manager', 'staff') then
    raise exception using
      errcode = '42501',
      message = 'Only inventory staff can post a physical count';
  end if;

  if p_idempotency_key is null then
    raise exception using errcode = '22004', message = 'An idempotency key is required';
  end if;

  if p_counted_quantity < 0 then
    raise exception using
      errcode = '22023',
      message = 'Counted quantity cannot be negative';
  end if;

  select *
  into v_count
  from public.stock_counts
  where id = v_count_id
  for update;

  if found and v_count.status = 'posted' then
    select *
    into v_count_item
    from public.stock_count_items
    where stock_count_id = v_count.id
      and variant_id = p_variant_id;

    if not found
      or v_count.location_id <> p_location_id
      or v_count_item.counted_quantity <> p_counted_quantity
    then
      raise exception using
        errcode = '23505',
        message = 'The stock-count reference was already used for a different request';
    end if;

    select io.result
    into v_result
    from public.stock_movements sm
    join public.inventory_operations io on io.id = sm.operation_id
    where sm.id = v_count_item.stock_movement_id;

    return v_result || jsonb_build_object(
      'stock_count_id', v_count.id,
      'count_number', v_count.count_number,
      'idempotent', true
    );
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

  v_difference := p_counted_quantity - v_balance.on_hand;

  if v_difference = 0 then
    raise exception using
      errcode = '22023',
      message = 'The physical count matches the current on-hand quantity';
  end if;

  v_count_number := 'CNT-' || upper(replace(v_count_id::text, '-', ''));

  insert into public.stock_counts (
    id,
    count_number,
    location_id,
    status,
    scope,
    started_by,
    started_at
  )
  values (
    v_count_id,
    v_count_number,
    p_location_id,
    'in_progress',
    jsonb_build_object(
      'type', 'single_variant',
      'variant_id', p_variant_id,
      'note', coalesce(nullif(btrim(coalesce(p_note, '')), ''), 'Physical stock count')
    ),
    v_actor_id,
    now()
  )
  on conflict (id) do nothing;

  select *
  into v_count
  from public.stock_counts
  where id = v_count_id
  for update;

  if v_count.location_id <> p_location_id
    or v_count.status = 'cancelled'
    or coalesce(v_count.scope ->> 'variant_id', '') <> p_variant_id::text
  then
    raise exception using
      errcode = '23505',
      message = 'The stock-count reference was already used for a different request';
  end if;

  insert into public.stock_count_items (
    stock_count_id,
    variant_id,
    expected_quantity,
    counted_quantity,
    counted_by,
    counted_at
  )
  values (
    v_count.id,
    p_variant_id,
    v_balance.on_hand,
    p_counted_quantity,
    v_actor_id,
    now()
  )
  on conflict (stock_count_id, variant_id) do nothing;

  select *
  into v_count_item
  from public.stock_count_items
  where stock_count_id = v_count.id
    and variant_id = p_variant_id
  for update;

  if v_count_item.expected_quantity <> v_balance.on_hand
    or v_count_item.counted_quantity <> p_counted_quantity
  then
    raise exception using
      errcode = '23505',
      message = 'The stock-count reference was already used for a different request';
  end if;

  v_result := private.apply_inventory_change(
    p_variant_id,
    p_location_id,
    'count',
    v_difference,
    v_difference,
    0,
    0,
    0,
    'stock_count',
    v_count.id,
    coalesce(nullif(btrim(coalesce(p_note, '')), ''), 'Physical stock count'),
    p_idempotency_key,
    false
  );

  update public.stock_count_items
  set stock_movement_id = (v_result ->> 'movement_id')::uuid
  where id = v_count_item.id;

  update public.stock_counts
  set
    status = 'posted',
    submitted_by = v_actor_id,
    posted_by = v_actor_id,
    submitted_at = now(),
    posted_at = now()
  where id = v_count.id;

  return v_result || jsonb_build_object(
    'stock_count_id', v_count.id,
    'count_number', v_count.count_number
  );
end;
$$;

create or replace function public.post_physical_count(
  variant_id uuid,
  location_id uuid,
  counted_quantity numeric,
  reference_id uuid,
  note text,
  idempotency_key uuid
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select private.post_physical_count(
    variant_id,
    location_id,
    counted_quantity,
    reference_id,
    note,
    idempotency_key
  );
$$;

create or replace function private.inspect_return(
  p_variant_id uuid,
  p_location_id uuid,
  p_quantity numeric,
  p_disposition public.return_disposition,
  p_reference_id uuid,
  p_reason text,
  p_receipt_idempotency_key uuid,
  p_disposition_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid := (select auth.uid());
  v_role public.app_role;
  v_return public.returns%rowtype;
  v_return_item public.return_items%rowtype;
  v_return_id uuid := coalesce(p_reference_id, p_receipt_idempotency_key);
  v_return_number text;
  v_receipt jsonb;
  v_damage jsonb;
begin
  select role
  into v_role
  from public.profiles
  where id = v_actor_id
    and is_active;

  if v_role not in ('admin', 'manager', 'staff') then
    raise exception using
      errcode = '42501',
      message = 'Only inventory staff can inspect a return';
  end if;

  if p_receipt_idempotency_key is null or p_disposition_idempotency_key is null then
    raise exception using errcode = '22004', message = 'Return idempotency keys are required';
  end if;

  if p_quantity <= 0 then
    raise exception using
      errcode = '22023',
      message = 'Return quantity must be greater than zero';
  end if;

  if p_disposition not in ('restock', 'damaged') then
    raise exception using
      errcode = '22023',
      message = 'This workflow supports restock or damaged disposition';
  end if;

  select *
  into v_return
  from public.returns
  where id = v_return_id
  for update;

  if found and v_return.status = 'completed' then
    select *
    into v_return_item
    from public.return_items
    where return_id = v_return.id
      and variant_id = p_variant_id
    order by created_at
    limit 1;

    if not found
      or v_return.location_id <> p_location_id
      or v_return_item.quantity <> p_quantity
      or v_return_item.disposition <> p_disposition
    then
      raise exception using
        errcode = '23505',
        message = 'The return reference was already used for a different request';
    end if;

    select io.result
    into v_receipt
    from public.stock_movements sm
    join public.inventory_operations io on io.id = sm.operation_id
    where sm.id = v_return_item.stock_movement_id;

    if p_disposition = 'damaged' then
      select io.result
      into v_damage
      from public.stock_movements sm
      join public.inventory_operations io on io.id = sm.operation_id
      where sm.reference_type = 'return_inspection'
        and sm.reference_id = v_return.id
        and sm.variant_id = p_variant_id
      order by sm.created_at
      limit 1;
    end if;

    return jsonb_build_object(
      'return_id', v_return.id,
      'return_number', v_return.return_number,
      'disposition', p_disposition,
      'receipt', v_receipt || jsonb_build_object('idempotent', true),
      'damage', case
        when v_damage is null then null
        else v_damage || jsonb_build_object('idempotent', true)
      end,
      'idempotent', true
    );
  end if;

  v_return_number := 'RET-' || upper(replace(v_return_id::text, '-', ''));

  insert into public.returns (
    id,
    return_number,
    location_id,
    status,
    reason,
    created_by
  )
  values (
    v_return_id,
    v_return_number,
    p_location_id,
    'inspected',
    nullif(btrim(coalesce(p_reason, '')), ''),
    v_actor_id
  )
  on conflict (id) do nothing;

  select *
  into v_return
  from public.returns
  where id = v_return_id
  for update;

  if v_return.location_id <> p_location_id
    or v_return.status in ('rejected', 'cancelled')
  then
    raise exception using
      errcode = '23505',
      message = 'The return reference was already used for a different request';
  end if;

  select *
  into v_return_item
  from public.return_items
  where return_id = v_return.id
    and variant_id = p_variant_id
  order by created_at
  limit 1
  for update;

  if found then
    if v_return_item.quantity <> p_quantity
      or v_return_item.disposition not in ('pending', p_disposition)
    then
      raise exception using
        errcode = '23505',
        message = 'The return reference was already used for a different request';
    end if;
  else
    insert into public.return_items (
      return_id,
      variant_id,
      quantity,
      disposition,
      note
    )
    values (
      v_return.id,
      p_variant_id,
      p_quantity,
      'pending',
      nullif(btrim(coalesce(p_reason, '')), '')
    )
    returning * into v_return_item;
  end if;

  v_receipt := private.apply_inventory_change(
    p_variant_id,
    p_location_id,
    'return_in',
    p_quantity,
    p_quantity,
    0,
    0,
    0,
    'customer_return',
    v_return.id,
    coalesce(nullif(btrim(coalesce(p_reason, '')), ''), 'Returned item passed inspection'),
    p_receipt_idempotency_key,
    false
  );

  if p_disposition = 'damaged' then
    v_damage := private.apply_inventory_change(
      p_variant_id,
      p_location_id,
      'damage',
      p_quantity,
      0,
      0,
      p_quantity,
      0,
      'return_inspection',
      v_return.id,
      coalesce(nullif(btrim(coalesce(p_reason, '')), ''), 'Returned item failed inspection'),
      p_disposition_idempotency_key,
      false
    );
  end if;

  update public.return_items
  set
    disposition = p_disposition,
    stock_movement_id = (v_receipt ->> 'movement_id')::uuid,
    note = nullif(btrim(coalesce(p_reason, '')), '')
  where id = v_return_item.id;

  update public.returns
  set
    status = 'completed',
    reason = nullif(btrim(coalesce(p_reason, '')), ''),
    approved_by = v_actor_id,
    updated_at = now()
  where id = v_return.id;

  return jsonb_build_object(
    'return_id', v_return.id,
    'return_number', v_return.return_number,
    'disposition', p_disposition,
    'receipt', v_receipt,
    'damage', v_damage,
    'idempotent', false
  );
end;
$$;

create or replace function public.inspect_return(
  variant_id uuid,
  location_id uuid,
  quantity numeric,
  disposition public.return_disposition,
  reference_id uuid,
  reason text,
  receipt_idempotency_key uuid,
  disposition_idempotency_key uuid
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select private.inspect_return(
    variant_id,
    location_id,
    quantity,
    disposition,
    reference_id,
    reason,
    receipt_idempotency_key,
    disposition_idempotency_key
  );
$$;

create or replace function private.prevent_final_inventory_record_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_table_name = 'stock_counts' and old.status = 'posted' then
    raise exception using errcode = '55000', message = 'Posted stock counts are immutable';
  end if;

  if tg_table_name = 'returns' and old.status = 'completed' then
    raise exception using errcode = '55000', message = 'Completed returns are immutable';
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;

  return new;
end;
$$;

create or replace function private.prevent_final_inventory_item_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_table_name = 'stock_count_items'
    and exists (
      select 1
      from public.stock_counts
      where id = old.stock_count_id
        and status = 'posted'
    )
  then
    raise exception using errcode = '55000', message = 'Posted stock-count items are immutable';
  end if;

  if tg_table_name = 'return_items'
    and exists (
      select 1
      from public.returns
      where id = old.return_id
        and status = 'completed'
    )
  then
    raise exception using errcode = '55000', message = 'Completed return items are immutable';
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;

  return new;
end;
$$;

drop trigger if exists stock_counts_are_final on public.stock_counts;
create trigger stock_counts_are_final
before update or delete on public.stock_counts
for each row execute function private.prevent_final_inventory_record_change();

drop trigger if exists returns_are_final on public.returns;
create trigger returns_are_final
before update or delete on public.returns
for each row execute function private.prevent_final_inventory_record_change();

drop trigger if exists stock_count_items_are_final on public.stock_count_items;
create trigger stock_count_items_are_final
before update or delete on public.stock_count_items
for each row execute function private.prevent_final_inventory_item_change();

drop trigger if exists return_items_are_final on public.return_items;
create trigger return_items_are_final
before update or delete on public.return_items
for each row execute function private.prevent_final_inventory_item_change();

drop policy if exists stock_counts_staff_write on public.stock_counts;
drop policy if exists stock_count_items_staff_write on public.stock_count_items;
drop policy if exists returns_staff_write on public.returns;
drop policy if exists return_items_staff_write on public.return_items;

revoke insert, update, delete on public.stock_counts from authenticated;
revoke insert, update, delete on public.stock_count_items from authenticated;
revoke insert, update, delete on public.returns from authenticated;
revoke insert, update, delete on public.return_items from authenticated;

revoke all on function private.post_physical_count(
  uuid,
  uuid,
  numeric,
  uuid,
  text,
  uuid
) from public, anon, authenticated;

revoke all on function private.inspect_return(
  uuid,
  uuid,
  numeric,
  public.return_disposition,
  uuid,
  text,
  uuid,
  uuid
) from public, anon, authenticated;

revoke all on function public.post_physical_count(
  uuid,
  uuid,
  numeric,
  uuid,
  text,
  uuid
) from public, anon;

grant execute on function public.post_physical_count(
  uuid,
  uuid,
  numeric,
  uuid,
  text,
  uuid
) to authenticated;

revoke all on function public.inspect_return(
  uuid,
  uuid,
  numeric,
  public.return_disposition,
  uuid,
  text,
  uuid,
  uuid
) from public, anon;

grant execute on function public.inspect_return(
  uuid,
  uuid,
  numeric,
  public.return_disposition,
  uuid,
  text,
  uuid,
  uuid
) to authenticated;

alter table public.stock_counts replica identity full;
alter table public.returns replica identity full;

do $$
declare
  table_name text;
begin
  foreach table_name in array array['stock_counts', 'returns']
  loop
    if not exists (
      select 1
      from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = table_name
    ) then
      execute format(
        'alter publication supabase_realtime add table public.%I',
        table_name
      );
    end if;
  end loop;
end;
$$;

commit;
