import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  bearerToken,
  escapeTelegramHtml,
  formatDeliveryAddress,
  formatTaka,
  itemLabel,
  orderAlertMaxItems,
  orderAlertMessage,
  parseOrderAlert,
  paymentMethodLabel,
  secretsMatch,
  telegramMessageMaxChars,
} from "../lib/order-alerts.ts";

const portalUrl = "https://www.adhelmart.com/staff-portal#orders";

/* The shape private.order_alert_payload builds, with made-up values. */
function payload(overrides = {}) {
  return {
    kind: "order_placed",
    order: {
      id: "00000000-0000-0000-0000-000000000001",
      order_number: "ORD-2026-000123",
      placed_at: "2026-11-12T10:00:00+00:00",
      status: "pending_payment",
      currency: "BDT",
      subtotal: 28350,
      discount: 0,
      delivery_fee: 60,
      total: 28410,
      coupon_code: null,
      payment_method: "cash_on_delivery",
      payment_reference: null,
      customer: { name: "A Shopper", phone: "017XXXXXXXX", email: null },
      address: {
        line1: "House 1, Road 2",
        line2: null,
        area: "Mirpur-1",
        city: "Dhaka",
        postal_code: "1216",
      },
      items: [
        {
          name: "Rupchanda Fortified Soyabean Oil",
          variant: "5 L",
          sku: "ADM-RUP-5L",
          quantity: 30,
          unit_price: 945,
          line_total: 28350,
        },
      ],
      notes: null,
      ...overrides,
    },
  };
}

test("a website order becomes one message with who, where, what and how much", () => {
  const alert = parseOrderAlert(payload());
  assert.ok(alert && alert.kind === "order_placed");
  const message = orderAlertMessage(alert, portalUrl);
  assert.match(message, /New website order ORD-2026-000123/);
  assert.match(message, /<b>৳28,410<\/b> · Cash on delivery/);
  assert.match(message, /👤 A Shopper/);
  assert.match(message, /📞 017XXXXXXXX/);
  assert.match(message, /📍 House 1, Road 2, Mirpur-1, Dhaka 1216/);
  assert.match(message, /• 30 × Rupchanda Fortified Soyabean Oil 5 L — ৳28,350/);
  assert.match(message, /Subtotal ৳28,350 · delivery ৳60/);
  assert.match(message, /<a href="https:\/\/www\.adhelmart\.com\/staff-portal#orders">/);
  assert.doesNotMatch(message, /📝/);
});

test("a bKash order shows the reference, a coupon shows the discount, a note is quoted", () => {
  const alert = parseOrderAlert(
    payload({
      payment_method: "bkash",
      payment_reference: "ABC123XYZ9",
      discount: 100,
      coupon_code: "WELCOME",
      delivery_fee: 0,
      total: 28250,
      notes: "Ring the bell twice",
    }),
  );
  const message = orderAlertMessage(alert, portalUrl);
  assert.match(message, /bKash · ref ABC123XYZ9/);
  assert.match(message, /discount −৳100 \(WELCOME\)/);
  assert.match(message, /free delivery/);
  assert.match(message, /📝 Ring the bell twice/);
});

test("anything that is not an alert is refused rather than half-sent", () => {
  assert.equal(parseOrderAlert(null), null);
  assert.equal(parseOrderAlert("order"), null);
  assert.equal(parseOrderAlert({ kind: "order_placed" }), null);
  assert.equal(parseOrderAlert({ kind: "order_placed", order: { id: "x" } }), null);
  assert.equal(parseOrderAlert({ kind: "refund", order: payload().order }), null);
  const minimal = parseOrderAlert({
    kind: "order_placed",
    order: { id: "a", order_number: "ORD-1", total: "99.5", items: "not a list" },
  });
  assert.ok(minimal && minimal.kind === "order_placed");
  assert.equal(minimal.order.total, 99.5);
  assert.deepEqual(minimal.order.items, []);
  assert.equal(minimal.order.customer.name, "");
  const message = orderAlertMessage(minimal, portalUrl);
  assert.match(message, /Name not given/);
  assert.match(message, /No phone number/);
  assert.match(message, /No lines were recorded/);
});

test("the test message names who sent it and says what to expect", () => {
  const alert = parseOrderAlert({ kind: "test", requested_by: "owner@example.com", at: "x" });
  assert.deepEqual(alert, { kind: "test", requestedBy: "owner@example.com", at: "x" });
  const message = orderAlertMessage(alert, portalUrl);
  assert.match(message, /order alerts are working/);
  assert.match(message, /by owner@example\.com/);
  assert.match(message, /new website order/i);
});

test("product names cannot break Telegram's HTML", () => {
  assert.equal(escapeTelegramHtml("Lux <Soft> & Co"), "Lux &lt;Soft&gt; &amp; Co");
  const alert = parseOrderAlert(
    payload({
      customer: { name: "<b>Bold</b>", phone: "017", email: null },
      items: [{ name: "Lux <Soft> & Co", variant: "", quantity: 1, unit_price: 10 }],
    }),
  );
  const message = orderAlertMessage(alert, portalUrl);
  assert.match(message, /👤 &lt;b&gt;Bold&lt;\/b&gt;/);
  assert.match(message, /1 × Lux &lt;Soft&gt; &amp; Co — ৳10/);
});

