begin;

-- Receiving at the rates a delivery actually arrived with.
--
-- A receipt was already its own record: purchase_order_receipts plus
-- purchase_order_receipt_items store what physically arrived, line by line,
-- with the buy rate it was costed at. What that record could not answer is
-- the two questions staff actually ask when they look back at a delivery —
-- "did we pay what we ordered at?" and "what were we selling it for then?".
--
-- The buy rate could not move at receiving time at all: unit_cost was fixed
-- when the order was raised, so a vendor who quoted one price and invoiced
-- another had to be corrected by hand afterwards, which left the receipt, the
-- weighted average cost and the order total all disagreeing.
--
-- The sell rate was never on the receipt. The variant carries one live price,
-- so once it moved, the margin of every past delivery moved with it and old
-- purchases silently re-priced themselves.
--
-- So: sell_price becomes a snapshot on the receipt line, and receiving gains
-- an overload that takes both rates. Receipts already posted are untouched —
-- they keep the unit_cost they were written with, and their sell_price stays
-- null, which the workspace shows as "not recorded" rather than guessing.
alter table public.purchase_order_receipt_items
  add column if not exists sell_price numeric(14, 2)
  check (sell_price is null or sell_price >= 0);

comment on column public.purchase_order_receipt_items.sell_price is
  'Shelf price at the moment this stock was received, so the margin on an old delivery still reads correctly after the price moves.';

create or replace function private.receive_purchase_order_item(
  p_purchase_order_item_id uuid,
  p_quantity numeric,
  p_note text,
  p_idempotency_key uuid,
  p_unit_cost numeric,
  p_sell_price numeric
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role public.app_role;
  v_variant_id uuid;
  v_order_id uuid;
  v_result jsonb;
  v_sell_price numeric;
begin
  select role
  into v_role
  from public.profiles
  where id = (select auth.uid())
    and is_active;

  -- Moving a rate is a catalog change, not a stock movement, so it takes the
  -- same role gate every other rate change takes rather than plain staff.
  if v_role is null or v_role not in ('admin', 'manager') then
    raise exception using
      errcode = '42501',
      message = 'Only an administrator or manager can receive stock at new rates';
  end if;

  if p_unit_cost is not null and p_unit_cost < 0 then
    raise exception using
      errcode = '22023',
      message = 'The buy rate cannot be negative';
  end if;

  if p_sell_price is not null and p_sell_price < 0 then
    raise exception using
      errcode = '22023',
      message = 'The sell rate cannot be negative';
  end if;

  select poi.variant_id, poi.purchase_order_id
  into v_variant_id, v_order_id
  from public.purchase_order_items poi
  where poi.id = p_purchase_order_item_id;

  if v_variant_id is null then
    raise exception using
      errcode = 'P0002',
      message = 'Purchase-order item was not found';
  end if;

  -- Corrected before the receipt posts, because the receipt line, the
  -- weighted average cost and the order subtotal all read unit_cost — writing
  -- it here is what keeps the three of them agreeing. Receipts already posted
  -- against this line keep their own unit_cost snapshot, so booked cost never
  -- moves retroactively.
  if p_unit_cost is not null then
    update public.purchase_order_items
    set unit_cost = round(p_unit_cost, 4)
    where id = p_purchase_order_item_id;

    update public.purchase_orders po
    set subtotal = (
          select round(coalesce(sum(item.quantity_ordered * item.unit_cost), 0), 2)
          from public.purchase_order_items item
          where item.purchase_order_id = po.id
        ),
        updated_at = now()
    where po.id = v_order_id;
  end if;

  v_result := private.receive_purchase_order_item(
    p_purchase_order_item_id,
    p_quantity,
    p_note,
    p_idempotency_key
  );

  -- A replayed receipt already posted its stock and its rates; re-applying
  -- them would move the shelf price a second time.
  if coalesce((v_result ->> 'idempotent')::boolean, false) then
    return v_result;
  end if;

  if p_sell_price is not null then
    update public.product_variants
    set price = round(p_sell_price, 2),
        -- A compare-at below the new price would break the table's own check;
        -- the old strike-through is stale at that point, so it is dropped.
        compare_at_price = case
          when compare_at_price is not null
            and compare_at_price < round(p_sell_price, 2)
          then null
          else compare_at_price
        end,
        updated_at = now()
    where id = v_variant_id;
  end if;

  select price
  into v_sell_price
  from public.product_variants
  where id = v_variant_id;

  update public.purchase_order_receipt_items
  set sell_price = v_sell_price
  where receipt_id = (v_result ->> 'receipt_id')::uuid
    and purchase_order_item_id = p_purchase_order_item_id;

  return v_result;
end;
$$;

-- A six-argument overload rather than defaults on the existing function: the
-- four-argument form is what the MCP tools and the manual receive path already
-- call, and PostgREST resolves the two by argument name without ambiguity.
create or replace function public.receive_purchase_order_item(
  purchase_order_item_id uuid,
  quantity numeric,
  note text,
  idempotency_key uuid,
  unit_cost numeric,
  sell_price numeric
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
    idempotency_key,
    unit_cost,
    sell_price
  )
$$;

revoke all on function private.receive_purchase_order_item(
  uuid, numeric, text, uuid, numeric, numeric
) from public, anon;
revoke all on function public.receive_purchase_order_item(
  uuid, numeric, text, uuid, numeric, numeric
) from public, anon;

grant execute on function private.receive_purchase_order_item(
  uuid, numeric, text, uuid, numeric, numeric
) to authenticated;
grant execute on function public.receive_purchase_order_item(
  uuid, numeric, text, uuid, numeric, numeric
) to authenticated;

commit;
