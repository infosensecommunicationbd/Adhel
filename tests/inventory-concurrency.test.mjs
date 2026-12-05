import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import pg from "pg";

const { Client } = pg;
const connectionString = process.env.INVENTORY_TEST_DATABASE_URL;
const allowMutation = process.env.INVENTORY_TEST_ALLOW_MUTATION === "1";
const skipReason = !connectionString
  ? "Set INVENTORY_TEST_DATABASE_URL to a disposable Supabase test database."
  : !allowMutation
    ? "Set INVENTORY_TEST_ALLOW_MUTATION=1 after confirming the database is disposable."
    : false;

function client() {
  return new Client({ connectionString });
}

async function authenticate(connection, userId) {
  await connection.query(
    "select set_config('request.jwt.claims', $1, false)",
    [JSON.stringify({ sub: userId, role: "authenticated" })],
  );
}

test(
  "concurrent deductions serialize and duplicate operations create one movement",
  { skip: skipReason, timeout: 30_000 },
  async (context) => {
    const admin = client();
    const first = client();
    const second = client();
    await Promise.all([admin.connect(), first.connect(), second.connect()]);
    context.after(async () => {
      await Promise.allSettled([admin.end(), first.end(), second.end()]);
    });

    const userId = randomUUID();
    const locationId = randomUUID();
    const productId = randomUUID();
    const variantId = randomUUID();
    const initialOperationId = randomUUID();
    const duplicateOperationId = randomUUID();
    const referenceId = randomUUID();
    const email = `inventory-concurrency-${userId}@adhel.local`;

    await admin.query(
      `
        insert into auth.users (
          instance_id, id, aud, role, email, encrypted_password,
          email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
          created_at, updated_at
        )
        values (
          '00000000-0000-0000-0000-000000000000', $1,
          'authenticated', 'authenticated', $2, '', now(),
          '{"provider":"email","providers":["email"]}'::jsonb,
          '{"full_name":"Concurrency Test"}'::jsonb,
          now(), now()
        );
        update public.profiles set role = 'admin' where id = $1;
      `,
      [userId, email],
    );
    await admin.query(
      `
        insert into public.inventory_locations (id, code, name)
        values ($1, $2, 'Concurrency Test Location');
        insert into public.products (id, name, slug, status)
        values ($3, 'Concurrency Test Product', $4, 'active');
        insert into public.product_variants (
          id, product_id, name, sku, status
        )
        values ($5, $3, 'Default', $6, 'active');
        insert into public.inventory_balances (variant_id, location_id)
        values ($5, $1);
      `,
      [
        locationId,
        `TEST-${locationId.slice(0, 8)}`,
        productId,
        `concurrency-${productId}`,
        variantId,
        `TEST-${variantId.slice(0, 8)}`,
      ],
    );

    await Promise.all([
      authenticate(first, userId),
      authenticate(second, userId),
    ]);

    await first.query(
      `
        select public.receive_stock(
          $1, $2, 10, 'concurrency_test', $3, 'Initial receipt', $4
        )
      `,
      [variantId, locationId, referenceId, initialOperationId],
    );

    const deductions = await Promise.allSettled([
      first.query(
        "select public.adjust_inventory($1, $2, -7, $3, 'Concurrent deduction A', $4, false)",
        [variantId, locationId, randomUUID(), randomUUID()],
      ),
      second.query(
        "select public.adjust_inventory($1, $2, -7, $3, 'Concurrent deduction B', $4, false)",
        [variantId, locationId, randomUUID(), randomUUID()],
      ),
    ]);

    assert.equal(
      deductions.filter((result) => result.status === "fulfilled").length,
      1,
      "exactly one deduction should succeed",
    );
    const rejected = deductions.find((result) => result.status === "rejected");
    assert.equal(rejected?.reason?.code, "23514");

    const duplicateReferenceId = randomUUID();
    const duplicateCalls = await Promise.all([
      first.query(
        "select public.receive_stock($1, $2, 5, 'concurrency_test', $3, 'Duplicate retry', $4) as result",
        [variantId, locationId, duplicateReferenceId, duplicateOperationId],
      ),
      second.query(
        "select public.receive_stock($1, $2, 5, 'concurrency_test', $3, 'Duplicate retry', $4) as result",
        [variantId, locationId, duplicateReferenceId, duplicateOperationId],
      ),
    ]);

    const idempotentFlags = duplicateCalls
      .map((result) => result.rows[0].result.idempotent)
      .sort();
    assert.deepEqual(idempotentFlags, [false, true]);

    const verification = await admin.query(
      `
        select
          b.on_hand,
          b.available,
          (
            select count(*)
            from public.stock_movements sm
            where sm.idempotency_key = $3
          ) as duplicate_movement_count,
          (
            select coalesce(sum(sm.on_hand_delta), 0)
            from public.stock_movements sm
            where sm.variant_id = $1 and sm.location_id = $2
          ) as ledger_on_hand
        from public.inventory_balances b
        where b.variant_id = $1 and b.location_id = $2
      `,
      [variantId, locationId, duplicateOperationId],
    );

    assert.equal(verification.rows[0].on_hand, "8.000");
    assert.equal(verification.rows[0].available, "8.000");
    assert.equal(verification.rows[0].duplicate_movement_count, "1");
    assert.equal(verification.rows[0].ledger_on_hand, "8.000");
  },
);