test("the variant is appended only when it adds something", () => {
  const base = { sku: "", quantity: 1, unitPrice: 1, lineTotal: 1 };
  assert.equal(itemLabel({ ...base, name: "Eggs", variant: "Default" }), "Eggs");
  assert.equal(itemLabel({ ...base, name: "Eggs", variant: "eggs" }), "Eggs");
  assert.equal(itemLabel({ ...base, name: "Eggs", variant: "" }), "Eggs");
  assert.equal(itemLabel({ ...base, name: "Milk", variant: "1 L" }), "Milk 1 L");
});

test("a very long order is shortened by lines, never by cutting the text", () => {
  const items = Array.from({ length: 60 }, (_, index) => ({
    name: `Product number ${index + 1} with a deliberately long descriptive name`,
    variant: "1 kg",
    sku: `SKU-${index}`,
    quantity: 1,
    unit_price: 100,
    line_total: 100,
  }));
  const alert = parseOrderAlert(payload({ items, subtotal: 6000, total: 6060 }));
  const message = orderAlertMessage(alert, portalUrl);
  assert.ok(message.length <= telegramMessageMaxChars, `message is ${message.length} chars`);
  assert.match(message, /… and \d+ more lines/);
  assert.match(message, /<\/a> and search for ORD-2026-000123\.$/);
  assert.ok(orderAlertMaxItems <= 30);
});

test("amounts and quantities read the way staff write them", () => {
  assert.equal(formatTaka(1250), "৳1,250");
  assert.equal(formatTaka(28410.0), "৳28,410");
  assert.equal(formatTaka(12.5), "৳12.50");
  assert.equal(formatTaka(0), "৳0");
  assert.equal(paymentMethodLabel("cash_on_delivery"), "Cash on delivery");
  assert.equal(paymentMethodLabel("bkash"), "bKash");
  assert.equal(paymentMethodLabel(null), "Payment not recorded");
  assert.equal(paymentMethodLabel("bank_transfer"), "bank transfer");
  assert.equal(
    formatDeliveryAddress({ line1: "", line2: "", area: "Uttara", city: "Dhaka", postalCode: "" }),
    "Uttara, Dhaka",
  );
  const alert = parseOrderAlert(
    payload({ items: [{ name: "Rice", variant: "", quantity: 2.5, unit_price: 80, line_total: 200 }] }),
  );
  assert.match(orderAlertMessage(alert, portalUrl), /• 2\.5 × Rice — ৳200/);
});

test("the shared secret is read from a Bearer header and compared in full", () => {
  assert.equal(bearerToken("Bearer abc.def"), "abc.def");
  assert.equal(bearerToken("bearer abc"), "abc");
  assert.equal(bearerToken("Basic abc"), null);
  assert.equal(bearerToken(""), null);
  assert.equal(bearerToken(null), null);
  assert.equal(secretsMatch("s3cret", "s3cret"), true);
  assert.equal(secretsMatch("s3cret", "s3cre"), false);
  assert.equal(secretsMatch("s3cret", "s3cret2"), false);
  assert.equal(secretsMatch("s3cret", "S3CRET"), false);
  assert.equal(secretsMatch("s3cret", null), false);
  assert.equal(secretsMatch("", ""), false);
});

/* The route is the only server code that holds the bot token. It must take
   the secret from the database before it sends anything, and it must never
   open a database connection of its own: the payload already carries all the
   order says, and a route with a service key would be a second admin door. */
test("the alert route checks the secret and holds no database access", async () => {
  const route = await readFile(
    new URL("../app/api/order-alerts/route.ts", import.meta.url),
    "utf8",
  );
  assert.match(route, /secretsMatch\(/);
  assert.match(route, /bearerToken\(/);
  assert.match(route, /parseOrderAlert\(/);
  assert.match(route, /TELEGRAM_BOT_TOKEN/);
  assert.match(route, /TELEGRAM_CHAT_ID/);
  assert.match(route, /ORDER_ALERT_SECRET/);
  assert.doesNotMatch(route, /createClient\(/);
  assert.doesNotMatch(route, /SERVICE_ROLE/i);
  assert.doesNotMatch(route, /NEXT_PUBLIC_/);
});

/* The trigger fires at commit so the lines are there to read, announces
   website orders only, and can never make a checkout fail. */
test("the database announces website orders at commit and never blocks one", async () => {
  const migration = await readFile(
    new URL("../supabase/migrations/20261112000500_order_alerts_telegram.sql", import.meta.url),
    "utf8",
  );
  assert.match(migration, /create constraint trigger orders_queue_alert/);
  assert.match(migration, /deferrable initially deferred/);
  assert.match(migration, /new\.order_source is distinct from 'storefront'/);
  assert.match(migration, /exception\s+when others then/);
  assert.match(migration, /vault\.decrypted_secrets/);
  assert.doesNotMatch(migration, /api\.telegram\.org/);
  assert.doesNotMatch(migration, /\d{6,}:[A-Za-z0-9_-]{30,}/, "a bot token must never be committed");
});
