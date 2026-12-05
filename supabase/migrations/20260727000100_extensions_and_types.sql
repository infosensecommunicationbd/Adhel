begin;

create extension if not exists pgcrypto with schema extensions;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create type public.app_role as enum (
  'admin',
  'manager',
  'staff',
  'customer'
);

create type public.product_status as enum (
  'draft',
  'active',
  'archived'
);

create type public.purchase_order_status as enum (
  'draft',
  'submitted',
  'approved',
  'partially_received',
  'received',
  'closed',
  'cancelled'
);

create type public.order_status as enum (
  'draft',
  'pending_payment',
  'paid',
  'processing',
  'partially_fulfilled',
  'fulfilled',
  'cancelled',
  'refunded'
);

create type public.stock_movement_type as enum (
  'opening_balance',
  'receipt',
  'sale',
  'return_in',
  'return_out',
  'adjustment_in',
  'adjustment_out',
  'damage',
  'damage_disposal',
  'count',
  'reservation',
  'reservation_release',
  'fulfillment',
  'transfer_in',
  'transfer_out'
);

create type public.inventory_operation_status as enum (
  'processing',
  'completed',
  'failed'
);

create type public.reservation_status as enum (
  'active',
  'partially_fulfilled',
  'fulfilled',
  'released',
  'expired'
);

create type public.stock_count_status as enum (
  'draft',
  'in_progress',
  'submitted',
  'posted',
  'cancelled'
);

create type public.adjustment_status as enum (
  'draft',
  'submitted',
  'approved',
  'posted',
  'rejected'
);

create type public.return_status as enum (
  'requested',
  'approved',
  'received',
  'inspected',
  'completed',
  'rejected',
  'cancelled'
);

create type public.return_disposition as enum (
  'pending',
  'restock',
  'damaged',
  'quarantine',
  'supplier_return',
  'discard'
);

create type public.sync_operation_status as enum (
  'pending',
  'processing',
  'synced',
  'failed',
  'conflict'
);

commit;
