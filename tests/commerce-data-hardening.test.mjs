import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const migration = (name) =>
  readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), "utf8");

test("commerce hardening uses one fulfillment location and closes reservation primitives", async () => {
  const sql = await migration(
    "20260806001200_commerce_inventory_hardening.sql",
  );

  assert.match(sql, /private\.default_fulfillment_location_id\(\)/i);
  assert.match(
    sql,
    /order by case when l\.code = 'MAIN' then 0 else 1 end, l\.created_at[\s\S]+limit 1/i,
  );
  assert.match(
    sql,
    /inventory_balances ib[\s\S]+ib\.location_id = private\.default_fulfillment_location_id\(\)/i,
  );
  assert.doesNotMatch(sql, /sum\(ib\.available\)/i);
  assert.match(
    sql,
    /revoke all on function public\.reserve_order_item[\s\S]+authenticated/i,
  );
  assert.match(
    sql,
    /revoke all on function public\.release_reservation[\s\S]+authenticated/i,
  );
  assert.match(
    sql,
    /payment_method is distinct from 'cash_on_delivery'/i,
  );
  assert.match(sql, /shipping_address ->> 'city'[\s\S]+<> 'dhaka'/i);
});

test("reservation expiration is source-scoped, auditable, idempotent, and optionally scheduled", async () => {
  const sql = await migration(
    "20260806001200_commerce_inventory_hardening.sql",
  );

  assert.match(sql, /order_source = 'storefront'/i);
  assert.match(sql, /o\.status = 'pending_payment'/i);
  assert.match(
    sql,
    /expirable_intent\.provider in \('bkash', 'nagad', 'card'\)/i,
  );
  assert.match(
    sql,
    /expirable_intent\.status in \('created', 'pending', 'failed', 'cancelled'\)/i,
  );
  assert.match(sql, /set reservation_expires_at = null/i);
  assert.match(
    sql,
    /update public\.inventory_reservations[\s\S]+set expires_at = null/i,
  );
  assert.match(
    sql,
    /update public\.orders o[\s\S]+pi\.provider = 'cash_on_delivery'/i,
  );
  assert.match(
    sql,
    /update public\.commerce_operations operation[\s\S]+operation\.result ->> 'order_id'/i,
  );
  assert.match(sql, /pi\.status in \('authorized', 'paid', 'refunded'\)/i);
  assert.match(sql, /oi\.fulfilled_quantity > 0/i);
  assert.match(sql, /for update of o skip locked/i);
  assert.match(
    sql,
    /perform 1[\s\S]+from public\.payment_intents pi[\s\S]+for update/i,
  );
  assert.match(sql, /'reservation_release'/i);
  assert.match(sql, /insert into public\.stock_movements/i);
  assert.match(sql, /status = 'expired'/i);
  assert.match(sql, /'storefront_order_expired'/i);
  assert.match(sql, /'expire-reservation:' \|\| v_reservation\.id::text/i);
  assert.match(sql, /pg_catalog\.pg_extension where extname = 'pg_cron'/i);
  assert.match(sql, /cron\.schedule/i);
});

test("the new staff order feed is bounded and returns complete operational fields", async () => {
  const sql = await migration("20260806001300_staff_orders_page.sql");

  assert.match(sql, /private\.get_staff_orders_page/i);
  assert.match(sql, /if not private\.is_staff\(\)/i);
  assert.match(sql, /v_page_size < 1 or v_page_size > 100/i);
  assert.match(sql, /limit v_page_size[\s\S]+offset \(v_page - 1\)/i);
  for (const field of [
    "customer_id",
    "phone",
    "email",
    "shipping_address",
    "notes",
    "item_line_count",
    "item_quantity",
    "payment_method",
    "payment_status",
    "payment_amount",
  ]) {
    assert.match(sql, new RegExp(`'${field}'`, "i"));
  }
  assert.doesNotMatch(sql, /drop function[^;]+get_staff_orders\(\)/i);
  assert.match(sql, /private\.set_staff_order_notes/i);
  assert.match(
    sql,
    /array\['admin'::public\.app_role, 'manager'::public\.app_role\]/i,
  );
  assert.match(sql, /v_notes text := nullif\(btrim\(coalesce\(p_notes, ''\)\), ''\)/i);
  assert.match(sql, /'staff_order_notes_updated'/i);
});

