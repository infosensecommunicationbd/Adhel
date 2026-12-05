# Adhel Mart Operations

This runbook covers release validation, monitoring, backup, recovery, and
inventory incidents for the website and the phone scanner application.

## Release gates

Run these checks from the repository root before each release:

```powershell
npm ci
npm run lint
npm test
cd adhel-scanner
flutter analyze
flutter test
```

The database and device gates require their supporting services:

```powershell
# Docker Desktop and the local Supabase stack are required.
npm run supabase:start
npm run supabase:reset
npm run supabase:test
npm run supabase:lint

# A disposable migrated PostgreSQL database is required.
$env:INVENTORY_TEST_DATABASE_URL = "postgresql://..."
$env:INVENTORY_TEST_ALLOW_MUTATION = "1"
npm run test:concurrency

# The Android SDK is required to produce the shipped APK.
cd adhel-scanner
flutter build apk --release --split-per-abi
```

The concurrency suite deliberately writes immutable ledger rows. Run it only
against a disposable database that can be reset afterwards.

Do not release unless:

- the website build, lint, and contract tests pass;
- `supabase migration list --linked` and `supabase db push --dry-run` show a
  unique, understood migration sequence with no unexpected remote-only or
  local-only versions;
- database pgTAP and concurrency tests pass against the exact migrations;
- the scanner analyzer and unit tests pass and its release APK builds;
- the storefront, checkout, account, and admin workflows are checked at phone
  and desktop sizes;
- Supabase production variables are configured without a service-role key in
  either client;
- payment webhook verification and idempotency are tested in the provider's
  sandbox;
- the production backup policy and restore permissions are confirmed.

Current dependency exception: Next.js 16.2.12 is patched for its direct
framework advisories, but its package still pins PostCSS 8.4.31 and npm reports
the related build-time advisories. Do not process untrusted CSS or source maps
in the build pipeline, and remove this exception as soon as a compatible stable
Next.js release updates the bundled dependency.

Supabase runs database tests with pgTAP through `supabase test db`; the official
testing guide recommends transactions and rollback for test isolation:
<https://supabase.com/docs/guides/database/testing>.

## Monitoring

Assign a primary and backup on-call owner before launch. During business hours,
review the following at least daily:

- Sites deployment status and Worker error logs;
- Supabase API, Postgres, Auth, Realtime, and Storage logs;
- failed inventory RPCs, negative-stock constraint failures, and repeated
  idempotency conflicts;
- `scan_events` rows the portal never claimed, and stale open `live_carts`;
- checkout/payment webhook failures and orders awaiting reservation;
- low-stock and out-of-stock alerts.

Alert immediately when:

- any inventory balance becomes negative;
- a balance no longer equals its posted movement ledger;
- the same reference or idempotency key produces more than one movement;
- error rate exceeds 2% for five minutes;
- checkout or inventory RPC p95 latency exceeds two seconds for ten minutes;
- any offline operation remains unsynchronized for more than 30 minutes while
  connectivity is available.

Supabase provides product-specific logs and a Logs Explorer; retention depends
on the project plan:
<https://supabase.com/docs/guides/telemetry/logs>.

## Backup and recovery

Recommended production targets:

- with Point-in-Time Recovery enabled: RPO 15 minutes, RTO 2 hours;
- with daily backups only: RPO up to 24 hours, RTO 4 hours.

These are operating targets, not platform guarantees. Measure them with a
quarterly restore drill and revise them as the database grows.

Supabase automatically provides daily database backups on Pro, Team, and
Enterprise plans; PITR is an optional add-on with finer restore points. Free
projects should be exported regularly with `supabase db dump`. Database backups
do not restore deleted Storage objects, so Storage assets need a separate
off-site backup policy. See:
<https://supabase.com/docs/guides/platform/backups>.

Recovery procedure:

1. Freeze checkout and inventory writes, but keep read-only status available.
2. Record the incident start time and the last known valid stock movement.
3. Select the closest restore point before corruption and restore Supabase.
4. Reapply custom-role passwords if the backup method requires it.
5. Verify migrations, roles, RLS policies, functions, and Realtime publication.
6. Check every inventory balance against the sum of its movement ledger.
7. Replay only operations with their original idempotency keys. Never rewrite
   inventory totals or edit/delete a posted movement.
8. Reconcile payment-provider events and orders created after the restore point.
9. Resume staff writes first, then checkout, and monitor errors for one hour.
10. Document actual RPO/RTO and prevention actions.

## Inventory incident playbooks

### Suspected oversell or ledger mismatch

1. Disable the affected SKU from sale and pause its offline queue.
2. Export its balance, reservations, movements, orders, and pending operations.
3. Confirm all mutations used the secure RPCs and inspect duplicate keys.
4. Correct stock only through a compensating adjustment with an incident
   reference; never update balances or historical movements directly.
5. Re-run the ledger invariant and restore sale availability after sign-off.

### Offline synchronization backlog

1. Check device network, clock, authentication, and Supabase API availability.
2. Leave conflict records visible; do not silently discard or recreate them.
3. Retry with each operation's original idempotency key.
4. Escalate operations older than 30 minutes to a manager for reconciliation.

### Realtime interruption

1. Confirm the Realtime service and publication configuration.
2. Keep transactional RPCs enabled; Realtime is a refresh channel, not the
   source of truth.
3. Force a fresh balance query when connectivity returns and reconcile queued
   operations before new work.

### Legacy public customer-photo cleanup

The privacy migration stops new customer portraits from entering the public
`product-images/customers/` prefix, but deliberately does not delete existing
objects or rewrite their `http(s)` database references. Treat cleanup as an
audited data migration, not a deployment side effect:

1. Export customer IDs and non-empty `customers.photo_url` values, and keep the
   export with the change record.
2. For each legacy `http(s)` value, re-upload the verified portrait through the
   staff portal so it receives a `customer-images/<customer UUID>/...` path.
3. Confirm the customer page resolves the replacement through a signed URL and
   that same-name customers have distinct IDs and images.
4. Re-run the export. Only after no database row references an old public
   object may an operator delete that exact object from `product-images`.
5. Never bulk-delete the `customers/` prefix, and retain the before/after audit
   record according to the personal-data retention policy.

## Access and secrets

- Admin, manager, and staff permissions are assigned through the database role
  function and enforced with RLS.
- Browser and Android clients use only the Supabase URL and public/anonymous
  key.
- Service-role keys, database passwords, payment secrets, and signing secrets
  belong only in server-side secret storage.
- Review Supabase Auth and platform audit logs after access changes. Platform
  audit-log availability depends on plan:
  <https://supabase.com/docs/guides/security/platform-audit-logs>.
- Rotate exposed credentials immediately and invalidate affected sessions.

## Release record

For each production release, record the Git commit, Sites version, database
migration version, Android version code, operator, release time, test evidence,
known exceptions, and rollback decision.
