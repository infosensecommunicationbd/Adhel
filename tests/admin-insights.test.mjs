import assert from "node:assert/strict";
import test from "node:test";
import {
  aggregateCustomers,
  buildVariantDrafts,
  catalogCounts,
  categorySlug,
  flattenPurchaseLines,
  formatCount,
  generateSku,
  localDay,
  marginPercentOf,
  marginState,
  mergeCustomers,
  pricingSummary,
  summarizeDay,
} from "../app/staff-portal/admin-data.ts";

/* Timestamps are written without a zone so they parse as local time, keeping
   localDay assertions independent of the machine's timezone. */

function order(overrides) {
  return {
    id: "o1",
    orderNumber: "ORD-1",
    customer: "Samira Khan",
    status: "fulfilled",
    total: 100,
    items: 2,
    placedAt: "10:00 AM",
    placedIso: "2026-08-01T10:00:00",
    address: "Dhanmondi, Dhaka",
    paymentMethod: "bKash",
    paymentStatus: "Paid",
    ...overrides,
  };
}

function movement(overrides) {
  return {
    id: "m1",
    type: "Stock received",
    reference: "PO-1",
    item: "Rice · 25 KG",
    quantity: 10,
    time: "9:00 AM",
    occurredAt: "2026-08-01T09:00:00",
    ...overrides,
  };
}

test("customer list groups orders and keeps cancelled spend out of totals", () => {
  const customers = aggregateCustomers([
    order({ id: "o1", total: 100, items: 2, placedIso: "2026-08-01T10:00:00" }),
    order({
      id: "o2",
      total: 250,
      items: 3,
      placedIso: "2026-08-02T12:00:00",
      address: "Uttara, Dhaka",
    }),
    order({
      id: "o3",
      total: 999,
      items: 9,
      status: "cancelled",
      placedIso: "2026-08-01T11:00:00",
    }),
    order({ id: "o4", customer: "Rafi Ahmed", total: 40, items: 1 }),
  ]);

  assert.equal(customers.length, 2);
  const [samira, rafi] = customers;
  assert.equal(samira.name, "Samira Khan");
  assert.equal(samira.orders, 3);
  assert.equal(samira.items, 5);
  assert.equal(samira.totalSpent, 350);
  assert.equal(samira.due, 0);
  /* The newest order's address wins, and biggest spender sorts first. */
  assert.equal(samira.address, "Uttara, Dhaka");
  assert.equal(localDay(samira.lastOrderIso), "2026-08-02");
  assert.equal(rafi.totalSpent, 40);
});

test("only a due sale with an open payment counts as the customer's due", () => {
  const customers = aggregateCustomers([
    order({ id: "o1", total: 300, status: "processing", paymentMethod: "due", paymentStatus: "Created" }),
    order({ id: "o2", total: 100, status: "fulfilled", paymentMethod: "due", paymentStatus: "Paid" }),
    /* Not yet handed over, so not a due — the customer may still cancel. */
    order({ id: "o3", total: 999, status: "pending_payment", paymentMethod: "due", paymentStatus: "Created" }),
    /* A website cash-on-delivery order being prepared is unpaid, but nothing
       has changed hands: it is not money the customer owes. */
    order({ id: "o4", total: 450, status: "processing", paymentMethod: "cash_on_delivery", paymentStatus: "pending" }),
  ]);

  assert.equal(customers.length, 1);
  assert.equal(customers[0].due, 300);
  assert.equal(customers[0].totalSpent, 1849);
});

test("real customer identity and photo survive the order-summary merge", () => {
  const [customer] = mergeCustomers(
    aggregateCustomers([order({ customer: "Samira Khan" })]),
    [
      {
        id: "customer-1",
        name: "Samira Khan",
        address: "",
        phone: "01700000000",
        photoUrl: "https://example.test/samira.webp",
        orders: 0,
        items: 0,
        totalSpent: 0,
        due: 0,
        lastOrderIso: "2026-07-01T10:00:00",
      },
    ],
  );

  assert.equal(customer.id, "customer-1");
  assert.equal(customer.phone, "01700000000");
  assert.equal(customer.photoUrl, "https://example.test/samira.webp");
  assert.equal(customer.totalSpent, 100);
});

test("customers with the same display name remain separate by database id", () => {
  const customers = aggregateCustomers([
    order({ id: "o1", customerId: "customer-a", customer: "Rahim", total: 100 }),
    order({ id: "o2", customerId: "customer-b", customer: "Rahim", total: 250 }),
  ]);

  assert.equal(customers.length, 2);
  assert.deepEqual(
    customers.map((customer) => [customer.id, customer.totalSpent]),
    [
      ["customer-b", 250],
      ["customer-a", 100],
    ],
  );
});

