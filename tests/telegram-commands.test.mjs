import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  botCommandsHelp,
  formatDailyReport,
  formatOrderDetail,
  formatOrdersList,
  ordersListMax,
  parseBotCommand,
} from "../lib/telegram-commands.ts";

test("the four commands parse; everything else goes to the model", () => {
  assert.deepEqual(parseBotCommand("/orders"), { name: "orders" });
  assert.deepEqual(parseBotCommand("/orders@Ezsiobot"), { name: "orders" });
  assert.deepEqual(parseBotCommand("/today "), { name: "today" });
  assert.deepEqual(parseBotCommand("/order ORD-2026-010063"), { name: "order", order: "ORD-2026-010063" });
  assert.deepEqual(parseBotCommand("/order"), { name: "order", order: "" });
  assert.deepEqual(parseBotCommand("/status ORD-2026-010063 Processing"), {
    name: "status",
    order: "ORD-2026-010063",
    status: "processing",
    confirmed: false,
  });
  assert.deepEqual(parseBotCommand("/status ORD-2026-010063 cancelled confirm"), {
    name: "status",
    order: "ORD-2026-010063",
    status: "cancelled",
    confirmed: true,
  });
  assert.equal(parseBotCommand("/ordersx"), null);
  assert.equal(parseBotCommand("show me the orders"), null);
  assert.equal(parseBotCommand("/help"), null);
  assert.match(botCommandsHelp, /\/orders/);
  assert.match(botCommandsHelp, /cancelled needs the word confirm/);
});

test("the orders list shows only what needs attention", () => {
  const orders = [
    { order_number: "ORD-1", total_bdt: 85, status: "pending_payment", customer: "A", phone: "017" },
    { order_number: "ORD-2", total_bdt: 97.5, status: "fulfilled", customer: "B" },
    { order_number: "ORD-3", total_bdt: 1250, status: "processing", customer: "C" },
    { order_number: "ORD-4", total_bdt: 10, status: "cancelled" },
  ];
  const message = formatOrdersList({ orders });
  assert.match(message, /^2 orders need attention:/);
  assert.match(message, /• ORD-1 · ৳85 · pending payment · A 017/);
  assert.match(message, /• ORD-3 · ৳1,250 · processing · C/);
  assert.doesNotMatch(message, /ORD-2|ORD-4/);
  assert.equal(formatOrdersList({ orders: [] }), "No orders need attention right now.");
  assert.equal(formatOrdersList(null), "No orders need attention right now.");
  const many = Array.from({ length: ordersListMax + 5 }, (_, i) => ({
    order_number: `ORD-${i}`,
    total_bdt: 1,
    status: "paid",
  }));
  assert.match(formatOrdersList({ orders: many }), /… and 5 more$/);
});

test("an order and a day are formatted from the tools' plain results", () => {
  const detail = formatOrderDetail({
    order_number: "ORD-2026-010063",
    status: "pending_payment",
    total_bdt: 85,
    customer: "Claude test order",
    phone: "01712345678",
    notes: "Safe to cancel.",
    lines: [{ item: "Eggs - ডিম · Default", quantity: 2, total_bdt: 25 }],
  });
  assert.equal(
    detail,
    [
      "ORD-2026-010063 · pending payment · ৳85",
      "Claude test order · 01712345678",
      "• 2 × Eggs - ডিম · Default — ৳25",
      "Note: Safe to cancel.",
    ].join("\n"),
  );
  assert.equal(formatOrderDetail({}), "That order was not found.");
  const day = formatDailyReport({
    date: "2026-11-12",
    order_count: 3,
    cancelled_count: 1,
    sales_total_bdt: 182.5,
    units_in: 40,
    units_out: 9,
    orders: [{ order_number: "ORD-1", total_bdt: 85, status: "pending_payment", customer: "A" }],
  });
  assert.match(day, /^Sales for 2026-11-12: ৳182\.50 from 3 orders \(1 cancelled\)/);
  assert.match(day, /Stock: 40 units in, 9 units out/);
  assert.match(day, /• ORD-1 · ৳85 · pending payment · A/);
});

/* The commands run before the model is consulted and the failure message
   points at them, so a dead model host never leaves the owner without
   orders. */
test("the webhook answers commands without the model and says so when it fails", async () => {
  const route = await readFile(new URL("../app/api/telegram/webhook/route.ts", import.meta.url), "utf8");
  assert.match(route, /parseBotCommand\(/);
  assert.match(route, /runBotCommand\(/);
  assert.match(route, /botCommandsHelp/);
  const runner = await readFile(new URL("../lib/telegram/commands.ts", import.meta.url), "utf8");
  assert.match(runner, /findTool\(/);
  assert.match(runner, /cancelled" && !command\.confirmed/);
  assert.doesNotMatch(runner, /ollama|fetch\(/i);
});