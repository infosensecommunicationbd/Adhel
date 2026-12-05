/* The bot's commands that need no model: parsed and formatted here, run by
 * lib/telegram/commands.ts through the same MCP tool handlers the agent
 * uses. They exist so orders can be read and moved from Telegram even when
 * the model host is down or out of credit.
 *
 * Kept free of runtime imports so the node test can load it directly.
 */

export type BotCommand =
  | { name: "orders" }
  | { name: "order"; order: string }
  | { name: "today" }
  | { name: "status"; order: string; status: string; confirmed: boolean };

export const botCommandStatuses = ["paid", "processing", "fulfilled", "cancelled"] as const;

export const botCommandsHelp = [
  "Without the AI, these commands always work:",
  "/orders — orders needing attention",
  "/order ORD-2026-010063 — one order with its lines",
  "/today — today's sales",
  "/status ORD-2026-010063 processing — move an order (paid, processing, fulfilled; cancelled needs the word confirm)",
].join("\n");

/* "/orders", "/order ORD-…", "/today", "/status ORD-… processing [confirm]";
   anything else is null and goes to the model. */
export function parseBotCommand(text: string): BotCommand | null {
  const match = /^\/(orders|order|today|status)(@\w+)?(?:\s+([\s\S]*))?$/i.exec(text.trim());
  if (!match) return null;
  const name = match[1].toLowerCase();
  const rest = (match[3] ?? "").trim();
  const parts = rest.split(/\s+/).filter(Boolean);
  if (name === "orders") return { name: "orders" };
  if (name === "today") return { name: "today" };
  if (name === "order") return { name: "order", order: parts[0] ?? "" };
  return {
    name: "status",
    order: parts[0] ?? "",
    status: (parts[1] ?? "").toLowerCase(),
    confirmed: /\bconfirm(ed)?\b/i.test(rest),
  };
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function taka(value: unknown): string {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return "৳?";
  const rounded = Math.round(amount * 100) / 100;
  return `৳${rounded.toLocaleString("en-US", {
    minimumFractionDigits: Number.isInteger(rounded) ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

function label(status: unknown): string {
  return text(status).replaceAll("_", " ") || "unknown";
}

/* Statuses the Orders page files under "Needs attention". */
const settledStatuses = new Set(["fulfilled", "cancelled", "refunded"]);

export const ordersListMax = 15;

/* list_orders → the open ones, newest first. */
export function formatOrdersList(result: unknown): string {
  const rows = record(result).orders;
  const orders = Array.isArray(rows) ? rows.map(record) : [];
  const open = orders.filter((order) => !settledStatuses.has(text(order.status)));
  if (!open.length) return "No orders need attention right now.";
  const lines = open.slice(0, ordersListMax).map((order) => {
    const who = [text(order.customer), text(order.phone)].filter(Boolean).join(" ");
    return `• ${text(order.order_number)} · ${taka(order.total_bdt)} · ${label(order.status)}${who ? ` · ${who}` : ""}`;
  });
  const more = open.length > ordersListMax ? `\n… and ${open.length - ordersListMax} more` : "";
  return `${open.length} order${open.length === 1 ? "" : "s"} need attention:\n${lines.join("\n")}${more}`;
}

/* get_order → the order, its customer and its lines. */
export function formatOrderDetail(result: unknown): string {
  const order = record(result);
  const number = text(order.order_number);
  if (!number) return "That order was not found.";
  const lines: string[] = [`${number} · ${label(order.status)} · ${taka(order.total_bdt)}`];
  const who = [text(order.customer), text(order.phone)].filter(Boolean).join(" · ");
  if (who) lines.push(who);
  const items = Array.isArray(order.lines) ? order.lines.map(record) : [];
  for (const line of items) {
    const quantity = Number(line.quantity);
    lines.push(
      `• ${Number.isFinite(quantity) ? quantity : "?"} × ${text(line.item)} — ${taka(line.total_bdt)}`,
    );
  }
  if (!items.length) lines.push("No lines were recorded on this order.");
  if (text(order.notes)) lines.push(`Note: ${text(order.notes)}`);
  return lines.join("\n");
}

/* get_daily_report → the day in four numbers and its orders. */
export function formatDailyReport(result: unknown): string {
  const report = record(result);
  const count = Number(report.order_count) || 0;
  const cancelled = Number(report.cancelled_count) || 0;
  const lines: string[] = [
    `Sales for ${text(report.date) || "today"}: ${taka(report.sales_total_bdt)} from ${count} order${count === 1 ? "" : "s"}${cancelled ? ` (${cancelled} cancelled)` : ""}`,
    `Stock: ${Number(report.units_in) || 0} units in, ${Number(report.units_out) || 0} units out`,
  ];
  const orders = Array.isArray(report.orders) ? report.orders.map(record) : [];
  for (const order of orders.slice(0, ordersListMax)) {
    lines.push(
      `• ${text(order.order_number)} · ${taka(order.total_bdt)} · ${label(order.status)}${text(order.customer) ? ` · ${text(order.customer)}` : ""}`,
    );
  }
  if (orders.length > ordersListMax) lines.push(`… and ${orders.length - ordersListMax} more`);
  return lines.join("\n");
}