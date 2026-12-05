import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  allowedStaffOrderStatusChanges,
  canEditStaffOrderStatus,
  hasOutstandingOrderPayment,
} from "../app/staff-portal/admin-data.ts";
import { toStoredQuantity } from "../lib/quantity-units.ts";
import { batchPostgrestFilterValues } from "../lib/supabase/pagination.ts";

test("order editing matches the exact update_staff_order status constraint", () => {
  const statuses = [
    "draft",
    "pending_payment",
    "paid",
    "processing",
    "partially_fulfilled",
    "fulfilled",
    "cancelled",
    "refunded",
  ];

  assert.deepEqual(
    statuses.filter((status) => canEditStaffOrderStatus(status)),
    ["pending_payment", "paid", "processing", "fulfilled"],
  );
});

test("status actions preserve terminal and partial states and do not roll back settled payments", () => {
  assert.deepEqual(
    allowedStaffOrderStatusChanges({
      status: "partially_fulfilled",
      paymentStatus: "pending",
    }),
    ["fulfilled"],
  );
  for (const status of ["draft", "cancelled", "refunded"]) {
    assert.deepEqual(
      allowedStaffOrderStatusChanges({ status, paymentStatus: null }),
      [],
    );
  }
  assert.deepEqual(
    allowedStaffOrderStatusChanges({ status: "paid", paymentStatus: "paid" }),
    ["processing"],
  );
  assert.deepEqual(
    allowedStaffOrderStatusChanges({
      status: "processing",
      paymentStatus: "authorized",
    }),
    ["paid", "fulfilled", "cancelled"],
  );
  assert.deepEqual(
    allowedStaffOrderStatusChanges({
      status: "processing",
      paymentStatus: "created",
    }),
    ["pending_payment", "paid", "fulfilled", "cancelled"],
  );
});

test("missing payment data is not presented as an unpaid or due record", () => {
  assert.equal(
    hasOutstandingOrderPayment({ status: "processing", paymentStatus: null }),
    false,
  );
  assert.equal(
    hasOutstandingOrderPayment({
      status: "processing",
      paymentStatus: "created",
    }),
    true,
  );
  assert.equal(
    hasOutstandingOrderPayment({ status: "refunded", paymentStatus: "pending" }),
    false,
  );
});

test("weighted, volume, and count edits convert to the stored variant unit", () => {
  assert.equal(toStoredQuantity(304, "g", "kg"), 0.304);
  assert.equal(toStoredQuantity(750, "ml", "ltr"), 0.75);
  assert.equal(toStoredQuantity(1, "dozen", "piece"), 12);
  assert.equal(toStoredQuantity(1, "piece", "dozen"), 0.083);
});

test("PostgREST ID filters are deduplicated, sorted, and URL-safe", () => {
  const ids = Array.from(
    { length: 51 },
    (_, index) => `order-${String(50 - index).padStart(3, "0")}`,
  );
  const batches = batchPostgrestFilterValues([...ids, ids[0], ""]);

  assert.deepEqual(batches.map((batch) => batch.length), [50, 1]);
  assert.deepEqual(batches.flat(), [...ids].sort());
  assert.throws(
    () => batchPostgrestFilterValues(ids, 0),
    /positive integer/,
  );
});