test("same-named customers keep their own rows through the manual merge", () => {
  const contact = (id, phone) => ({
    id,
    name: "Rahim",
    address: "",
    phone,
    photoUrl: null,
    orders: 0,
    items: 0,
    totalSpent: 0,
    due: 0,
    lastOrderIso: "2026-07-01T10:00:00",
  });

  /* The second Rahim has never ordered, so he is absent from the order-derived
     list and cannot be matched by id — only his name collides. */
  const merged = mergeCustomers(
    aggregateCustomers([
      order({ id: "o1", customerId: "customer-a", customer: "Rahim", total: 100 }),
    ]),
    [contact("customer-b", "01700000002")],
  );

  assert.equal(merged.length, 2);
  assert.deepEqual(
    merged.map((customer) => [customer.id, customer.totalSpent]),
    [
      ["customer-a", 100],
      ["customer-b", 0],
    ],
  );
});

test("daily summary keeps only the chosen day and totals in and out units", () => {
  const summary = summarizeDay(
    [
      order({ id: "o1", total: 100 }),
      order({ id: "o2", total: 60, status: "cancelled" }),
      order({ id: "o3", total: 500, placedIso: "2026-08-02T09:00:00" }),
    ],
    [
      movement({ id: "m1", quantity: 10 }),
      movement({ id: "m2", quantity: -4 }),
      movement({ id: "m3", quantity: 7, occurredAt: "2026-07-31T09:00:00" }),
    ],
    "2026-08-01",
  );

  assert.equal(summary.orderCount, 2);
  /* The cancelled order is in the count but reported separately, so a tile
     can show "2 orders · 1 cancelled" instead of a total that hides it. */
  assert.equal(summary.cancelledCount, 1);
  assert.equal(summary.salesTotal, 100);
  assert.equal(summary.unitsIn, 10);
  assert.equal(summary.unitsOut, 4);
  assert.deepEqual(summary.movements.map((entry) => entry.id), ["m1", "m2"]);
});

test("purchase list flattens order lines with their buy-rate totals", () => {
  const lines = flattenPurchaseLines([
    {
      id: "po1",
      number: "PO-1",
      supplierId: "s1",
      supplier: "Bengal Foods",
      createdAt: "2026-07-24T10:00:00",
      status: "Part received",
      expected: "28 Jul",
      items: 2,
      units: 30,
      total: 5000,
      notes: "",
      lines: [
        { id: "l1", variantId: "v1", label: "Rice · 25 KG", ordered: 20, received: 10, unitCost: 100 },
        { id: "l2", variantId: "v2", label: "Oil · 5 L", ordered: 10, received: 0, unitCost: 300 },
      ],
    },
  ]);

  assert.equal(lines.length, 2);
  assert.equal(lines[0].total, 2000);
  assert.equal(lines[1].total, 3000);
  assert.equal(lines[0].supplier, "Bengal Foods");
  assert.equal(lines[0].status, "Part received");
});

test("pricing summary reports buy value, sell value, and blended margin", () => {
  const summary = pricingSummary([
    { onHand: 10, unitCost: 80, price: 100 },
    { onHand: 5, unitCost: 40, price: 60 },
  ]);

  assert.equal(summary.costValue, 1000);
  assert.equal(summary.sellValue, 1300);
  assert.equal(summary.potentialProfit, 300);
  assert.ok(Math.abs(summary.marginPercent - (300 / 1300) * 100) < 1e-9);
  assert.equal(summary.unpricedItems, 0);
});

/* A variant with no buy rate on record used to post its whole retail value
   as profit — 20,000,000 eggs at cost 0 read as a 100% margin. */
test("pricing summary leaves variants without a buy rate out of profit and margin", () => {
  const summary = pricingSummary([
    { onHand: 10, unitCost: 80, price: 100 },
    { onHand: 1000, unitCost: 0, price: 12.5 },
  ]);

  assert.equal(summary.costValue, 800);
  /* Sell value still describes every unit on the shelf. */
  assert.equal(summary.sellValue, 13500);
  assert.equal(summary.potentialProfit, 200);
  assert.ok(Math.abs(summary.marginPercent - 20) < 1e-9);
  assert.equal(summary.unpricedItems, 1);

  const unpriced = pricingSummary([{ onHand: 5, unitCost: 0, price: 50 }]);
  assert.equal(unpriced.marginPercent, null);
  assert.equal(unpriced.potentialProfit, 0);
  assert.equal(unpriced.unpricedItems, 1);
});

test("margin is unknown, not 100%, when either rate is missing", () => {
  assert.equal(marginPercentOf({ unitCost: 0, price: 100 }), null);
  assert.equal(marginPercentOf({ unitCost: 80, price: 0 }), null);
  assert.equal(marginPercentOf({ unitCost: 80, price: 100 }), 20);
  /* Selling below cost is a real, negative margin. */
  assert.equal(marginPercentOf({ unitCost: 120, price: 100 }), -20);
});

