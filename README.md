# Adhel Mart

Inventory-first e-commerce and staff operations system for Adhel Mart. The web
application uses Supabase as its only source of business data; it does not
substitute demo products, orders, customers, stock, or reports when the live
service is unavailable.

## Current implementation

- Responsive Next.js storefront backed by the live Supabase catalog
- Full-screen staff workflows for products, sales, orders, vendors, customers,
  purchasing, receiving, counts, returns, and stock adjustments
- Search and bounded pagination across product and operational lists
- Unit-aware quantities across storefront and staff workflows, including
  kg/gm, litre/ml, piece/dozen, and packaged units
- Persistent cart, guest checkout, customer accounts, and order tracking
- Cash-on-delivery checkout with Dhaka address validation and authoritative
  server-side price, availability, and total reconciliation
- Atomic order reservations, cancellation releases, and fulfillment deductions
- Payment-intent and verified-webhook storage contracts
- Supabase PostgreSQL schema and local configuration
- Product, variant, barcode, supplier, purchasing, customer, order, inventory, return, count, and offline-sync records
- Row Level Security policies
- Immutable stock-movement ledger
- Idempotent inventory transaction functions
- Typed Supabase browser and server clients
- Database contract tests
- Flutter phone scanner application for shop staff
- Camera barcode scanning with manual barcode and SKU lookup
- Phone scans relayed into the staff portal live sale through the `scan_events` queue
- Phase 6 concurrency, duplicate-operation, accessibility, and queue tests
- Production monitoring, backup, recovery, and inventory incident runbook
- Multi-line purchase-order creation, submission, approval, cancellation, and receiving
- Incoming stock tracked through immutable approval, receipt, and cancellation movements
- Transactional physical-count and return audit records with immutable finalized state
- Live count and return history in the administration dashboard
- Unknown barcode lookup that continues into a prefilled secure product-creation form
- Section-aware CSV exports for inventory, movements, orders, purchasing, counts, returns, suppliers, and reports
- Manager-controlled damaged-stock disposal with immutable ledger movements
- Administrator-controlled staff roles and active access with audit history
- Private customer-photo storage with signed staff-only image access
- Dhaka-calendar monthly sales, cost, profit, and received-purchase reporting
- Large-history queries that page and batch PostgREST reads instead of silently
  stopping at the server row limit

The administration workspace includes product and barcode creation, suppliers,
purchase-order receipts, stock receiving, adjustments, physical counts,
returns, damaged stock, alerts, and inventory reporting. Product, vendor,
category, and customer forms reveal optional new-record fields only when staff
choose the corresponding “New …” option. All business actions require the live
secured database functions; connection failures are shown explicitly.

Customer checkout uses an anonymous Supabase Auth session, so guest carts and
orders still receive a protected user identity. Checkout is disabled when the
live service cannot be reached and never creates a local or unverified order.

The phone scanner application lives in
[`adhel-scanner`](./adhel-scanner/README.md). It is a Flutter Android app for
shop staff that shares the same Supabase project and calls the same secured
inventory functions as the website.

## Website

```bash
npm install
copy .env.example .env.local
npm run dev
```

Set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` in
`.env.local`. Without them, the application reports that live data is
unavailable instead of showing static business records.

For a production-mode local verification:

```bash
npm run build
npm start
```

Run the complete web verification suite with:

```bash
npm test
npm run lint
npx tsc --noEmit
```

The database-backed concurrency test additionally needs
`INVENTORY_TEST_DATABASE_URL` pointing to a disposable test database.

## Phone scanner app

```powershell
cd adhel-scanner
flutter pub get
flutter analyze
flutter test
flutter build apk --release --split-per-abi
```

The shared Supabase URL and publishable key are compile-time constants in
`lib/main.dart`; never place a service-role key in the phone application.

## Local Supabase

Docker Desktop is required for the local Supabase stack.

```bash
npm run supabase:start
npm run supabase:reset
npm run supabase:test
npm run supabase:lint
```

After the local database is running, generate authoritative database types:

```bash
npm run supabase:types
```

See [SUPABASE_SETUP.md](./SUPABASE_SETUP.md) before connecting a hosted project.
Use [OPERATIONS.md](./OPERATIONS.md) for release gates, monitoring, backup,
recovery, and incident handling.

After linking the intended hosted project, apply all pending migrations before
deploying the web build:

```bash
npx supabase db push
```

The additive commerce/report follow-up migration ensures the latest COD expiry
and Dhaka-month reporting corrections also reach projects where earlier
migration versions were already applied.

## Inventory guarantees

- Clients cannot insert or update inventory balances directly.
- Clients cannot insert, update, or delete stock movements.
- Every inventory transaction accepts a UUID idempotency key.
- Balance rows are locked during inventory changes.
- Available stock is validated inside the transaction.
- Duplicate operations return their original result.
- Posted movements are immutable.
- Posted count sessions and completed return records are immutable.
- Correction workflows create new movements.

## Main database RPCs

- `adjust_inventory`
- `receive_stock`
- `receive_purchase_order_item`
- `create_purchase_order`
- `update_purchase_order_status`
- `reserve_order_item`
- `release_reservation`
- `fulfill_reservation`
- `record_damage`
- `dispose_damaged_stock`
- `set_user_role`
- `create_catalog_item`
- `get_my_cart`
- `set_cart_item`
- `place_order`
- `get_my_orders`
- `cancel_order`
- `get_staff_orders`
- `get_staff_orders_page`
- `create_staff_sale`
- `update_staff_order`
- `get_monthly_report`
- `update_order_status`
