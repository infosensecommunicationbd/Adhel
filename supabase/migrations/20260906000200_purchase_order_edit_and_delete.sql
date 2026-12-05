-- Purchase orders: edit while submitted, delete outright.
--
-- The owner had no way to delete a purchase order at all, and could edit one
-- only while it was still a draft. Submitting an order changes nothing but its
-- status -- stock moves only on approval, when the ordered quantity is booked
-- as in transit -- so a submitted order is exactly as editable as a draft.
-- update_purchase_order now accepts both; approved and later orders are still
-- refused, because their lines are what the in-transit figures were built
-- from.
--
-- delete_purchase_order is admin-only. An approved or part-received order has
-- incoming stock on the books and must be cancelled first, which backs that
-- stock out through the ledger. An order with a recorded delivery is a stock
-- record (its receipts and movements reference it) and is never deleted. What
-- is left -- draft, submitted, cancelled-before-delivery -- goes with its
-- lines; the idempotency log keeps its rows with the order reference cleared,
-- so a replayed create call still answers from the log.
--
-- update_purchase_order is rewritten from its installed body (md5 of prosrc
-- 005443181a49ba8449b54e09a89af504, matching 20260906000100), with only the
-- status guard and the returned status changed.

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

  if v_order.status not in ('draft', 'submitted') then
    raise exception using
      errcode = '55000',
      message = 'Only a draft or submitted purchase order can be edited';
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
    'status', v_order.status,
    'subtotal', v_subtotal,
    'line_count', jsonb_array_length(p_lines)
  );
end;
$$;

create or replace function private.delete_purchase_order(p_purchase_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid := (select auth.uid());
  v_order public.purchase_orders%rowtype;
  v_line_count integer;
begin
  if v_actor_id is null
    or not private.has_any_role(array['admin'::public.app_role])
  then
    raise exception using
      errcode = '42501',
      message = 'Only an administrator can delete purchase orders';
  end if;

  select *
  into v_order
  from public.purchase_orders
  where id = p_purchase_order_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'The purchase order was not found';
  end if;

  -- Approval booked the ordered quantity as in transit; cancelling is the
  -- step that backs it out through the ledger.
  if v_order.status in ('approved', 'partially_received') then
    raise exception using
      errcode = '55000',
      message = 'Cancel the order first — it still has incoming stock recorded';
  end if;

  -- A delivery put goods on the shelf under this order's number. Received,
  -- closed, and cancelled-after-a-partial-delivery orders all keep their
  -- receipts, and the receipts keep the order.
  if exists (
    select 1
    from public.purchase_order_receipts
    where purchase_order_id = v_order.id
  ) then
    raise exception using
      errcode = '55000',
      message = 'A purchase order with a recorded delivery is a stock record and cannot be deleted';
  end if;

  select count(*)
  into v_line_count
  from public.purchase_order_items
  where purchase_order_id = v_order.id;

  -- The idempotency log outlives the order so a replayed create still answers
  -- from the log instead of raising a duplicate order.
  update public.purchase_order_operations
  set purchase_order_id = null
  where purchase_order_id = v_order.id;

  -- purchase_order_items cascade with the order row.
  delete from public.purchase_orders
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
    'purchase_order.deleted',
    'purchase_order',
    v_order.id,
    jsonb_build_object(
      'order_number', v_order.order_number,
      'supplier_id', v_order.supplier_id,
      'status', v_order.status,
      'subtotal', v_order.subtotal,
      'line_count', v_line_count
    ),
    null,
    '{}'::jsonb
  );

  return jsonb_build_object(
    'purchase_order_id', v_order.id,
    'order_number', v_order.order_number,
    'deleted', true
  );
end;
$$;

create or replace function public.delete_purchase_order(purchase_order_id uuid)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select private.delete_purchase_order(purchase_order_id);
$$;

revoke all on function private.delete_purchase_order(uuid)
  from public, anon;
grant execute on function private.delete_purchase_order(uuid)
  to authenticated;
revoke all on function public.delete_purchase_order(uuid)
  from public, anon;
grant execute on function public.delete_purchase_order(uuid)
  to authenticated;