test("marginState flags unknown cost and negative margin", () => {
  assert.equal(marginState(100, 0), "unknown");
  assert.equal(marginState(100, NaN), "unknown");
  assert.equal(marginState(0, 80), "unknown");
  assert.equal(marginState(130, 150), "negative");
  assert.equal(marginState(100, 80), "ok");
});

test("catalog counts distinguish products from their variants", () => {
  const counts = catalogCounts([
    { productId: "p1", published: true, onHand: 10 },
    { productId: "p1", published: true, onHand: 5 },
    { productId: "p2", published: false, onHand: 0 },
    { productId: "p3", published: true, onHand: 20000000 },
  ]);
  assert.equal(counts.products, 3);
  assert.equal(counts.variants, 4);
  assert.equal(counts.publishedProducts, 2);
  assert.equal(counts.unitsOnHand, 20000015);
});

test("counts are grouped so a runaway figure stays readable", () => {
  assert.equal(formatCount(86), "86");
  /* ICU builds differ on whether en-BD groups by lakh or by thousand; what
     matters is that the separators are there. */
  assert.match(formatCount(20000000), /^(20,000,000|2,00,00,000)$/);
  assert.equal(formatCount(1234.6), "1,235");
  assert.equal(formatCount(Number.NaN), "—");
});

test("category slugs are URL-safe and stable", () => {
  assert.equal(categorySlug("Cooking Oil"), "cooking-oil");
  assert.equal(categorySlug("  Snacks & Biscuits!  "), "snacks-biscuits");
  assert.equal(categorySlug("দুধ"), "");
});

test("SKUs draft themselves from the product noun and variant, dodging collisions", () => {
  assert.equal(generateSku("Premium Nazirshail Rice", "25 KG", []), "ADM-RIC-25KG");
  assert.equal(generateSku("Soybean Oil", "5 Liter", []), "ADM-OIL-5LIT");
  assert.equal(generateSku("Potato", "", []), "ADM-POT");
  /* Nothing to draft from until a product name is typed. */
  assert.equal(generateSku("", "25 KG", []), "");
  /* A taken SKU gets a numbered sibling instead of a duplicate. */
  assert.equal(
    generateSku("Miniket Rice", "25 KG", ["ADM-RIC-25KG", "ADM-RIC-25KG-2"]),
    "ADM-RIC-25KG-3",
  );
});

test("pricing summary is safe on an empty catalog", () => {
  const summary = pricingSummary([]);
  assert.equal(summary.sellValue, 0);
  assert.equal(summary.marginPercent, null);
  assert.equal(summary.unpricedItems, 0);
});

/* Multi-variant product form rows. */

function variantRow(overrides) {
  return {
    name: "250 ML",
    unit: "ml",
    price: "120",
    compareAt: "",
    sku: "",
    barcode: "",
    ...overrides,
  };
}

test("variant drafts fill blank SKUs and keep them unique across rows", () => {
  const drafts = buildVariantDrafts(
    "Soybean Oil",
    [
      variantRow({ name: "250 ML", price: "120" }),
      variantRow({ name: "500 ML", price: "230", compareAt: "250" }),
      variantRow({ name: "1 Dozen", unit: "dozen", price: "900" }),
    ],
    ["ADM-OIL-250M"],
  );

  assert.equal(drafts.length, 3);
  /* The existing SKU forces a numbered sibling for the first row. */
  assert.equal(drafts[0].sku, "ADM-OIL-250M-2");
  assert.equal(drafts[1].sku, "ADM-OIL-500M");
  assert.equal(drafts[1].compareAt, 250);
  assert.equal(drafts[2].unit, "dozen");
  const skus = new Set(drafts.map((draft) => draft.sku));
  assert.equal(skus.size, 3);
});

test("variant drafts reject duplicates, bad prices, and low compare-at", () => {
  assert.throws(
    () =>
      buildVariantDrafts(
        "Soybean Oil",
        [variantRow({ name: "250 ML" }), variantRow({ name: "250 ml" })],
        [],
      ),
    /listed twice/,
  );
  assert.throws(
    () => buildVariantDrafts("Soybean Oil", [variantRow({ price: "-5" })], []),
    /valid price/,
  );
  assert.throws(
    () =>
      buildVariantDrafts(
        "Soybean Oil",
        [variantRow({ price: "120", compareAt: "100" })],
        [],
      ),
    /compare-at/,
  );
  assert.throws(
    () =>
      buildVariantDrafts(
        "Soybean Oil",
        [variantRow({ sku: "ADM-OIL-250M" })],
        ["adm-oil-250m"],
      ),
    /already in use/,
  );
  assert.throws(() => buildVariantDrafts("Soybean Oil", [], []), /at least one/);
});

test("rows left fully blank are ignored rather than failing the save", () => {
  const drafts = buildVariantDrafts(
    "Salt",
    [
      variantRow({ name: "1 KG", unit: "kg", price: "45" }),
      variantRow({ name: "", price: "", sku: "" }),
    ],
    [],
  );
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0].name, "1 KG");
});
