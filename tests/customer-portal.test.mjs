import assert from "node:assert/strict";
import test from "node:test";
import {
  buyAgainEntries,
  dueClearedAt,
  isCounterSale,
  isOutstandingDue,
  latestTrackedOrder,
  orderProgressStep,
  orderProgressSteps,
  summarizeDues,
} from "../lib/customer-portal.ts";
import {
  customerOrderStatusLabel,
  customerOrderStatusNote,
} from "../lib/order-status.ts";

/* A minimal CustomerOrder. Only the fields the portal derivations read are
   given defaults; tests override what they are about. */
function order(overrides = {}) {
  return {
    id: "order-1",
    order_number: "ORD-2026-010001",
    status: "processing",
    total: 500,
    currency: "BDT",
    created_at: "2026-08-01T10:00:00Z",
    reservation_expires_at: null,
    shipping_address: {},
    payment_method: "cash_on_delivery",
    payment_status: "created",
    payment_reference: null,
    items: [],
    events: [],
    ...overrides,
  };
}

function dueSale(overrides = {}) {
  return order({
    order_number: "POS-2026-010002",
    payment_method: "due",
    payment_status: "created",
    ...overrides,
  });
}

test("a due sale is outstanding until its intent is paid", () => {
  assert.equal(isOutstandingDue(dueSale()), true);
  assert.equal(isOutstandingDue(dueSale({ payment_status: "paid" })), false);
  /* A cancelled due never became money owed. */
  assert.equal(isOutstandingDue(dueSale({ status: "cancelled" })), false);
  /* Staff can fulfil a due order before collecting — still owed. */
  assert.equal(isOutstandingDue(dueSale({ status: "fulfilled" })), true);
  assert.equal(isOutstandingDue(order()), false);
});

test("the due summary totals only what is still owed", () => {
  const owed1 = dueSale({ id: "a", total: 350 });
  const owed2 = dueSale({ id: "b", total: "150.50", status: "fulfilled" });
  const cleared = dueSale({ id: "c", total: 900, payment_status: "paid" });
  const cash = order({ id: "d", total: 99 });
  const summary = summarizeDues([owed1, cleared, owed2, cash]);
  assert.equal(summary.outstandingTotal, 500.5);
  assert.deepEqual(summary.outstanding.map((entry) => entry.id), ["a", "b"]);
  assert.deepEqual(summary.cleared.map((entry) => entry.id), ["c"]);
});

test("counter sales are recognised by their POS number", () => {
  assert.equal(isCounterSale(dueSale()), true);
  assert.equal(isCounterSale(order()), false);
});

test("the stepper maps every status onto the four steps", () => {
  assert.equal(orderProgressSteps.length, 4);
  assert.equal(orderProgressStep("pending_payment"), 0);
  assert.equal(orderProgressStep("paid"), 1);
  assert.equal(orderProgressStep("processing"), 2);
  assert.equal(orderProgressStep("partially_fulfilled"), 2);
  assert.equal(orderProgressStep("fulfilled"), 3);
  assert.equal(orderProgressStep("cancelled"), -1);
  assert.equal(orderProgressStep("refunded"), -1);
});

test("the overview leads with the newest order still moving", () => {
  const delivered = order({
    id: "old-done",
    status: "fulfilled",
    created_at: "2026-08-10T10:00:00Z",
  });
  const moving = order({ id: "moving", created_at: "2026-08-05T10:00:00Z" });
  assert.equal(latestTrackedOrder([delivered, moving])?.id, "moving");
  assert.equal(latestTrackedOrder([delivered])?.id, "old-done");
  assert.equal(latestTrackedOrder([]), null);
});

test("buy again lists newest purchases first without duplicates", () => {
  const older = order({
    id: "o1",
    created_at: "2026-07-01T10:00:00Z",
    items: [
      { id: "1", name: "Rice", variant: "1 kg", sku: "RICE", quantity: 1, unit_price: 90 },
      { id: "2", name: "Oil", variant: "1 ltr", sku: "OIL", quantity: 1, unit_price: 180 },
    ],
  });
  const newer = order({
    id: "o2",
    created_at: "2026-08-01T10:00:00Z",
    items: [
      { id: "3", name: "Rice", variant: "1 kg", sku: "RICE", quantity: 2, unit_price: 90 },
    ],
  });
  const cancelled = order({
    id: "o3",
    status: "cancelled",
    created_at: "2026-08-15T10:00:00Z",
    items: [
      { id: "4", name: "Salt", variant: "500 g", sku: "SALT", quantity: 1, unit_price: 25 },
    ],
  });
  const entries = buyAgainEntries([older, newer, cancelled]);
  assert.deepEqual(entries.map((entry) => entry.sku), ["RICE", "OIL"]);
  assert.equal(entries[0].timesOrdered, 2);
  assert.equal(entries[0].lastOrderedAt, "2026-08-01T10:00:00Z");
});

test("a cleared due reports the collection date from the event log", () => {
  const cleared = dueSale({
    payment_status: "paid",
    events: [
      { status: "processing", note: "Sold on due — payment to collect", created_at: "2026-08-01T10:00:00Z" },
      { status: "processing", note: "Due payment received", created_at: "2026-08-09T15:30:00Z" },
    ],
  });
  assert.equal(dueClearedAt(cleared), "2026-08-09T15:30:00Z");
  assert.equal(dueClearedAt(dueSale()), null);
});

/* The wording promise: a due order talks about the money, never about a
   delivery that is not coming, and settlement is the intent's answer. */
test("due orders are labelled by payment state, not order status", () => {
  assert.equal(
    customerOrderStatusLabel("processing", "due", "created"),
    "Due — payment pending",
  );
  assert.equal(
    customerOrderStatusLabel("fulfilled", "due", "created"),
    "Due — payment pending",
  );
  assert.equal(
    customerOrderStatusLabel("fulfilled", "due", "paid"),
    "Due cleared",
  );
  assert.equal(customerOrderStatusLabel("cancelled", "due", "created"), "Cancelled");
  /* Untouched paths keep their words. */
  assert.equal(customerOrderStatusLabel("processing"), "Preparing order");
  assert.equal(
    customerOrderStatusLabel("pending_payment", "bkash"),
    "Checking your bKash payment",
  );
  assert.match(
    customerOrderStatusNote("processing", "due", "created") ?? "",
    /due \(baki\)/,
  );
  assert.equal(customerOrderStatusNote("processing", "cash_on_delivery"), null);
});
