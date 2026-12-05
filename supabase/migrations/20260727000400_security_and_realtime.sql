begin;

create or replace function private.owns_customer(customer_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.customers c
    where c.id = customer_id
      and c.user_id = (select auth.uid())
  )
$$;

create or replace function private.owns_order(order_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.orders o
    join public.customers c on c.id = o.customer_id
    where o.id = order_id
      and c.user_id = (select auth.uid())
  )
$$;

alter table public.profiles enable row level security;
alter table public.categories enable row level security;
alter table public.products enable row level security;
alter table public.product_variants enable row level security;
alter table public.product_barcodes enable row level security;
alter table public.product_images enable row level security;
alter table public.suppliers enable row level security;
alter table public.supplier_products enable row level security;
alter table public.inventory_locations enable row level security;
alter table public.inventory_balances enable row level security;
alter table public.inventory_operations enable row level security;
alter table public.stock_movements enable row level security;
alter table public.purchase_orders enable row level security;
alter table public.purchase_order_items enable row level security;
alter table public.purchase_order_receipts enable row level security;
alter table public.purchase_order_receipt_items enable row level security;
alter table public.customers enable row level security;
alter table public.customer_addresses enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.inventory_reservations enable row level security;
alter table public.inventory_adjustments enable row level security;
alter table public.inventory_adjustment_items enable row level security;
alter table public.stock_counts enable row level security;
alter table public.stock_count_items enable row level security;
alter table public.returns enable row level security;
alter table public.return_items enable row level security;
alter table public.inventory_devices enable row level security;
alter table public.sync_operations enable row level security;
alter table public.audit_events enable row level security;

revoke all on all tables in schema public from anon, authenticated;
grant usage on schema public to anon, authenticated;

grant select on public.categories, public.products, public.product_variants,
  public.product_images, public.inventory_locations to anon, authenticated;

grant select on public.profiles, public.product_barcodes, public.suppliers,
  public.supplier_products, public.inventory_balances, public.inventory_operations,
  public.stock_movements, public.purchase_orders, public.purchase_order_items,
  public.purchase_order_receipts, public.purchase_order_receipt_items,
  public.customers, public.customer_addresses, public.orders, public.order_items,
  public.inventory_reservations, public.inventory_adjustments,
  public.inventory_adjustment_items, public.stock_counts, public.stock_count_items,
  public.returns, public.return_items, public.inventory_devices,
  public.sync_operations, public.audit_events to authenticated;

grant insert, update, delete on public.categories, public.products,
  public.product_variants, public.product_barcodes, public.product_images,
  public.suppliers, public.supplier_products, public.inventory_locations,
  public.purchase_orders, public.purchase_order_items,
  public.inventory_adjustments, public.inventory_adjustment_items,
  public.stock_counts, public.stock_count_items, public.returns,
  public.return_items, public.inventory_devices to authenticated;

grant insert, update, delete on public.customer_addresses to authenticated;
grant insert on public.sync_operations to authenticated;

create policy profiles_read_self_or_staff
on public.profiles for select
to authenticated
using (id = (select auth.uid()) or (select private.is_staff()));

create policy categories_public_read
on public.categories for select
to anon, authenticated
using (is_active or (select private.is_staff()));

create policy categories_manager_write
on public.categories for all
to authenticated
using (
  (select private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ))
)
with check (
  (select private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ))
);

create policy products_public_read
on public.products for select
to anon, authenticated
using (status = 'active' or (select private.is_staff()));

create policy products_manager_write
on public.products for all
to authenticated
using (
  (select private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ))
)
with check (
  (select private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ))
);

create policy variants_public_read
on public.product_variants for select
to anon, authenticated
using (
  (
    status = 'active'
    and exists (
      select 1 from public.products p
      where p.id = product_id and p.status = 'active'
    )
  )
  or (select private.is_staff())
);

create policy variants_manager_write
on public.product_variants for all
to authenticated
using (
  (select private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ))
)
with check (
  (select private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ))
);

create policy barcodes_staff_read
on public.product_barcodes for select
to authenticated
using ((select private.is_staff()));

create policy barcodes_manager_write
on public.product_barcodes for all
to authenticated
using (
  (select private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ))
)
with check (
  (select private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ))
);

create policy product_images_public_read
on public.product_images for select
to anon, authenticated
using (
  exists (
    select 1 from public.products p
    where p.id = product_id
      and (p.status = 'active' or (select private.is_staff()))
  )
);

create policy product_images_manager_write
on public.product_images for all
to authenticated
using (
  (select private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ))
)
with check (
  (select private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ))
);

create policy suppliers_staff_read
on public.suppliers for select
to authenticated
using ((select private.is_staff()));

create policy suppliers_manager_write
on public.suppliers for all
to authenticated
using (
  (select private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ))
)
with check (
  (select private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ))
);

create policy supplier_products_staff_read
on public.supplier_products for select
to authenticated
using ((select private.is_staff()));

create policy supplier_products_manager_write
on public.supplier_products for all
to authenticated
using (
  (select private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ))
)
with check (
  (select private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ))
);

create policy locations_public_read
on public.inventory_locations for select
to anon, authenticated
using (is_active or (select private.is_staff()));

create policy locations_admin_write
on public.inventory_locations for all
to authenticated
using ((select private.current_app_role()) = 'admin')
with check ((select private.current_app_role()) = 'admin');

create policy balances_staff_read
on public.inventory_balances for select
to authenticated
using ((select private.is_staff()));

create policy operations_actor_or_staff_read
on public.inventory_operations for select
to authenticated
using (actor_id = (select auth.uid()) or (select private.is_staff()));

