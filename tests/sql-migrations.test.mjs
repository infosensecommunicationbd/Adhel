import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import PgQueryModule from "pg-query-emscripten";

const migrationsDirectory = new URL("../supabase/migrations/", import.meta.url);
test("all Supabase migrations contain valid PostgreSQL syntax", async () => {
  const migrationFiles = (await readdir(migrationsDirectory))
    .filter((file) => file.endsWith(".sql"))
    .sort();

  assert.ok(migrationFiles.length >= 4);

  const versions = migrationFiles.map((file) => {
    const match = /^(\d{14})_/.exec(file);
    assert.ok(match, `${file} must start with a 14-digit migration version`);
    return match[1];
  });
  assert.equal(
    new Set(versions).size,
    versions.length,
    "Supabase migration versions must be unique",
  );

  for (const file of migrationFiles) {
    const parser = await new PgQueryModule();
    const sql = await readFile(new URL(file, migrationsDirectory), "utf8");
    const result = parser.parse(sql);

    assert.equal(
      result.error,
      null,
      `${file}: ${result.error?.message ?? result.stderr_buffer}`,
    );
    assert.ok(
      result.parse_tree?.stmts?.length > 0,
      `${file} should contain SQL statements`,
    );
  }
});

test("the Supabase seed file contains valid PostgreSQL syntax", async () => {
  const parser = await new PgQueryModule();
  const sql = await readFile(
    new URL("../supabase/seed.sql", import.meta.url),
    "utf8",
  );
  const result = parser.parse(sql);

  assert.equal(
    result.error,
    null,
    result.error?.message ?? result.stderr_buffer,
  );
  assert.ok(result.parse_tree?.stmts?.length > 0);
});

test("all pgTAP database tests contain valid PostgreSQL syntax", async () => {
  const testDirectory = new URL("../supabase/tests/", import.meta.url);
  const testFiles = (await readdir(testDirectory))
    .filter((file) => file.endsWith(".sql"))
    .sort();

  for (const file of testFiles) {
    const parser = await new PgQueryModule();
    const sql = await readFile(new URL(file, testDirectory), "utf8");
    const result = parser.parse(sql);

    assert.equal(
      result.error,
      null,
      `${file}: ${result.error?.message ?? result.stderr_buffer}`,
    );
    assert.ok(result.parse_tree?.stmts?.length > 0);
  }
});

test("inventory administration adds an atomic catalog-item function", async () => {
  const migration = await readFile(
    new URL(
      "../supabase/migrations/20260727000500_inventory_admin.sql",
      import.meta.url,
    ),
    "utf8",
  );

  assert.match(migration, /private\.create_catalog_item/);
  assert.match(migration, /private\.post_physical_count/);
  assert.match(migration, /private\.inspect_return/);
  assert.match(migration, /security definer/i);
  assert.match(migration, /insert into public\.inventory_balances/i);
  assert.match(migration, /grant execute[\s\S]+to authenticated/i);
});

test("customer commerce reserves stock and records payment state atomically", async () => {
  const migration = await readFile(
    new URL(
      "../supabase/migrations/20260727000600_customer_commerce.sql",
      import.meta.url,
    ),
    "utf8",
  );

  assert.match(migration, /private\.place_order/);
  assert.match(migration, /private\.reserve_order_item/);
  assert.match(migration, /private\.cancel_order/);
  assert.match(migration, /private\.release_reservation/);
  assert.match(migration, /private\.update_order_status/);
  assert.match(migration, /private\.fulfill_reservation/);
  assert.match(migration, /create table public\.payment_webhook_events/);
  assert.match(migration, /idempotency_key uuid not null unique/);
});