test("order loaders, editor, and database unit guard are wired together", async () => {
  const [adminSource, portalSource, databaseTypes, migration] = await Promise.all([
    readFile(new URL("../lib/supabase/admin.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/staff-portal/page.tsx", import.meta.url), "utf8"),
    readFile(
      new URL("../lib/supabase/database.types.ts", import.meta.url),
      "utf8",
    ),
    readFile(
      new URL(
        "../supabase/migrations/20260806001600_lock_ordered_variant_units.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  ]);

  assert.match(adminSource, /id, variant_id, product_name/);
  assert.match(adminSource, /\.select\("id, unit_name"\)/);
  assert.match(adminSource, /loadAllPages\("Product variants"[\s\S]{0,220}\.eq\("status", "active"\)/);
  assert.match(adminSource, /batchPostgrestFilterValues\(variantIds\)/);
  assert.match(adminSource, /batchPostgrestFilterValues\(orderIds\)/);
  assert.match(adminSource, /loadAllPages\(\s*`Load order item units/);
  assert.match(adminSource, /loadAllPages\(\s*`Load purchase history/);
  assert.match(adminSource, /\.in\("id", batch\)[\s\S]{0,120}\.order\("id"\)[\s\S]{0,80}\.range\(from, to\)/);
  assert.match(adminSource, /\.in\("order_id", batch\)[\s\S]{0,120}\.order\("order_id"\)[\s\S]{0,80}\.order\("id"\)[\s\S]{0,80}\.range\(from, to\)/);
  /* A line whose product is in the trash has no variant to ask; every other
     line still takes its unit from the variant, never a guess. */
  assert.match(adminSource, /unitName: \(row\.variant_id \? units\.get\(row\.variant_id\) : undefined\) \?\? "unit"/);
  assert.doesNotMatch(adminSource, /client\.rpc\("get_staff_orders"\)/);
  assert.match(adminSource, /async function loadStaffOrdersFromTables/);
  assert.match(adminSource, /\.from\("orders"\)[\s\S]{0,260}\.range\(from, to\)/);
  assert.match(adminSource, /\.from\("customers"\)[\s\S]{0,220}\.range\(from, to\)/);
  assert.match(adminSource, /\.from\("order_items"\)[\s\S]{0,260}\.range\(from, to\)/);
  assert.match(adminSource, /\.from\("payment_intents"\)[\s\S]{0,360}\.range\(from, to\)/);
  assert.match(adminSource, /return loadStaffOrdersFromTables\(client\)/);
  assert.match(adminSource, /payment_method: payment\?\.provider \?\? null/);
  assert.match(adminSource, /payment_status: payment\?\.status \?\? null/);
  assert.match(adminSource, /customer: customerName\?\.trim\(\) \?\? null/);
  assert.match(adminSource, /a referenced customer is unavailable/);
  assert.doesNotMatch(adminSource, /Guest customer/);
  assert.doesNotMatch(
    adminSource,
    /apply the staff orders pagination migration to load complete order data/,
  );

  assert.match(databaseTypes, /\n\s+orders: \{[\s\S]{0,900}Insert: never;/);

  assert.match(portalSource, /status: order\.status/);
  assert.match(portalSource, /paymentMethod: order\.payment_method\?\.trim\(\) \|\| null/);
  assert.match(portalSource, /paymentStatus: order\.payment_status\?\.trim\(\) \|\| null/);
  assert.match(portalSource, /<QuantityUnitControl/);
  assert.match(portalSource, /baseUnit=\{row\.baseUnit\}/);
  assert.match(portalSource, /canEditStaffOrderStatus\(order\.status\)/);
  assert.match(portalSource, /const saleInventory = useMemo\([\s\S]{0,140}inventory\.filter\(\(item\) => item\.published\)/);
  assert.match(portalSource, /inventory=\{saleInventory\}[\s\S]{0,80}name="saleBrowser"/);
  assert.match(portalSource, /const addable = inventory\.filter\(\s*\(item\) => item\.published && !usedSkus\.has/);
  assert.match(portalSource, /current \?\?[\s\S]{0,40}lines\.map\(\(line\)/);
  assert.doesNotMatch(portalSource, /aggregateMonthly\(/);
  assert.match(portalSource, /Monthly report unavailable/);
  assert.match(portalSource, /No estimates are shown/);
  assert.doesNotMatch(portalSource, /order\.status === "partially_fulfilled"[\s\S]{0,80}\? "processing"/);
  assert.doesNotMatch(portalSource, /order\.payment_method \|\| "cash_on_delivery"/);

  assert.match(migration, /before update of unit_name on public\.product_variants/i);
  assert.match(migration, /from public\.inventory_balances ib/i);
  assert.match(migration, /from public\.stock_movements sm/i);
  assert.match(migration, /from public\.purchase_order_items poi/i);
  assert.match(migration, /from public\.shopping_cart_items sci/i);
  assert.match(migration, /from public\.order_items oi[\s\S]*oi\.variant_id = old\.id/i);
  assert.match(migration, /unit cannot change after a product variant has quantity history or stock/i);
});
