-- Monthly trading report for the staff portal.
--
-- One row per calendar month: how many orders were placed, the revenue and
-- cost of the goods on them, the resulting gross profit, and what was
-- committed to suppliers on purchase orders raised that month.
--
-- Profit is real, not estimated: order_items snapshots unit_cost at the time
-- the order was placed, so historical months keep their margins even after
-- the weighted average cost moves. Cancelled orders and cancelled purchase
-- orders are excluded throughout.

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

  with order_months as (
    select
      date_trunc('month', o.created_at) as month,
      count(distinct o.id) as orders,
      sum(oi.quantity * oi.unit_price) as revenue,
      sum(oi.quantity * oi.unit_cost) as cogs,
      sum(oi.quantity) as units_sold
    from public.orders o
    join public.order_items oi on oi.order_id = o.id
    where o.status <> 'cancelled'
    group by 1
  ),
  purchase_months as (
    select
      date_trunc('month', po.created_at) as month,
      sum(poi.quantity_ordered * poi.unit_cost) as purchases
    from public.purchase_orders po
    join public.purchase_order_items poi on poi.purchase_order_id = po.id
    where po.status <> 'cancelled'
    group by 1
  )
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'month', to_char(m.month, 'YYYY-MM'),
        'orders', coalesce(om.orders, 0),
        'revenue', coalesce(om.revenue, 0),
        'cogs', coalesce(om.cogs, 0),
        'profit', coalesce(om.revenue, 0) - coalesce(om.cogs, 0),
        'units_sold', coalesce(om.units_sold, 0),
        'purchases', coalesce(pm.purchases, 0)
      )
      order by m.month desc
    ),
    '[]'::jsonb
  )
  into v_result
  from (
    select month from order_months
    union
    select month from purchase_months
  ) m
  left join order_months om on om.month = m.month
  left join purchase_months pm on pm.month = m.month;

  return v_result;
end;
$$;

create or replace function public.get_monthly_report()
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select private.get_monthly_report();
$$;

revoke all on function private.get_monthly_report() from public, anon;
grant execute on function private.get_monthly_report() to authenticated;

revoke all on function public.get_monthly_report() from public, anon;
grant execute on function public.get_monthly_report() to authenticated;
