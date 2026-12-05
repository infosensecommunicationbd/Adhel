# Adhel Mart — Inventory-Focused Commerce System

## Implementation status

- Phase 1 — Product foundation: complete
- Phase 2 — Supabase foundation: complete locally; hosted project connection pending credentials
- Phase 3 — Inventory administration: complete with preview data and live Supabase integration
- Phase 4 — Customer commerce: complete with preview data and live Supabase integration
- Phase 5 — Android inventory application: superseded 2026-08-23 by the Flutter phone scanner in `adhel-scanner`; the original Kotlin client was removed from the repository
- Phase 6 — Verification and operations: complete locally; environment gates documented
- Phase 7 — Purchase-order workflow: complete locally; hosted-project migration pending credentials
- Phase 8 — Count and return audit workflow: complete locally; hosted-project migration pending credentials
- Phase 9 — Unknown-barcode onboarding: complete
- Phase 10 — Administration CSV exports: complete
- Phase 11 — Damaged-stock disposal: complete locally; hosted-project function already included
- Phase 12 — Staff access administration: complete locally; hosted-project function already included

## Product goal

Build a modern commerce system for Adhel Mart in which inventory accuracy is the primary concern. The customer website, administration dashboard, and native Android inventory application share one Supabase project and one source of truth for products, variants, barcodes, purchasing, orders, inventory balances, and stock movements.

## Architecture

### Website and admin dashboard

- Next.js with TypeScript
- Responsive customer storefront and administration dashboard
- White-mode-only visual system using Adhel Mart red, black, and white
- Vercel-ready deployment

### Android inventory application

> Superseded 2026-08-23. The Kotlin client described below was removed from the
> repository; the shipping phone app is the Flutter scanner in `adhel-scanner`,
> which covers scanning, product creation and shop-floor sales.

- Kotlin with Jetpack Compose
- Native phone-camera barcode scanning
- Durable offline operations with automatic background synchronization

### Shared backend

- Supabase PostgreSQL, Authentication, Storage, and Realtime
- Row Level Security on every exposed table
- Secure PostgreSQL functions and atomic transactions for all inventory changes

## Shared domain

Both clients use the same products, categories, variants, SKUs, barcodes, suppliers, purchase orders, customers, orders, locations, inventory balances, reservations, physical counts, returns, damaged stock, immutable stock movements, roles, permissions, devices, and synchronization operations.

## Inventory rules

Track these quantities separately:

- `on_hand`: physically present
- `reserved`: allocated to active orders
- `available`: `on_hand - reserved`
- `damaged`: physically present but not sellable
- `in_transit`: ordered but not yet received

The first release may use one warehouse, but the schema must be location-aware.

- SKU values are globally unique.
- A variant may have multiple barcode aliases.
- Each active barcode uniquely identifies one variant.
- Negative available stock is blocked unless an authorized administrator records an override reason.
- Posted stock movements cannot be edited or deleted.
- Corrections create reversing and replacement movements.

## Inventory capabilities

- UPC, EAN, Code 128, and QR scanning
- Product lookup by barcode or SKU
- Product creation when a barcode is unknown
- Stock receiving, deduction, and purchase-order receiving
- Partial receiving and partial fulfillment
- Inventory adjustments and physical stock counts
- Customer returns, supplier returns, and damaged-stock recording
- Low-stock and out-of-stock alerts
- Product variants, suppliers, manual barcode entry, and label support
- Duplicate-scan prevention and real-time inventory updates

## Immutable stock movements

Every inventory transaction creates an immutable movement containing:

- Product and variant
- Inventory location
- Signed quantity and movement type
- Previous stock and new stock
- User, timestamp, and device
- Reference type and reference ID
- Reason or note when required
- Idempotency key

Inventory balances must always be reconstructable from the movement ledger.

## Secure mutation contract

The website and Android app cannot directly change inventory totals. Every mutation calls an authenticated PostgreSQL function that:

1. Authorizes the user and action.
2. Validates the reference and idempotency key.
3. Locks the affected inventory row.
4. Reads and validates the previous balance.
5. Updates the inventory balance.
6. Creates the immutable stock movement.
7. Commits all changes atomically.
8. Returns the movement ID and resulting balance.

Duplicate submissions, scanner retries, payment webhooks, and offline sync retries return the original result without applying the transaction again.

## Offline synchronization

The Android app uses Room and WorkManager.

- Offline operations have pending, syncing, synced, failed, and conflict states.
- The server is authoritative.
- Every operation has a device-generated idempotency key.
- Conflicts are never silently discarded.
- Failed and conflicting operations appear in a review queue.
- Synced operations cannot be edited on the device.
- Reconnection performs reconciliation in addition to Realtime updates.

## Purchasing workflow

`draft → submitted → approved → partially_received → received → closed/cancelled`

Support partial receiving, controlled over-receiving, purchase costs, discounts, taxes, freight, landed cost, supplier returns, approval permissions, and correction movements.

## Order and inventory lifecycle

- Checkout creates an atomic inventory reservation.
- Available stock excludes active reservations.
- Reservations have an expiry policy.
- Failed or cancelled orders release reservations.
- Fulfillment converts reserved stock into a deduction.
- Returns do not restore sellable stock until inspection.
- Returns may be restocked, quarantined, or marked damaged.
- Payment and fulfillment webhooks are verified and idempotent.