test("inventory mutations lock balances and preserve one immutable movement", async () => {
  const [schema, functions, transactionTests] = await Promise.all([
    readFile(
      new URL(
        "../supabase/migrations/20260727000200_core_schema.sql",
        import.meta.url,
      ),
      "utf8",
    ),
    readFile(
      new URL(
        "../supabase/migrations/20260727000300_inventory_functions.sql",
        import.meta.url,
      ),
      "utf8",
    ),
    readFile(
      new URL(
        "../supabase/tests/002_inventory_transactions.test.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  ]);

  assert.match(schema, /idempotency_key uuid not null unique/);
  assert.match(functions, /stock_movements_are_immutable/);
  assert.match(functions, /on conflict \(idempotency_key\) do nothing/i);
  assert.match(functions, /from public\.inventory_operations[\s\S]+for update/i);
  assert.match(functions, /from public\.inventory_balances[\s\S]+for update/i);
  assert.match(functions, /insert into public\.stock_movements/i);
  assert.match(functions, /private\.dispose_damaged_stock/i);
  assert.match(functions, /'damage_disposal'/i);
  assert.match(functions, /private\.set_user_role/i);
  assert.match(functions, /event_type[\s\S]+'user_role_changed'/i);
  assert.match(functions, /final active administrator cannot be removed/i);
  assert.match(functions, /new_available < 0[\s\S]+not p_allow_negative_available/i);
  assert.match(transactionTests, /a repeated idempotency key returns the original result/i);
  assert.match(transactionTests, /stored balance equals the immutable movement ledger/i);
  assert.match(transactionTests, /damaged-stock disposal creates one immutable movement/i);
  assert.match(transactionTests, /a manager cannot change another user role/i);
  assert.match(transactionTests, /the final active administrator cannot remove their own access/i);
});

test("purchase orders are created and advanced through secured idempotent functions", async () => {
  const [migration, transactionTests] = await Promise.all([
    readFile(
      new URL(
        "../supabase/migrations/20260727000700_purchase_order_workflow.sql",
        import.meta.url,
      ),
      "utf8",
    ),
    readFile(
      new URL(
        "../supabase/tests/003_purchase_order_workflow.test.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  ]);

  assert.match(migration, /create table public\.purchase_order_operations/i);
  assert.match(migration, /idempotency_key uuid not null unique/i);
  assert.match(migration, /private\.create_purchase_order/i);
  assert.match(migration, /private\.update_purchase_order_status/i);
  assert.match(migration, /purchase_order_operations_are_immutable/i);
  assert.match(migration, /'transfer_in'[\s\S]+v_remaining/i);
  assert.match(migration, /'receipt'[\s\S]+-p_quantity/i);
  assert.match(migration, /drop policy if exists purchase_orders_manager_write/i);
  assert.match(transactionTests, /approval records the ordered quantity as in-transit stock/i);
  assert.match(transactionTests, /incoming balance equals the immutable movement ledger/i);
});

test("physical counts and returns persist secured immutable audit records", async () => {
  const [migration, transactionTests, adminSource] = await Promise.all([
    readFile(
      new URL(
        "../supabase/migrations/20260727000800_inventory_records.sql",
        import.meta.url,
      ),
      "utf8",
    ),
    readFile(
      new URL(
        "../supabase/tests/004_inventory_records.test.sql",
        import.meta.url,
      ),
      "utf8",
    ),
    readFile(new URL("../lib/supabase/admin.ts", import.meta.url), "utf8"),
  ]);

  assert.match(migration, /insert into public\.stock_counts/i);
  assert.match(migration, /insert into public\.stock_count_items/i);
  assert.match(migration, /insert into public\.returns/i);
  assert.match(migration, /insert into public\.return_items/i);
  assert.match(migration, /Posted stock counts are immutable/i);
  assert.match(migration, /Completed returns are immutable/i);
  assert.match(migration, /revoke insert, update, delete on public\.stock_counts/i);
  assert.match(migration, /revoke insert, update, delete on public\.returns/i);
  assert.match(transactionTests, /a repeated physical count returns the original result/i);
  assert.match(transactionTests, /a repeated return inspection returns its original result/i);
  assert.match(transactionTests, /authenticated clients cannot insert stock-count records directly/i);
  assert.match(adminSource, /client\s*\.from\(\s*"returns"\s*\)/);
});

test("the hero banner migration secures the banner tables and both RPCs", async () => {
  const [migration, heroSource] = await Promise.all([
    readFile(
      new URL(
        "../supabase/migrations/20260727001000_hero_banners.sql",
        import.meta.url,
      ),
      "utf8",
    ),
    readFile(new URL("../lib/supabase/hero-banner.ts", import.meta.url), "utf8"),
  ]);

  assert.match(migration, /create table public\.hero_banner_settings/i);
  assert.match(migration, /create table public\.hero_banner_slides/i);
  assert.match(migration, /create unique index hero_banner_settings_singleton/i);
  assert.match(migration, /security definer/i);
  assert.match(migration, /hero_banner_slides_public_read/i);
  assert.match(migration, /hero_banner_slides_manager_write/i);
  assert.match(migration, /is_active or \(select private\.is_staff\(\)\)/i);

  // The storefront reads the banner before a shopper session exists.
  assert.match(
    migration,
    /grant execute on function public\.get_hero_banner_config\(\) to anon, authenticated/i,
  );
  // Saving must stay behind a session, and behind a role check inside it.
  assert.match(
    migration,
    /revoke all on function public\.save_hero_banner_config\(jsonb, jsonb\)\s*\n\s*from public, anon/i,
  );
  assert.match(
    migration,
    /Only an administrator or manager can edit the hero banner/i,
  );
  // Order comes from the payload's position, never from the client.
  assert.match(migration, /with ordinality/i);
  assert.match(migration, /alter table public\.hero_banner_slides replica identity full/i);
  // The bucket the admin uploads artwork into.
  assert.match(migration, /'hero-banners'/);
  assert.match(migration, /image\/webp/);

  assert.match(heroSource, /client\.rpc\("get_hero_banner_config"\)/);
  assert.match(heroSource, /client\.rpc\("save_hero_banner_config"/);
});

test("the anon-facing catalog read runs as its owner", async () => {
  const migration = await readFile(
    new URL(
      "../supabase/migrations/20260727001100_storefront_catalog_anon_read.sql",
      import.meta.url,
    ),
    "utf8",
  );

  /* anon holds no usage on schema private, so an invoker wrapper cannot reach
     the definer function it delegates to. Both functions granted to anon must
     therefore be definer themselves. */
  assert.match(
    migration,
    /create or replace function public\.get_storefront_catalog\(\)[\s\S]{0,200}security definer/i,
  );
  assert.match(
    migration,
    /grant execute on function public\.get_storefront_catalog\(\) to anon, authenticated/i,
  );
  assert.match(migration, /set search_path = ''/);
});

/* This asserted against 20260806001000 for months, which is a file that can
   never change — so it passed for the whole fortnight every product page was
   rendering an empty Overview, and it passed again while the same rebuild's
   other casualty, the fulfilment-location scope, was live. What matters is
   the body that ends up installed, so walk the migrations in order and hold
   the last definition to both invariants. */
test("the live storefront catalog carries the database product description", async () => {
  const files = (await readdir(migrationsDirectory))
    .filter((file) => file.endsWith(".sql"))
    .sort();
  let migration = null;
  for (const file of files) {
    const sql = await readFile(new URL(file, migrationsDirectory), "utf8");
    const start = sql.indexOf(
      "create or replace function private.get_storefront_catalog()",
    );
    if (start === -1) continue;
    const end = sql.indexOf("$$;", start);
    migration = sql.slice(start, end === -1 ? undefined : end);
  }
  assert.ok(migration, "no migration defines private.get_storefront_catalog");
  /* Stock on a product card has to describe the location checkout reserves
     from, or the card advertises what the basket cannot sell. */
  assert.match(migration, /default_fulfillment_location_id\(\)/);
  assert.doesNotMatch(migration, /sum\(ib\.available\)/);

  const catalogSource = await readFile(
    new URL("../lib/supabase/catalog.ts", import.meta.url),
    "utf8",
  );
  const statusSource = await readFile(
    new URL("../app/api/system/status/route.ts", import.meta.url),
    "utf8",
  );

  assert.match(migration, /'description', entry\.description/);
  assert.match(migration, /p\.description/);
  assert.match(migration, /p\.status = 'active'/);
  assert.match(migration, /v\.status = 'active'/);
  assert.match(catalogSource, /description: item\.description \?\? undefined/);
  assert.doesNotMatch(catalogSource, /authored\?\.(?:compareAt|category|brand|image|rating|reviews|description)/);
  assert.match(statusSource, /rpc\("get_storefront_catalog"\)/);
  assert.match(statusSource, /rpc\("get_hero_banner_config"\)/);
  assert.match(statusSource, /rpc\("get_homepage_sections"\)/);
  assert.match(statusSource, /Array\.isArray\(catalog\)/);
});

test("product costs are readable only by staff, not storefront clients", async () => {
  const migration = await readFile(
    new URL(
      "../supabase/migrations/20260806001100_product_variants_staff_only_read.sql",
      import.meta.url,
    ),
    "utf8",
  );

  assert.match(
    migration,
    /drop policy if exists variants_public_read on public\.product_variants/i,
  );
  assert.match(migration, /create policy variants_staff_read/i);
  assert.match(
    migration,
    /on public\.product_variants for select\s+to authenticated\s+using \(\(select private\.is_staff\(\)\)\)/i,
  );
  assert.match(
    migration,
    /revoke select on public\.product_variants from anon/i,
  );
  assert.doesNotMatch(
    migration,
    /grant select on public\.product_variants to anon/i,
  );
});

/* The flat `> 999` line cap has now been reverted twice by migrations that
   rebuilt a function from an older body — first create_staff_sale and
   update_staff_order, then place_order — each time leaving set_cart_item
   unit-aware and the checkout path not, so a basket the cart accepts is
   refused at payment. This walks the migrations in order and fails if the
   last thing to touch any of the four quantity functions put the flat cap
   back, which is the only way that regression can reach the shop again. */
test("every quantity function keeps the unit-aware line cap", async () => {
  const files = (await readdir(migrationsDirectory))
    .filter((file) => file.endsWith(".sql"))
    .sort();

  const signatures = {
    "private.set_cart_item": "private.set_cart_item(text,numeric)",
    "private.place_order":
      "private.place_order(jsonb,text,text,text,jsonb,text,text,uuid)",
    "private.create_staff_sale":
      "private.create_staff_sale(text,text,text,jsonb,text,jsonb,text,uuid)",
    "private.update_staff_order":
      "private.update_staff_order(uuid,text,text,text,text,text,jsonb,uuid)",
  };
  /* Whether each function is unit-aware as of the migration last read. */
  const unitAware = new Map(Object.keys(signatures).map((fn) => [fn, false]));

  for (const file of files) {
    const sql = await readFile(new URL(file, migrationsDirectory), "utf8");

    /* A fresh body replaces whatever was installed, cap and all. */
    for (const [fn] of unitAware) {
      const start = sql.indexOf(`create or replace function ${fn}(`);
      if (start === -1) continue;
      const end = sql.indexOf("\n$$;", start);
      const body = sql.slice(start, end === -1 ? undefined : end);
      unitAware.set(fn, /max_stored_sale_quantity/.test(body));
    }

    /* An in-place pg_get_functiondef rewrite patches without redefining. */
    if (sql.includes("private.max_stored_sale_quantity")) {
      for (const [fn, signature] of Object.entries(signatures)) {
        if (sql.includes(`'${signature}'`)) unitAware.set(fn, true);
      }
    }
  }

  for (const [fn, patched] of unitAware) {
    assert.ok(
      patched,
      `${fn} lost the unit-aware line cap: the last migration to define it uses the flat > 999 limit, so anything stocked in g or ml is unsellable above 999 of its stored unit. Re-apply the predicate in a new migration instead of rebuilding the body from an older one.`,
    );
  }
});

/* A purchase order is how a product that is not yet on sale gets its first
   stock. Refusing retired or draft products at any of the three steps left
   drafts that could be saved but never confirmed. */
test("purchase orders accept products at any status and receiving activates them", async () => {
  const migration = await readFile(
    new URL(
      "../supabase/migrations/20260906000100_purchase_orders_for_inactive_products.sql",
      import.meta.url,
    ),
    "utf8",
  );

  for (const fn of [
    "create_purchase_order",
    "update_purchase_order",
    "apply_inventory_change",
    "receive_purchase_order_item",
  ]) {
    assert.match(migration, new RegExp(`create or replace function private\\.${fn}\\(`));
  }
  assert.doesNotMatch(migration, /A purchase-order variant is not active/);
  assert.match(migration, /A purchase-order variant does not exist/);
  assert.match(
    migration,
    /p_reference_type = 'purchase_order'[\s\S]+?from public\.purchase_order_items poi/,
  );
  assert.match(migration, /'product\.activated_by_receipt'/);
  assert.match(
    migration,
    /update public\.product_variants\s+set status = 'active'/,
  );
  assert.match(migration, /update public\.products\s+set status = 'active'/);
  /* Adjustments and fresh reservations on a retired product stay refused. */
  assert.match(migration, /message = 'The product variant is not active'/);
});

/* The owner could edit only a draft and delete nothing. A submitted order has
   moved no stock, so it is as editable as a draft; deletion is admin-only and
   stops at any order whose stock has already been recorded. */
test("purchase orders can be edited while submitted and deleted by an admin", async () => {
  const migration = await readFile(
    new URL(
      "../supabase/migrations/20260906000200_purchase_order_edit_and_delete.sql",
      import.meta.url,
    ),
    "utf8",
  );

  assert.match(migration, /create or replace function private\.update_purchase_order\(/);
  assert.match(migration, /create or replace function private\.delete_purchase_order\(/);
  assert.match(migration, /create or replace function public\.delete_purchase_order\(/);

  /* The edit guard admits both statuses and the old message is gone. */
  assert.match(migration, /v_order\.status not in \('draft', 'submitted'\)/);
  assert.match(migration, /Only a draft or submitted purchase order can be edited/);
  assert.doesNotMatch(migration, /Only a draft purchase order can be edited/);

  const deleteFn = migration.slice(
    migration.indexOf("create or replace function private.delete_purchase_order("),
  );
  assert.match(deleteFn, /has_any_role\(array\['admin'::public\.app_role\]\)/);
  assert.match(deleteFn, /Only an administrator can delete purchase orders/);
  assert.match(deleteFn, /status in \('approved', 'partially_received'\)/);
  assert.match(deleteFn, /from public\.purchase_order_receipts/);
  assert.match(deleteFn, /'purchase_order\.deleted'/);
  assert.match(
    deleteFn,
    /grant execute on function public\.delete_purchase_order\(uuid\)\s+to authenticated/,
  );
});

/* Every storefront visitor was signed in anonymously on page load, and the
   signup trigger answered each new auth user with a customers row — two
   hundred "Unnamed customer" records with no orders. A browser session is
   not a customer: the trigger now skips anonymous users, and place_order
   creates the row the moment a guest actually orders. */
test("guest customers are created at checkout, not at page load", async () => {
  const migration = await readFile(
    new URL(
      "../supabase/migrations/20260906000300_guest_customers_at_checkout.sql",
      import.meta.url,
    ),
    "utf8",
  );

  assert.match(migration, /create or replace function private\.handle_new_auth_user\(\)/);
  assert.match(migration, /create or replace function private\.place_order\(/);
  assert.match(migration, /is_anonymous/);
  assert.match(migration, /insert into public\.customers/);

  /* The trigger still gives every auth user a profile — commerce_operations
     restricts on actor_id — but only a real signup gets a customers row. */
  const trigger = migration.slice(
    migration.indexOf("create or replace function private.handle_new_auth_user()"),
    migration.indexOf("create or replace function private.place_order("),
  );
  assert.match(trigger, /insert into public\.profiles/);
  assert.match(
    trigger,
    /if not coalesce\(new\.is_anonymous, false\) then\s+insert into public\.customers/,
  );

  /* place_order adopts an unlinked row by email or inserts one; the old
     "not found" refusal is gone, and it never writes an email another
     customer already holds, so the unique index cannot fail a checkout. */
  const placeOrder = migration.slice(
    migration.indexOf("create or replace function private.place_order("),
  );
  assert.doesNotMatch(placeOrder, /The customer profile was not found/);
  assert.match(placeOrder, /where lower\(c\.email\) = v_email\s+and c\.user_id is null/);
  assert.match(placeOrder, /insert into public\.customers \(user_id, email, full_name, phone\)/);
  assert.match(placeOrder, /where c\.id <> v_customer_id\s+and lower\(c\.email\) = v_email/);
  /* Rebuilding from 20260812's text alone would revert the unit-aware cap. */
  assert.match(placeOrder, /private\.max_stored_sale_quantity/);
  assert.doesNotMatch(placeOrder, /\(item ->> 'quantity'\)::numeric > 999/);
  assert.match(
    placeOrder,
    /revoke all on function private\.place_order\([\s\S]{0,80}\) from public, anon, authenticated/,
  );
  assert.doesNotMatch(placeOrder, /function public\.place_order/);
});

/* Deleting used to be refused the moment a product had been sold or a
   customer had ordered, and a vendor, category or coupon vanished with no
   trace at all. Everything now goes through a function that snapshots the
   record into the trash first, where it can be restored for 30 days. */
test("every staff delete goes through the trash and can be restored", async () => {
  const migration = await readFile(
    new URL("../supabase/migrations/20261112000300_trash_bin.sql", import.meta.url),
    "utf8",
  );
  const nightly = await readFile(
    new URL("../supabase/migrations/20261112000400_trash_nightly_purge.sql", import.meta.url),
    "utf8",
  );

  assert.match(migration, /create table public\.trash_items/);
  assert.match(migration, /interval '30 days'/);
  assert.match(migration, /create policy trash_items_manager_read/);
  for (const fn of [
    "delete_catalog_item",
    "delete_staff_customer_by_id",
    "delete_supplier",
    "delete_category",
    "delete_coupon",
    "delete_staff_order",
    "delete_purchase_order",
  ]) {
    const start = migration.indexOf(`create or replace function private.${fn}(`);
    assert.ok(start >= 0, `${fn} is not defined`);
    const body = migration.slice(start, migration.indexOf("$function$;", start));
    assert.match(body, /insert into public\.trash_items/, `${fn} does not file into the trash`);
  }
  /* The old refusals are gone: sales lines are unlinked, orders move to the
     stand-in customer, purchase orders to the stand-in vendor. */
  assert.doesNotMatch(migration, /cannot be deleted\. Hide it instead/);
  assert.doesNotMatch(migration, /delete their orders first/);
  assert.match(migration, /alter table public\.order_items alter column variant_id drop not null/);
  assert.match(migration, /alter table public\.return_items alter column variant_id drop not null/);
  assert.match(migration, /phone = 'deleted-customer'/);
  assert.match(migration, /vendor_group = 'deleted-vendor'/);
  /* Restore and the two ways out. */
  assert.match(migration, /create or replace function private\.restore_from_trash\(p_trash_id uuid\)/);
  assert.match(migration, /jsonb_populate_record\(null::public\.%I, \$1\)/);
  assert.match(migration, /is_generated = 'NEVER'/);
  assert.match(migration, /create or replace function private\.purge_trash_item\(p_trash_id uuid\)/);
  assert.match(migration, /create or replace function private\.empty_trash\(\)/);
  assert.match(migration, /create or replace function private\.purge_expired_trash\(\)/);
  assert.match(migration, /adhel\.trash_bypass/);
  /* Shoppers never see the trash, and only signed-in staff reach the RPCs. */
  assert.match(migration, /revoke execute on function public\.list_trash\(\) from public, anon/);
  assert.match(migration, /revoke execute on function public\.restore_from_trash\(uuid\) from public, anon/);
  assert.doesNotMatch(migration, /grant select on public\.trash_items to anon/);
  /* The nightly purge is scheduled inside the database. */
  assert.match(nightly, /create extension if not exists pg_cron/);
  assert.match(nightly, /cron\.schedule\(/);
  assert.match(nightly, /private\.purge_expired_trash\(\)/);
});
