import assert from "node:assert/strict";
import test from "node:test";
import {
  formatPrintDate,
  formatPrintMoney,
  purchaseOrderPrintHtml,
} from "../lib/purchase-order-print.ts";

const shop = {
  name: "Adhel Mart",
  phone: "+8801712345678",
  email: "contact@example.com",
};

const baseInput = {
  shop,
  order: {
    number: "PO-000123",
    status: "Approved",
    createdAt: "2026-09-01T04:30:00Z",
    expected: "2026-09-12",
    notes: "Deliver to the back door & ring twice",
    total: 1550,
    lines: [
      { label: "Rice <Premium> 5kg", ordered: 2, received: 0, unitCost: 150 },
      { label: "Soybean oil 5L", ordered: 5, received: 5, unitCost: 250 },
    ],
  },
  vendor: {
    name: "Fresh & Co. Distributors",
    contact: "Rahim",
    phone: "+8801700000000",
  },
  printedAt: "2026-09-05T10:15:00Z",
};

test("product labels and notes are escaped, never interpreted as markup", () => {
  const html = purchaseOrderPrintHtml(baseInput);
  assert.ok(html.includes("Rice &lt;Premium&gt; 5kg"));
  assert.ok(!html.includes("<Premium>"));
  assert.ok(html.includes("Deliver to the back door &amp; ring twice"));
  assert.ok(html.includes("Fresh &amp; Co. Distributors"));
});

test("the order number, vendor, and shop identity are on the page", () => {
  const html = purchaseOrderPrintHtml(baseInput);
  assert.ok(html.includes("PO-000123"));
  assert.ok(html.includes("Fresh &amp; Co. Distributors"));
  assert.ok(html.includes("Rahim"));
  assert.ok(html.includes("+8801700000000"));
  assert.ok(html.includes("Adhel Mart"));
  assert.ok(html.includes("contact@example.com"));
  /* No email was given for the vendor, so the row shows a dash, not a
     made-up address. */
  assert.ok(html.includes("<dt>Email</dt><dd>—</dd>"));
});

test("every line total and the grand total are printed", () => {
  const html = purchaseOrderPrintHtml(baseInput);
  for (const line of baseInput.order.lines) {
    assert.ok(
      html.includes(formatPrintMoney(line.ordered * line.unitCost)),
      `line total for ${line.label}`,
    );
  }
  assert.ok(html.includes("300"), "2 × 150");
  assert.ok(html.includes("1,250"), "5 × 250");
  assert.ok(html.includes("1,550"), "grand total");
  assert.ok(html.includes("Grand total (BDT)"));
});

test("a missing expected date prints as Not set", () => {
  const html = purchaseOrderPrintHtml({
    ...baseInput,
    order: { ...baseInput.order, expected: "" },
  });
  assert.ok(html.includes("<dt>Expected delivery</dt><dd>Not set</dd>"));
  assert.equal(formatPrintDate(""), "Not set");
});

test("dates are pinned to Dhaka time so a date-only value keeps its day", () => {
  assert.ok(formatPrintDate("2026-09-12").includes("12"));
  assert.ok(formatPrintDate("2026-09-12").includes("2026"));
  const html = purchaseOrderPrintHtml(baseInput);
  assert.ok(html.includes("Printed "));
  assert.ok(html.includes("Prepared by"));
  assert.ok(html.includes("Received by"));
});

test("the document is self-contained", () => {
  const html = purchaseOrderPrintHtml(baseInput);
  assert.ok(html.startsWith("<!DOCTYPE html>"));
  assert.ok(html.includes("@media print"));
  assert.ok(!/<(script|link)\b/i.test(html));
  assert.ok(!/src=|href=/i.test(html));
});

test("an order with no lines says so rather than printing an empty table", () => {
  const html = purchaseOrderPrintHtml({
    ...baseInput,
    order: { ...baseInput.order, lines: [], total: 0 },
  });
  assert.ok(html.includes("No lines on this order."));
});
