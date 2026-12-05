import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  TRASH_KINDS,
  TRASH_RETENTION_DAYS,
  daysUntilPurge,
  describeRestore,
  describeTrashExpiry,
  toTrashItem,
  toTrashRestoreResult,
  trashKindLabel,
} from "../lib/supabase/trash.ts";

const row = (changes = {}) => ({
  id: "t1",
  kind: "product",
  record_id: "p1",
  label: "Eggs",
  detail: "ADM-EGG-DEFA",
  deleted_at: "2026-11-12T10:00:00.000Z",
  expires_at: "2026-12-12T10:00:00.000Z",
  deleted_by: "Adhel Mart Staff",
  row_count: 14,
  ...changes,
});

test("every kind the database can file has a label", () => {
  assert.equal(TRASH_KINDS.length, 7);
  for (const kind of TRASH_KINDS) assert.ok(trashKindLabel(kind).length > 0, kind);
  assert.equal(trashKindLabel("purchase_order"), "Purchase order");
  assert.equal(TRASH_RETENTION_DAYS, 30);
});

/* A malformed row is dropped, never shown as a half-empty line the operator
   might restore blind. */
test("list rows are checked before they are shown", () => {
  const item = toTrashItem(row());
  assert.ok(item);
  assert.equal(item.kind, "product");
  assert.equal(item.recordId, "p1");
  assert.equal(item.rowCount, 14);
  assert.equal(item.deletedBy, "Adhel Mart Staff");
  assert.equal(toTrashItem(row({ kind: "widget" })), null);
  assert.equal(toTrashItem(row({ id: 7 })), null);
  assert.equal(toTrashItem(row({ expires_at: null })), null);
  assert.equal(toTrashItem(null), null);
  assert.equal(toTrashItem(row({ label: "  " })).label, "(unnamed)");
  assert.equal(toTrashItem(row({ row_count: "x" })).rowCount, 0);
  assert.equal(toTrashItem(row({ deleted_by: null })).deletedBy, "");
});

test("the days left never go negative and read naturally", () => {
  const item = { expiresAt: "2026-12-12T10:00:00.000Z" };
  assert.equal(daysUntilPurge(item, new Date("2026-11-12T10:00:00.000Z")), 30);
  assert.equal(daysUntilPurge(item, new Date("2026-12-11T12:00:00.000Z")), 1);
  assert.equal(daysUntilPurge(item, new Date("2026-12-13T00:00:00.000Z")), 0);
  assert.equal(describeTrashExpiry(item, new Date("2026-11-12T10:00:00.000Z")), "Gone in 30 days");
  assert.equal(describeTrashExpiry(item, new Date("2026-12-11T12:00:00.000Z")), "Gone tomorrow");
  assert.equal(describeTrashExpiry(item, new Date("2027-01-01T00:00:00.000Z")), "Gone at the next purge");
  assert.equal(daysUntilPurge({ expiresAt: "not a date" }), 0);
});

test("a restore result says what came back and what could not", () => {
  const clean = toTrashRestoreResult({ kind: "customer", label: "Rahim", record_id: "c1", skipped: [] });
  assert.equal(describeRestore(clean), "Customer Rahim restored.");
  const partial = toTrashRestoreResult({
    kind: "product",
    label: "Eggs",
    record_id: "p1",
    skipped: [{ table: "purchase_order_items", id: "x", reason: "the purchase order is gone" }],
    stock_restores_skipped: [],
  });
  assert.equal(partial.skipped.length, 1);
  assert.match(describeRestore(partial), /restored, but 1 linked record could not come back: the purchase order is gone/);
  assert.equal(toTrashRestoreResult(null).kind, "product");
});

/* The portal and the connector must file a delete the same way: through the
   RPCs that snapshot first. A direct .delete() on these tables is how a
   record vanishes without a trace. */
test("every staff delete goes through a trash-aware RPC", async () => {
  const admin = await readFile(new URL("../lib/supabase/admin.ts", import.meta.url), "utf8");
  const coupons = await readFile(new URL("../lib/supabase/coupons.ts", import.meta.url), "utf8");
  assert.match(admin, /rpc\("delete_supplier"/);
  assert.match(admin, /rpc\("delete_category"/);
  assert.match(admin, /rpc\("delete_catalog_item"/);
  assert.match(admin, /rpc\("delete_staff_customer_by_id"/);
  assert.match(admin, /rpc\("delete_staff_order"/);
  assert.match(admin, /rpc\("delete_purchase_order"/);
  assert.match(coupons, /rpc\("delete_coupon"/);
  /* The direct deletes survive only as the fallback for a database that
     predates the trash, and only behind the missing-function code. */
  for (const source of [admin, coupons]) {
    const directDeletes = [...source.matchAll(/\.from\("(suppliers|categories|coupons)"\)\.delete\(\)/g)];
    for (const match of directDeletes) {
      const before = source.slice(Math.max(0, match.index - 400), match.index);
      assert.match(before, /PGRST202|MISSING_FUNCTION/, `direct delete of ${match[1]} is not guarded`);
    }
  }
});