## Roles

| Capability | Admin | Manager | Staff |
| --- | --- | --- | --- |
| Manage users and roles | Yes | No | No |
| Create and edit products | Yes | Yes | Restricted |
| View purchase costs and profit | Yes | Configurable | No |
| Create inventory adjustments | Yes | Yes | Restricted |
| Approve purchase orders | Yes | Yes | No |
| Receive purchase orders | Yes | Yes | Yes |
| Perform physical counts | Yes | Yes | Yes |
| Export reports | Yes | Yes | No |

Permissions are enforced in PostgreSQL, not only in the interface.

## Commerce capabilities

- Product browsing, search, category navigation, and variants
- Customer accounts and guest checkout
- Cart, checkout, payment integration, and verified webhooks
- Addresses, delivery options, order history, and tracking
- Cancellation, partial fulfillment, returns, and refunds
- Order administration and customer management
- Product images with secure Supabase Storage policies

## Reporting

- Inventory on hand, reserved, available, damaged, and in transit
- Inventory valuation, low stock, and out-of-stock reports
- Stock-movement ledger, adjustments, and damaged stock
- Purchase history by supplier
- Sales by date, product, variant, and category
- Gross sales, discounts, refunds, and net sales
- Cost of goods sold, gross margin, and stock velocity
- CSV import and export

Weighted-average inventory costing is the recommended first-release method.

## Delivery plan

### Phase 1 — Product foundation

- Save this specification and establish the visual system
- Build the responsive storefront and inventory dashboard shell
- Create reusable navigation, product cards, tables, statuses, and mobile behavior

### Phase 2 — Supabase foundation

- Create environments, schema, migrations, constraints, and seed data
- Configure Authentication, Storage, Realtime, and Row Level Security
- Implement secure inventory functions with concurrency and idempotency tests

### Phase 3 — Inventory administration

- Product, variant, SKU, barcode, supplier, and purchase-order management
- Receiving, adjustments, counts, returns, damaged stock, alerts, and reports

### Phase 4 — Customer commerce

- Customer accounts, persistent cart, checkout, payment, reservations, orders, fulfillment, refunds, and tracking

### Phase 5 — Android inventory application (superseded by `adhel-scanner`)

- Jetpack Compose shell, camera scanning, manual entry, Room offline queue, WorkManager sync, inventory workflows, and conflict review

### Phase 6 — Verification and operations

- Concurrent inventory and checkout tests
- Offline and duplicate-operation tests
- Accessibility, responsive, and performance validation
- Staging and production deployment, monitoring, backups, and recovery

Implemented verification includes database transaction and concurrency
contracts, Android RPC/offline-queue tests, responsive browser checks, and
accessibility validation. The release and recovery procedures are maintained in
`OPERATIONS.md`. Docker-backed pgTAP/concurrency execution and connected-device
instrumentation remain required environment gates for each production release.

### Phase 7 — Purchase-order workflow

- Create idempotent multi-line draft purchase orders
- Submit and approve orders through secured database functions
- Record approved quantities as in transit with immutable movements
- Reduce incoming quantities during partial receiving
- Cancel unreceived quantities with compensating movements
- Prevent clients from directly writing purchase orders or their lines

### Phase 8 — Count and return audit workflow

- Create a posted stock-count session and line in the same transaction as its variance movement
- Create a completed return and inspected line with its receipt and optional damage movement
- Make retries resolve to the original audit records without changing stock twice
- Prevent direct client writes and changes to finalized count and return records
- Load count and return history from Supabase and refresh it through Realtime

### Phase 9 — Unknown-barcode onboarding

- Continue an unsuccessful barcode or SKU lookup into product creation
- Preserve the entered barcode without requiring staff to type it twice
- Suggest UPC, EAN, Code 128, QR, or manual symbology for the new record
- Create the product, variant, SKU, and primary barcode through the secured catalog function

### Phase 10 — Administration CSV exports

- Export the active administration section as a real CSV download
- Include inventory, stock movements, customer orders, purchase orders, counts, returns, and suppliers
- Respect active inventory search and stock filters
- Quote CSV values correctly and neutralize spreadsheet-formula injection

### Phase 11 — Damaged-stock disposal

- Expose the secured manager-only disposal transaction in the dashboard
- Limit disposal choices to variants with recorded damaged quantities
- Reject disposal quantities above the damaged balance
- Reduce on-hand and damaged quantities together without changing sellable stock
- Create one immutable `damage_disposal` movement for every confirmed disposal

### Phase 12 — Staff access administration

- Review administrators, managers, and operational staff in one dashboard section
- Allow only administrators to change roles or activate and deactivate access
- Keep manager and staff views read-only
- Record every role or active-status change in the audit-event history
- Prevent removal of the final active administrator
- Export the current team-access register as CSV

## Acceptance criteria

- No client can directly mutate an inventory balance.
- Every inventory change creates exactly one immutable stock movement.
- The same idempotency key cannot change inventory twice.
- Concurrent operations cannot oversell available stock.
- The stored balance matches the sum of its movement ledger.
- Offline retries are safe and conflicts remain visible.
- Role restrictions are enforced by the database.
- Customer and staff interfaces remain usable on small phones.
- The website stays in a clean white visual mode with Adhel Mart branding.