create policy movements_staff_read
on public.stock_movements for select
to authenticated
using ((select private.is_staff()));

create policy purchase_orders_staff_read
on public.purchase_orders for select
to authenticated
using ((select private.is_staff()));

create policy purchase_orders_manager_write
on public.purchase_orders for all
to authenticated
using (
  (select private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ))
)
with check (
  (select private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ))
);

create policy purchase_order_items_staff_read
on public.purchase_order_items for select
to authenticated
using ((select private.is_staff()));

create policy purchase_order_items_manager_write
on public.purchase_order_items for all
to authenticated
using (
  (select private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ))
)
with check (
  (select private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ))
);

create policy receipts_staff_read
on public.purchase_order_receipts for select
to authenticated
using ((select private.is_staff()));

create policy receipt_items_staff_read
on public.purchase_order_receipt_items for select
to authenticated
using ((select private.is_staff()));

create policy customers_owner_or_staff_read
on public.customers for select
to authenticated
using (user_id = (select auth.uid()) or (select private.is_staff()));

create policy addresses_owner_or_staff_read
on public.customer_addresses for select
to authenticated
using (
  (select private.owns_customer(customer_id))
  or (select private.is_staff())
);

create policy addresses_owner_or_staff_write
on public.customer_addresses for all
to authenticated
using (
  (select private.owns_customer(customer_id))
  or (select private.is_staff())
)
with check (
  (select private.owns_customer(customer_id))
  or (select private.is_staff())
);

create policy orders_owner_or_staff_read
on public.orders for select
to authenticated
using (
  (select private.owns_customer(customer_id))
  or (select private.is_staff())
);

create policy order_items_owner_or_staff_read
on public.order_items for select
to authenticated
using (
  (select private.owns_order(order_id))
  or (select private.is_staff())
);

create policy reservations_owner_or_staff_read
on public.inventory_reservations for select
to authenticated
using (
  (select private.owns_order(order_id))
  or (select private.is_staff())
);

create policy adjustments_staff_read
on public.inventory_adjustments for select
to authenticated
using ((select private.is_staff()));

create policy adjustments_manager_write
on public.inventory_adjustments for all
to authenticated
using (
  (select private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ))
)
with check (
  (select private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ))
);

create policy adjustment_items_staff_read
on public.inventory_adjustment_items for select
to authenticated
using ((select private.is_staff()));

create policy adjustment_items_manager_write
on public.inventory_adjustment_items for all
to authenticated
using (
  (select private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ))
)
with check (
  (select private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ))
);

create policy stock_counts_staff_read
on public.stock_counts for select
to authenticated
using ((select private.is_staff()));

create policy stock_counts_staff_write
on public.stock_counts for all
to authenticated
using ((select private.is_staff()))
with check ((select private.is_staff()));

create policy stock_count_items_staff_read
on public.stock_count_items for select
to authenticated
using ((select private.is_staff()));

create policy stock_count_items_staff_write
on public.stock_count_items for all
to authenticated
using ((select private.is_staff()))
with check ((select private.is_staff()));

create policy returns_owner_or_staff_read
on public.returns for select
to authenticated
using (
  (
    order_id is not null
    and (select private.owns_order(order_id))
  )
  or (select private.is_staff())
);

create policy returns_staff_write
on public.returns for all
to authenticated
using ((select private.is_staff()))
with check ((select private.is_staff()));

create policy return_items_owner_or_staff_read
on public.return_items for select
to authenticated
using (
  exists (
    select 1
    from public.returns r
    where r.id = return_id
      and (
        (
          r.order_id is not null
          and (select private.owns_order(r.order_id))
        )
        or (select private.is_staff())
      )
  )
);

create policy return_items_staff_write
on public.return_items for all
to authenticated
using ((select private.is_staff()))
with check ((select private.is_staff()));

create policy devices_assignee_or_staff_read
on public.inventory_devices for select
to authenticated
using (
  assigned_user_id = (select auth.uid())
  or (select private.is_staff())
);

create policy devices_manager_write
on public.inventory_devices for all
to authenticated
using (
  (select private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ))
)
with check (
  (select private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ))
);

create policy sync_operations_owner_or_staff_read
on public.sync_operations for select
to authenticated
using (user_id = (select auth.uid()) or (select private.is_staff()));

create policy sync_operations_owner_insert
on public.sync_operations for insert
to authenticated
with check (
  user_id = (select auth.uid())
  and exists (
    select 1
    from public.inventory_devices d
    where d.id = device_id
      and d.assigned_user_id = (select auth.uid())
      and d.is_active
  )
);

create policy audit_events_admin_read
on public.audit_events for select
to authenticated
using (
  (select private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ))
);

insert into storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
values (
  'product-images',
  'product-images',
  true,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy product_images_storage_public_read
on storage.objects for select
to anon, authenticated
using (bucket_id = 'product-images');

create policy product_images_storage_manager_insert
on storage.objects for insert
to authenticated
with check (
  bucket_id = 'product-images'
  and (select private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ))
);

create policy product_images_storage_manager_update
on storage.objects for update
to authenticated
using (
  bucket_id = 'product-images'
  and (select private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ))
)
with check (
  bucket_id = 'product-images'
  and (select private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ))
);

create policy product_images_storage_manager_delete
on storage.objects for delete
to authenticated
using (
  bucket_id = 'product-images'
  and (select private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ))
);

alter table public.inventory_balances replica identity full;
alter table public.stock_movements replica identity full;
alter table public.purchase_orders replica identity full;
alter table public.orders replica identity full;

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'inventory_balances',
    'stock_movements',
    'products',
    'product_variants',
    'purchase_orders',
    'orders'
  ]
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
