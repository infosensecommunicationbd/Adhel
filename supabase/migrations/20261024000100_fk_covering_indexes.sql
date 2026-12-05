-- Covering indexes for every foreign key the Supabase performance advisor
-- listed as unindexed (53 on 2026-10-24). Each one backs a join or a cascade
-- the portal and the storefront already perform: order lines by order,
-- reservations by order and variant, variants by product, products by
-- category, and the actor/location columns the audit views filter on.
-- Nothing here changes behaviour; it only stops those lookups scanning
-- whole tables as the order history grows.

create index if not exists audit_events_actor_id_idx on public.audit_events (actor_id);
create index if not exists categories_parent_id_idx on public.categories (parent_id);
create index if not exists commerce_operations_actor_id_idx on public.commerce_operations (actor_id);
create index if not exists homepage_section_products_variant_id_idx on public.homepage_section_products (variant_id);
create index if not exists inventory_adjustment_items_variant_id_idx on public.inventory_adjustment_items (variant_id);
create index if not exists inventory_adjustments_created_by_idx on public.inventory_adjustments (created_by);
create index if not exists inventory_adjustments_approved_by_idx on public.inventory_adjustments (approved_by);
create index if not exists inventory_adjustments_location_id_idx on public.inventory_adjustments (location_id);
create index if not exists inventory_balances_location_id_idx on public.inventory_balances (location_id);
create index if not exists inventory_devices_assigned_user_id_idx on public.inventory_devices (assigned_user_id);
create index if not exists inventory_operations_actor_id_idx on public.inventory_operations (actor_id);
create index if not exists inventory_reservations_order_id_idx on public.inventory_reservations (order_id);
create index if not exists inventory_reservations_location_id_idx on public.inventory_reservations (location_id);
create index if not exists inventory_reservations_variant_id_idx on public.inventory_reservations (variant_id);
create index if not exists order_items_order_id_idx on public.order_items (order_id);
create index if not exists order_items_variant_id_idx on public.order_items (variant_id);
create index if not exists order_status_events_actor_id_idx on public.order_status_events (actor_id);
create index if not exists orders_customer_id_idx on public.orders (customer_id);
create index if not exists orders_fulfillment_location_id_idx on public.orders (fulfillment_location_id);
create index if not exists product_variants_product_id_idx on public.product_variants (product_id);
create index if not exists products_created_by_idx on public.products (created_by);
create index if not exists products_category_id_idx on public.products (category_id);
create index if not exists purchase_order_items_variant_id_idx on public.purchase_order_items (variant_id);
create index if not exists purchase_order_operations_actor_id_idx on public.purchase_order_operations (actor_id);
create index if not exists purchase_order_operations_purchase_order_id_idx on public.purchase_order_operations (purchase_order_id);
create index if not exists purchase_order_receipt_items_purchase_order_item_id_idx on public.purchase_order_receipt_items (purchase_order_item_id);
create index if not exists purchase_order_receipt_items_receipt_id_idx on public.purchase_order_receipt_items (receipt_id);
create index if not exists purchase_order_receipts_location_id_idx on public.purchase_order_receipts (location_id);
create index if not exists purchase_order_receipts_purchase_order_id_idx on public.purchase_order_receipts (purchase_order_id);
create index if not exists purchase_order_receipts_received_by_idx on public.purchase_order_receipts (received_by);
create index if not exists purchase_orders_destination_location_id_idx on public.purchase_orders (destination_location_id);
create index if not exists purchase_orders_created_by_idx on public.purchase_orders (created_by);
create index if not exists purchase_orders_supplier_id_idx on public.purchase_orders (supplier_id);
create index if not exists purchase_orders_approved_by_idx on public.purchase_orders (approved_by);
create index if not exists return_items_variant_id_idx on public.return_items (variant_id);
create index if not exists return_items_return_id_idx on public.return_items (return_id);
create index if not exists returns_supplier_id_idx on public.returns (supplier_id);
create index if not exists returns_location_id_idx on public.returns (location_id);
create index if not exists returns_created_by_idx on public.returns (created_by);
create index if not exists returns_approved_by_idx on public.returns (approved_by);
create index if not exists returns_order_id_idx on public.returns (order_id);
create index if not exists scan_events_scanned_by_idx on public.scan_events (scanned_by);
create index if not exists shopping_cart_items_variant_id_idx on public.shopping_cart_items (variant_id);
create index if not exists stock_count_items_counted_by_idx on public.stock_count_items (counted_by);
create index if not exists stock_count_items_variant_id_idx on public.stock_count_items (variant_id);
create index if not exists stock_counts_submitted_by_idx on public.stock_counts (submitted_by);
create index if not exists stock_counts_posted_by_idx on public.stock_counts (posted_by);
create index if not exists stock_counts_started_by_idx on public.stock_counts (started_by);
create index if not exists stock_counts_location_id_idx on public.stock_counts (location_id);
create index if not exists stock_movements_actor_id_idx on public.stock_movements (actor_id);
create index if not exists supplier_products_variant_id_idx on public.supplier_products (variant_id);
create index if not exists sync_operations_user_id_idx on public.sync_operations (user_id);
create index if not exists sync_operations_inventory_operation_id_idx on public.sync_operations (inventory_operation_id);
