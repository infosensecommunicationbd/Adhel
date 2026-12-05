begin;

-- Monthly trading actuals:
--   * revenue uses the recognized order total (including its recorded
--     discount, tax, and delivery fee), never a reconstructed line subtotal;
--   * cost includes only paid or operationally accepted sales;
--   * pending, draft, cancelled, and refunded orders are excluded;
--   * supplier purchases use each receipt's quantity, rate, and actual receipt
--     month, never a PO's ordered quantity or creation month;
--   * month boundaries use the store's Asia/Dhaka calendar, independent of
--     the database session timezone.
create or replace function private.get_monthly_report()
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

  with order_item_totals as (
    select
      oi.order_id,
      sum(oi.quantity * oi.unit_cost) as cogs,
      sum(oi.quantity) as units_sold
    from public.order_items oi
    group by oi.order_id
  ),
  order_months as (
    select
      date_trunc(
        'month',
        o.created_at at time zone 'Asia/Dhaka'
      ) as month,
      count(*) as orders,
      sum(o.total) as revenue,
      sum(item_totals.cogs) as cogs,
      sum(item_totals.units_sold) as units_sold
    from public.orders o
    join order_item_totals item_totals on item_totals.order_id = o.id
    where o.status in (
      'paid',
      'processing',
      'partially_fulfilled',
      'fulfilled'
    )
    group by date_trunc(
      'month',
      o.created_at at time zone 'Asia/Dhaka'
    )
  ),
  purchase_months as (
    select
      date_trunc(
        'month',
        receipt.received_at at time zone 'Asia/Dhaka'
      ) as month,
      sum(receipt_item.quantity_received * receipt_item.unit_cost) as purchases
    from public.purchase_order_receipts receipt
    join public.purchase_order_receipt_items receipt_item
      on receipt_item.receipt_id = receipt.id
    where receipt_item.quantity_received > 0
    group by date_trunc(
      'month',
      receipt.received_at at time zone 'Asia/Dhaka'
    )
  )
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'month', to_char(months.month, 'YYYY-MM'),
        'orders', coalesce(order_months.orders, 0),
        'revenue', coalesce(order_months.revenue, 0),
        'cogs', coalesce(order_months.cogs, 0),
        'profit',
          coalesce(order_months.revenue, 0)
          - coalesce(order_months.cogs, 0),
        'units_sold', coalesce(order_months.units_sold, 0),
        'purchases', coalesce(purchase_months.purchases, 0)
      )
      order by months.month desc
    ),
    '[]'::jsonb
  )
  into v_result
  from (
    select month from order_months
    union
    select month from purchase_months
  ) months
  left join order_months on order_months.month = months.month
  left join purchase_months on purchase_months.month = months.month;

  return v_result;
end;
$$;

revoke all on function private.get_monthly_report() from public, anon;
grant execute on function private.get_monthly_report() to authenticated;

-- public.get_monthly_report remains unchanged and continues delegating to the
-- corrected private implementation.

commit;
