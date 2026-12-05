begin;

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text,
  phone text,
  role public.app_role not null default 'customer',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.categories (
  id uuid primary key default extensions.gen_random_uuid(),
  parent_id uuid references public.categories (id) on delete set null,
  name text not null,
  slug text not null unique,
  description text,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.products (
  id uuid primary key default extensions.gen_random_uuid(),
  category_id uuid references public.categories (id) on delete set null,
  name text not null,
  slug text not null unique,
  description text,
  brand text,
  status public.product_status not null default 'draft',
  is_featured boolean not null default false,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.product_variants (
  id uuid primary key default extensions.gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete cascade,
  name text not null,
  sku text not null,
  unit_name text not null default 'piece',
  package_quantity numeric(14, 3) not null default 1 check (package_quantity > 0),
  price numeric(14, 2) not null default 0 check (price >= 0),
  compare_at_price numeric(14, 2) check (
    compare_at_price is null or compare_at_price >= price
  ),
  weighted_average_cost numeric(14, 4) not null default 0 check (
    weighted_average_cost >= 0
  ),
  reorder_point numeric(14, 3) not null default 0 check (reorder_point >= 0),
  reorder_quantity numeric(14, 3) not null default 0 check (
    reorder_quantity >= 0
  ),
  status public.product_status not null default 'draft',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint product_variants_sku_not_blank check (btrim(sku) <> '')
);

create unique index product_variants_sku_unique
  on public.product_variants (lower(sku));

create table public.product_barcodes (
  id uuid primary key default extensions.gen_random_uuid(),
  variant_id uuid not null references public.product_variants (id) on delete cascade,
  barcode text not null,
  symbology text not null check (
    symbology in ('UPC_A', 'UPC_E', 'EAN_8', 'EAN_13', 'CODE_128', 'QR', 'MANUAL')
  ),
  package_quantity numeric(14, 3) not null default 1 check (package_quantity > 0),
  is_primary boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint product_barcodes_value_not_blank check (btrim(barcode) <> '')
);

create unique index product_barcodes_active_value_unique
  on public.product_barcodes (barcode)
  where is_active;

create unique index product_barcodes_one_primary_per_variant
  on public.product_barcodes (variant_id)
  where is_primary and is_active;

create table public.product_images (
  id uuid primary key default extensions.gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete cascade,
  storage_path text not null,
  alt_text text,
  sort_order integer not null default 0,
  is_primary boolean not null default false,
  created_at timestamptz not null default now()
);

create unique index product_images_one_primary_per_product
  on public.product_images (product_id)
  where is_primary;

create table public.suppliers (
  id uuid primary key default extensions.gen_random_uuid(),
  name text not null,
  contact_name text,
  email text,
  phone text,
  address jsonb not null default '{}'::jsonb,
  payment_terms text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.supplier_products (
  id uuid primary key default extensions.gen_random_uuid(),
  supplier_id uuid not null references public.suppliers (id) on delete cascade,
  variant_id uuid not null references public.product_variants (id) on delete cascade,
  supplier_sku text,
  last_cost numeric(14, 4) not null default 0 check (last_cost >= 0),
  minimum_order_quantity numeric(14, 3) not null default 1 check (
    minimum_order_quantity > 0
  ),
  lead_time_days integer check (lead_time_days is null or lead_time_days >= 0),
  is_preferred boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (supplier_id, variant_id)
);

create table public.inventory_locations (
  id uuid primary key default extensions.gen_random_uuid(),
  code text not null unique,
  name text not null,
  address jsonb not null default '{}'::jsonb,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.inventory_balances (
  id uuid primary key default extensions.gen_random_uuid(),
  variant_id uuid not null references public.product_variants (id) on delete restrict,
  location_id uuid not null references public.inventory_locations (id) on delete restrict,
  on_hand numeric(14, 3) not null default 0 check (on_hand >= 0),
  reserved numeric(14, 3) not null default 0 check (reserved >= 0),
  damaged numeric(14, 3) not null default 0 check (damaged >= 0),
  in_transit numeric(14, 3) not null default 0 check (in_transit >= 0),
  available numeric(14, 3) generated always as (
    on_hand - reserved - damaged
  ) stored,
  version bigint not null default 0,
  updated_at timestamptz not null default now(),
  unique (variant_id, location_id)
);

create table public.inventory_operations (
  id uuid primary key default extensions.gen_random_uuid(),
  idempotency_key uuid not null unique,
  actor_id uuid not null references public.profiles (id) on delete restrict,
  operation_type text not null,
  request_hash text not null,
  status public.inventory_operation_status not null default 'processing',
  result jsonb,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

create table public.stock_movements (
  id uuid primary key default extensions.gen_random_uuid(),
  operation_id uuid not null unique references public.inventory_operations (id) on delete restrict,
  variant_id uuid not null references public.product_variants (id) on delete restrict,
  location_id uuid not null references public.inventory_locations (id) on delete restrict,
  movement_type public.stock_movement_type not null,
  quantity numeric(14, 3) not null,
  on_hand_delta numeric(14, 3) not null default 0,
  reserved_delta numeric(14, 3) not null default 0,
  damaged_delta numeric(14, 3) not null default 0,
  in_transit_delta numeric(14, 3) not null default 0,
  previous_on_hand numeric(14, 3) not null,
  new_on_hand numeric(14, 3) not null,
  previous_reserved numeric(14, 3) not null,
  new_reserved numeric(14, 3) not null,
  previous_damaged numeric(14, 3) not null,
  new_damaged numeric(14, 3) not null,
  previous_in_transit numeric(14, 3) not null,
  new_in_transit numeric(14, 3) not null,
  previous_available numeric(14, 3) not null,
  new_available numeric(14, 3) not null,
  actor_id uuid not null references public.profiles (id) on delete restrict,
  reference_type text not null,
  reference_id uuid,
  note text,
  idempotency_key uuid not null unique,
  created_at timestamptz not null default now()
);

create index stock_movements_variant_created_idx
  on public.stock_movements (variant_id, created_at desc);
create index stock_movements_location_created_idx
  on public.stock_movements (location_id, created_at desc);
create index stock_movements_reference_idx
  on public.stock_movements (reference_type, reference_id);

create table public.purchase_orders (
  id uuid primary key default extensions.gen_random_uuid(),
  order_number text not null unique,
  supplier_id uuid not null references public.suppliers (id) on delete restrict,
  destination_location_id uuid not null references public.inventory_locations (id) on delete restrict,
  status public.purchase_order_status not null default 'draft',
  expected_at date,
  currency char(3) not null default 'BDT',
  subtotal numeric(14, 2) not null default 0,
  discount numeric(14, 2) not null default 0 check (discount >= 0),
  tax numeric(14, 2) not null default 0 check (tax >= 0),
  freight numeric(14, 2) not null default 0 check (freight >= 0),
  notes text,
  created_by uuid not null references public.profiles (id) on delete restrict,
  approved_by uuid references public.profiles (id) on delete set null,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.purchase_order_items (
  id uuid primary key default extensions.gen_random_uuid(),
  purchase_order_id uuid not null references public.purchase_orders (id) on delete cascade,
  variant_id uuid not null references public.product_variants (id) on delete restrict,
  quantity_ordered numeric(14, 3) not null check (quantity_ordered > 0),
  quantity_received numeric(14, 3) not null default 0 check (quantity_received >= 0),
  unit_cost numeric(14, 4) not null check (unit_cost >= 0),
  created_at timestamptz not null default now(),
  unique (purchase_order_id, variant_id),
  constraint purchase_order_items_not_over_received check (
    quantity_received <= quantity_ordered
  )
);

create table public.purchase_order_receipts (
  id uuid primary key default extensions.gen_random_uuid(),
  receipt_number text not null unique,
  purchase_order_id uuid not null references public.purchase_orders (id) on delete restrict,
  location_id uuid not null references public.inventory_locations (id) on delete restrict,
  received_by uuid not null references public.profiles (id) on delete restrict,
  received_at timestamptz not null default now(),
  notes text
);

create table public.purchase_order_receipt_items (
  id uuid primary key default extensions.gen_random_uuid(),
  receipt_id uuid not null references public.purchase_order_receipts (id) on delete cascade,
  purchase_order_item_id uuid not null references public.purchase_order_items (id) on delete restrict,
  stock_movement_id uuid not null unique references public.stock_movements (id) on delete restrict,
  quantity_received numeric(14, 3) not null check (quantity_received > 0),
  unit_cost numeric(14, 4) not null check (unit_cost >= 0),
  created_at timestamptz not null default now()
);

create table public.customers (
  id uuid primary key default extensions.gen_random_uuid(),
  user_id uuid unique references auth.users (id) on delete set null,
  email text,
  phone text,
  full_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index customers_email_unique
  on public.customers (lower(email))
  where email is not null;

create table public.customer_addresses (
  id uuid primary key default extensions.gen_random_uuid(),
  customer_id uuid not null references public.customers (id) on delete cascade,
  label text not null default 'Home',
  recipient_name text not null,
  phone text not null,
  address_line_1 text not null,
  address_line_2 text,
  area text,
  city text not null,
  postal_code text,
  delivery_notes text,
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index customer_addresses_one_default
  on public.customer_addresses (customer_id)
  where is_default;

create table public.orders (
  id uuid primary key default extensions.gen_random_uuid(),
  order_number text not null unique,
  customer_id uuid not null references public.customers (id) on delete restrict,
  fulfillment_location_id uuid not null references public.inventory_locations (id) on delete restrict,
  status public.order_status not null default 'draft',
  currency char(3) not null default 'BDT',
  subtotal numeric(14, 2) not null default 0,
  discount numeric(14, 2) not null default 0 check (discount >= 0),
  delivery_fee numeric(14, 2) not null default 0 check (delivery_fee >= 0),
  tax numeric(14, 2) not null default 0 check (tax >= 0),
  total numeric(14, 2) not null default 0 check (total >= 0),
  shipping_address jsonb not null default '{}'::jsonb,
  reservation_expires_at timestamptz,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.order_items (
  id uuid primary key default extensions.gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  variant_id uuid not null references public.product_variants (id) on delete restrict,
  product_name text not null,
  variant_name text not null,
  sku text not null,
  quantity numeric(14, 3) not null check (quantity > 0),
  reserved_quantity numeric(14, 3) not null default 0 check (reserved_quantity >= 0),
  fulfilled_quantity numeric(14, 3) not null default 0 check (fulfilled_quantity >= 0),
  unit_price numeric(14, 2) not null check (unit_price >= 0),
  unit_cost numeric(14, 4) not null default 0 check (unit_cost >= 0),
  created_at timestamptz not null default now(),
  constraint order_items_quantities_within_order check (
    reserved_quantity + fulfilled_quantity <= quantity
  )
);

create table public.inventory_reservations (
  id uuid primary key default extensions.gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete restrict,
  order_item_id uuid not null references public.order_items (id) on delete restrict,
  variant_id uuid not null references public.product_variants (id) on delete restrict,
  location_id uuid not null references public.inventory_locations (id) on delete restrict,
  quantity numeric(14, 3) not null check (quantity > 0),
  released_quantity numeric(14, 3) not null default 0 check (released_quantity >= 0),
  fulfilled_quantity numeric(14, 3) not null default 0 check (fulfilled_quantity >= 0),
  status public.reservation_status not null default 'active',
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (order_item_id, location_id),
  constraint inventory_reservations_quantity_bounds check (
    released_quantity + fulfilled_quantity <= quantity
  )
);

create table public.inventory_adjustments (
  id uuid primary key default extensions.gen_random_uuid(),
  adjustment_number text not null unique,
  location_id uuid not null references public.inventory_locations (id) on delete restrict,
  status public.adjustment_status not null default 'draft',
  reason text not null,
  created_by uuid not null references public.profiles (id) on delete restrict,
  approved_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  approved_at timestamptz,
  posted_at timestamptz
);

create table public.inventory_adjustment_items (
  id uuid primary key default extensions.gen_random_uuid(),
  adjustment_id uuid not null references public.inventory_adjustments (id) on delete cascade,
  variant_id uuid not null references public.product_variants (id) on delete restrict,
  quantity_delta numeric(14, 3) not null check (quantity_delta <> 0),
  stock_movement_id uuid unique references public.stock_movements (id) on delete restrict,
  note text,
  unique (adjustment_id, variant_id)
);

create table public.stock_counts (
  id uuid primary key default extensions.gen_random_uuid(),
  count_number text not null unique,
  location_id uuid not null references public.inventory_locations (id) on delete restrict,
  status public.stock_count_status not null default 'draft',
  scope jsonb not null default '{}'::jsonb,
  started_by uuid not null references public.profiles (id) on delete restrict,
  submitted_by uuid references public.profiles (id) on delete set null,
  posted_by uuid references public.profiles (id) on delete set null,
  started_at timestamptz,
  submitted_at timestamptz,
  posted_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.stock_count_items (
  id uuid primary key default extensions.gen_random_uuid(),
  stock_count_id uuid not null references public.stock_counts (id) on delete cascade,
  variant_id uuid not null references public.product_variants (id) on delete restrict,
  expected_quantity numeric(14, 3) not null,
  counted_quantity numeric(14, 3),
  stock_movement_id uuid unique references public.stock_movements (id) on delete restrict,
  counted_by uuid references public.profiles (id) on delete set null,
  counted_at timestamptz,
  unique (stock_count_id, variant_id)
);

create table public.returns (
  id uuid primary key default extensions.gen_random_uuid(),
  return_number text not null unique,
  order_id uuid references public.orders (id) on delete restrict,
  supplier_id uuid references public.suppliers (id) on delete restrict,
  location_id uuid not null references public.inventory_locations (id) on delete restrict,
  status public.return_status not null default 'requested',
  reason text,
  created_by uuid not null references public.profiles (id) on delete restrict,
  approved_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.return_items (
  id uuid primary key default extensions.gen_random_uuid(),
  return_id uuid not null references public.returns (id) on delete cascade,
  variant_id uuid not null references public.product_variants (id) on delete restrict,
  quantity numeric(14, 3) not null check (quantity > 0),
  disposition public.return_disposition not null default 'pending',
  stock_movement_id uuid unique references public.stock_movements (id) on delete restrict,
  note text,
  created_at timestamptz not null default now()
);

create table public.inventory_devices (
  id uuid primary key default extensions.gen_random_uuid(),
  device_key text not null unique,
  name text not null,
  assigned_user_id uuid references public.profiles (id) on delete set null,
  platform text not null default 'android',
  app_version text,
  last_seen_at timestamptz,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.sync_operations (
  id uuid primary key default extensions.gen_random_uuid(),
  device_id uuid not null references public.inventory_devices (id) on delete restrict,
  user_id uuid not null references public.profiles (id) on delete restrict,
  client_operation_id uuid not null,
  operation_type text not null,
  payload jsonb not null,
  status public.sync_operation_status not null default 'pending',
  inventory_operation_id uuid references public.inventory_operations (id) on delete restrict,
  result jsonb,
  error_code text,
  error_message text,
  client_created_at timestamptz not null,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  unique (device_id, client_operation_id)
);

create index sync_operations_pending_idx
  on public.sync_operations (device_id, status, received_at)
  where status in ('pending', 'failed', 'conflict');

create table public.audit_events (
  id bigint generated always as identity primary key,
  actor_id uuid references public.profiles (id) on delete set null,
  event_type text not null,
  entity_type text not null,
  entity_id uuid,
  previous_data jsonb,
  new_data jsonb,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index audit_events_entity_idx
  on public.audit_events (entity_type, entity_id, created_at desc);

create or replace function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function private.set_updated_at();
create trigger categories_set_updated_at
  before update on public.categories
  for each row execute function private.set_updated_at();
create trigger products_set_updated_at
  before update on public.products
  for each row execute function private.set_updated_at();
create trigger product_variants_set_updated_at
  before update on public.product_variants
  for each row execute function private.set_updated_at();
create trigger suppliers_set_updated_at
  before update on public.suppliers
  for each row execute function private.set_updated_at();
create trigger supplier_products_set_updated_at
  before update on public.supplier_products
  for each row execute function private.set_updated_at();
create trigger inventory_locations_set_updated_at
  before update on public.inventory_locations
  for each row execute function private.set_updated_at();
create trigger customers_set_updated_at
  before update on public.customers
  for each row execute function private.set_updated_at();
create trigger customer_addresses_set_updated_at
  before update on public.customer_addresses
  for each row execute function private.set_updated_at();
create trigger orders_set_updated_at
  before update on public.orders
  for each row execute function private.set_updated_at();
create trigger inventory_reservations_set_updated_at
  before update on public.inventory_reservations
  for each row execute function private.set_updated_at();
create trigger returns_set_updated_at
  before update on public.returns
  for each row execute function private.set_updated_at();

create or replace function private.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, full_name, role)
  values (
    new.id,
    nullif(new.raw_user_meta_data ->> 'full_name', ''),
    'customer'
  );

  insert into public.customers (user_id, email, full_name)
  values (
    new.id,
    new.email,
    nullif(new.raw_user_meta_data ->> 'full_name', '')
  );

  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_auth_user();

commit;
