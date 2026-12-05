# Supabase setup

Phase 2 provides a complete local Supabase foundation. The hosted project a hosted Supabase project (set the ref in `.env.local`) is linked through `.env.local`, which is gitignored — credentials are still not stored in this repository. Create a staff sign-in account in Supabase Authentication and grant it the admin role.

## 1. Create or select the project

Create one Supabase project for the website and Android application. Keep development, staging, and production as separate projects.

## 2. Link the development project

Authenticate the Supabase CLI and link this repository:

```bash
npx supabase login
npx supabase link --project-ref YOUR_PROJECT_REF
```

Do not commit access tokens, database passwords, or service-role keys.

## 3. Review and apply migrations

Preview the pending changes:

```bash
npx supabase migration list --linked
npx supabase db push --dry-run
```

Apply them:

```bash
npx supabase db push
```

The migrations create the schema, constraints, transaction functions, Row Level Security policies, public product-image storage, private customer-image storage, and Realtime publication membership.

Migration versions are unique and their timestamp order is part of the schema
contract. Do not add two files with the same leading 14-digit version. The
source tree previously contained six collisions; the second migration in each
pair now has one of these versions:

- `20260803000110` — supplier images
- `20260803000210` — supplier catalog synchronization
- `20260804000210` — staff-sale reservation fix
- `20260806000210` — staff order editing
- `20260806000310` — backward order-status moves
- `20260806000910` — restored staff-sale reservation fix

For an existing project, inspect `migration list` and the remote schema before
the first push from this revision. If a renamed migration's SQL was already
applied manually, align history without re-running it:

```bash
npx supabase migration repair --linked --status applied MIGRATION_VERSION
```

Only repair a version after verifying that migration's tables, columns,
functions, triggers, policies, and grants already exist remotely. Otherwise,
let `db push` apply it. Never repair all six versions blindly.

`supabase/seed.sql` contains demonstration catalog data. Use it for local development or a disposable staging project, not automatically in production.

## 4. Configure website environment values

Copy `.env.example` to `.env.local` and set:

```text
NEXT_PUBLIC_SUPABASE_URL
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
```

The publishable key is safe for browser use because Row Level Security controls data access. The service-role key bypasses Row Level Security and must remain server-only. Current website code does not expose or require it in the browser.

`SUPABASE_SERVICE_ROLE_KEY` is not required by the current website. Add it only
when a future server-only integration explicitly needs it, and keep it in the
deployment platform's secret store rather than a public or client bundle.

## 5. Create the first administrator

1. Sign up the intended administrator through Supabase Authentication.
2. In the Supabase SQL editor, run this once using the user UUID:

```sql
update public.profiles
set role = 'admin'
where id = 'USER_UUID';
```

After bootstrap, administrators should use the `set_user_role` RPC to assign roles. That RPC records the change in `audit_events` and prevents removal of the final active administrator.

## 6. Configure staff sign-in redirects

In Supabase Authentication URL Configuration, add the deployed website origin
and its `/auth/callback` URL to the allowed redirect URLs. The administration
workspace sends staff a passwordless email link and exchanges the returned code
for a Supabase session before protected inventory records are loaded.

Once signed in, inventory balances, movements, products, purchase orders, and
suppliers load from Supabase. Realtime changes refresh the workspace
automatically.

Purchase-order writes use secured database functions rather than table access.
`create_purchase_order` creates an idempotent multi-line draft, while
`update_purchase_order_status` submits, approves, or cancels it. Approval
records remaining quantities as in transit, receiving moves quantities from in
transit to on hand, and cancellation removes only the unreceived remainder.

Physical counts and return inspections also use secured database functions.
Each count creates a posted session and line tied to its immutable variance
movement. Each inspected return creates a completed return record tied to its
receipt and optional damage movement. Finalized count and return records cannot
be edited or deleted, and the administration workspace loads their history
directly from Supabase.

Customer photos are personal data. New portraits are uploaded to the private
`customer-images` bucket under `<customer UUID>/<object UUID>.<ext>`. Only an
active staff role can read or write those objects, and the portal displays them
through one-hour signed URLs. The database stores the private object path,
never a newly generated public URL. Existing `http://` or `https://` values in
`customers.photo_url` continue to render temporarily for compatibility; follow
the migration and cleanup procedure in `OPERATIONS.md` rather than deleting
legacy public objects during deployment.

Enable Anonymous Sign-Ins for guest shopping. Anonymous customers use the
authenticated database role and are limited by the same ownership policies as
permanent accounts. Add CAPTCHA or Cloudflare Turnstile before public launch to
reduce automated account creation. Enable manual identity linking if customers
should upgrade an anonymous session into an email account without losing their
orders.

The checkout creates payment-intent records for cash on delivery, bKash, Nagad,
or card. Digital methods remain in an awaiting-confirmation state until a
provider-specific server integration verifies the webhook signature and
records its unique event in `payment_webhook_events`.

## 7. Generate authoritative TypeScript types

After linking or starting the local database:

```bash
npx supabase gen types typescript --linked > lib/supabase/database.types.ts
```

The repository includes a checked-in Phase 2 type contract so the website builds before a project is linked. Regenerate it whenever the schema changes.

## 8. Verify the database

For local verification:

```bash
npm run supabase:reset
npm run supabase:test
npm run supabase:lint
```

The tests check the critical schema, RPCs, Row Level Security, movement immutability, and the absence of direct inventory write privileges.

`npm test` validates SQL syntax and source contracts, but it does not execute
the migrations or pgTAP assertions against PostgreSQL. A release is not
database-verified until `supabase:reset`, `supabase:test`, and `supabase:lint`
also pass against a disposable local stack.

## Security rules

- Never expose `SUPABASE_SERVICE_ROLE_KEY` to Next.js client components or Android.
- Do not grant direct balance or movement writes to `anon` or `authenticated`.
- Do not grant storefront roles direct reads on `product_variants`; it contains
  internal weighted cost and replenishment settings. Public catalog reads must
  go through `get_storefront_catalog`.
- Do not make the `private` schema an exposed API schema.
- Do not upload customer media to the public `product-images` bucket or store a
  new public customer-photo URL. Use the customer UUID and the private
  `customer-images` path RPC.
- All inventory clients must create a new UUID idempotency key per intended operation and reuse it only when retrying the same operation.
- Payment webhooks and offline device retries must pass stable idempotency keys.
- Use new reversing movements to correct posted inventory; never modify the movement ledger.