test("monthly report excludes unsettled sales and values only received purchases", async () => {
  const sql = await migration("20260806001400_monthly_report_actuals.sql");

  assert.match(
    sql,
    /o\.status in \([\s\S]*'paid'[\s\S]*'processing'[\s\S]*'partially_fulfilled'[\s\S]*'fulfilled'[\s\S]*\)/i,
  );
  assert.doesNotMatch(sql, /o\.status <> 'cancelled'/i);
  assert.match(sql, /sum\(o\.total\) as revenue/i);
  assert.match(sql, /public\.purchase_order_receipts receipt/i);
  assert.match(sql, /public\.purchase_order_receipt_items receipt_item/i);
  assert.match(sql, /o\.created_at at time zone 'Asia\/Dhaka'/i);
  assert.match(sql, /receipt\.received_at at time zone 'Asia\/Dhaka'/i);
  assert.match(
    sql,
    /receipt_item\.quantity_received \* receipt_item\.unit_cost/i,
  );
  assert.doesNotMatch(sql, /poi\.quantity_ordered \* poi\.unit_cost/i);
  assert.doesNotMatch(sql, /date_trunc\('month', po\.created_at\)/i);
});

test("already-applied commerce and report migrations receive additive corrections", async () => {
  const sql = await migration(
    "20260806001800_reapply_commerce_report_fixes.sql",
  );

  assert.match(sql, /create or replace function public\.place_order/i);
  assert.match(sql, /payment_method is distinct from 'cash_on_delivery'/i);
  assert.match(sql, /update public\.orders o[\s\S]+reservation_expires_at = null/i);
  assert.match(
    sql,
    /update public\.inventory_reservations reservation[\s\S]+reservation\.status in \('active', 'partially_fulfilled'\)/i,
  );
  assert.match(
    sql,
    /update public\.commerce_operations operation[\s\S]+operation\.result ->> 'order_id'/i,
  );

  assert.match(
    sql,
    /create or replace function private\.expire_abandoned_customer_orders/i,
  );
  assert.match(
    sql,
    /expirable_intent\.provider in \('bkash', 'nagad', 'card'\)/i,
  );
  assert.match(sql, /pi\.provider = 'cash_on_delivery'/i);
  assert.match(
    sql,
    /perform 1[\s\S]+from public\.payment_intents pi[\s\S]+for update/i,
  );

  assert.match(sql, /create or replace function private\.get_monthly_report/i);
  assert.match(sql, /sum\(o\.total\) as revenue/i);
  assert.match(sql, /public\.purchase_order_receipts receipt/i);
  assert.match(sql, /o\.created_at at time zone 'Asia\/Dhaka'/i);
  assert.match(sql, /receipt\.received_at at time zone 'Asia\/Dhaka'/i);
});

test("all sale paths use a unit-aware stored quantity ceiling", async () => {
  const sql = await migration("20260806001700_unit_aware_line_limits.sql");

  assert.match(sql, /private\.max_stored_sale_quantity/i);
  assert.match(sql, /then 999000::numeric/i);
  for (const signature of [
    "private.set_cart_item(text,numeric)",
    "private.place_order(jsonb,text,text,text,jsonb,text,text,uuid)",
    "private.create_staff_sale(text,text,text,jsonb,text,jsonb,text,uuid)",
    "private.update_staff_order(uuid,text,text,text,text,text,jsonb,uuid)",
  ]) {
    assert.match(sql, new RegExp(signature.replace(/[().]/g, "\\$&"), "i"));
  }
  assert.match(sql, /pg_get_functiondef\(v_target\)/i);
  assert.match(sql, /if v_rewritten = v_definition then/i);

  const [commerce, staffSale, orderEdit] = await Promise.all([
    migration("20260727000600_customer_commerce.sql"),
    migration("20260806000910_staff_sale_reserve_fix_restored.sql"),
    migration("20260806000210_update_staff_order.sql"),
  ]);
  assert.match(commerce, /p_quantity < 0 or p_quantity > 999/i);
  assert.equal(
    [commerce, staffSale, orderEdit].filter((source) =>
      /or \(item ->> 'quantity'\)::numeric > 999/i.test(source),
    ).length,
    3,
    "the checked migration replacement matches every latest deployed body",
  );
});

test("customer payment status reads are batched and fully paged", async () => {
  const source = await readFile(
    new URL("../app/account/account-client.tsx", import.meta.url),
    "utf8",
  );

  assert.match(source, /loadAllPages\(`Payment statuses \(batch \$\{index \+ 1\}\)`/);
  assert.match(source, /orderIds\.slice\(index \* 100, \(index \+ 1\) \* 100\)/);
  assert.match(source, /\.order\("updated_at", \{ ascending: false \}\)/);
  assert.match(source, /\.order\("id", \{ ascending: false \}\)/);
  assert.match(source, /\.range\(from, to\)/);
});
