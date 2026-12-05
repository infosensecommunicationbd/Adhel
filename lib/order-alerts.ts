/* Order alerts: the message the shop's Telegram chat receives when a website
 * order lands, and the checks the receiving route applies before it trusts a
 * request.
 *
 * The database decides when an alert is due — a deferred trigger on
 * public.orders (20261112000500) — and posts the order as JSON to
 * /api/order-alerts with a shared secret. This module turns that JSON into
 * the Telegram text and verifies the secret. It knows nothing about Supabase
 * or Telegram's API, so the node test can load it directly.
 */

export type OrderAlertItem = {
  name: string;
  variant: string;
  sku: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
};

export type OrderAlertOrder = {
  id: string;
  orderNumber: string;
  placedAt: string | null;
  status: string;
  currency: string;
  subtotal: number;
  discount: number;
  deliveryFee: number;
  total: number;
  couponCode: string | null;
  paymentMethod: string | null;
  paymentReference: string | null;
  customer: { name: string; phone: string; email: string | null };
  address: { line1: string; line2: string; area: string; city: string; postalCode: string };
  items: OrderAlertItem[];
  notes: string | null;
};

export type OrderAlert =
  | { kind: "test"; requestedBy: string | null; at: string | null }
  | { kind: "order_placed"; order: OrderAlertOrder };

/* Telegram caps a message at 4096 characters. Twenty-five lines plus the
   header stays inside it for any realistic product name; past that the
   message says how many lines it left out, and the portal has the rest. */
export const orderAlertMaxItems = 25;
export const orderAlertMaxNoteChars = 300;
export const orderAlertMaxBodyBytes = 64_000;
export const telegramMessageMaxChars = 4000;

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function optionalText(value: unknown): string | null {
  const trimmed = text(value);
  return trimmed ? trimmed : null;
}

function amount(value: unknown): number | null {
  const parsed =
    typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/* The body the database posts, checked field by field. Anything that is not
   recognisably an alert is null: the route then answers 400 rather than
   sending a half-empty message. */
export function parseOrderAlert(raw: unknown): OrderAlert | null {
  const body = record(raw);
  if (body.kind === "test") {
    return { kind: "test", requestedBy: optionalText(body.requested_by), at: optionalText(body.at) };
  }
  if (body.kind !== "order_placed") return null;
  const order = parseOrder(body.order);
  return order ? { kind: "order_placed", order } : null;
}

function parseOrder(raw: unknown): OrderAlertOrder | null {
  const source = record(raw);
  const id = text(source.id);
  const orderNumber = text(source.order_number);
  const total = amount(source.total);
  if (!id || !orderNumber || total === null) return null;
  const customer = record(source.customer);
  const address = record(source.address);
  const items = Array.isArray(source.items)
    ? source.items.map(parseItem).filter((item): item is OrderAlertItem => item !== null)
    : [];
  return {
    id,
    orderNumber,
    placedAt: optionalText(source.placed_at),
    status: text(source.status),
    currency: text(source.currency) || "BDT",
    subtotal: amount(source.subtotal) ?? 0,
    discount: amount(source.discount) ?? 0,
    deliveryFee: amount(source.delivery_fee) ?? 0,
    total,
    couponCode: optionalText(source.coupon_code),
    paymentMethod: optionalText(source.payment_method),
    paymentReference: optionalText(source.payment_reference),
    customer: {
      name: text(customer.name),
      phone: text(customer.phone),
      email: optionalText(customer.email),
    },
    address: {
      line1: text(address.line1),
      line2: text(address.line2),
      area: text(address.area),
      city: text(address.city),
      postalCode: text(address.postal_code),
    },
    items,
    notes: optionalText(source.notes),
  };
}

function parseItem(raw: unknown): OrderAlertItem | null {
  const source = record(raw);
  const name = text(source.name);
  const quantity = amount(source.quantity);
  if (!name || quantity === null) return null;
  const unitPrice = amount(source.unit_price) ?? 0;
  const lineTotal = amount(source.line_total) ?? Math.round(quantity * unitPrice * 100) / 100;
  return {
    name,
    variant: text(source.variant),
    sku: text(source.sku),
    quantity,
    unitPrice,
    lineTotal,
  };
}

/* ৳1,250 for whole taka, ৳12.50 otherwise — the storefront's own sign, with
   the grouping staff are used to reading. */
export function formatTaka(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  const whole = Number.isInteger(rounded);
  return `৳${rounded.toLocaleString("en-US", {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatQuantity(value: number): string {
  return Number.isInteger(value)
    ? String(value)
    : value.toLocaleString("en-US", { maximumFractionDigits: 3 });
}

const paymentMethodLabels: Record<string, string> = {
  cash_on_delivery: "Cash on delivery",
  bkash: "bKash",
  nagad: "Nagad",
  rocket: "Rocket",
  card: "Card",
  due: "Due",
};

export function paymentMethodLabel(method: string | null): string {
  if (!method) return "Payment not recorded";
  return paymentMethodLabels[method] ?? method.replaceAll("_", " ");
}

/* Telegram parses the message as HTML; a product called "Lux <Soft>" must
   not swallow the rest of the line. */
export function escapeTelegramHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

/* "Rupchanda Soyabean Oil 5 L" — the variant is appended when it says
   something the product name does not. Single-variant products carry a
   placeholder variant name that would only add noise. */
export function itemLabel(item: OrderAlertItem): string {
  const variant = item.variant.trim();
  if (!variant) return item.name;
  if (variant.toLowerCase() === "default") return item.name;
  if (variant.toLowerCase() === item.name.toLowerCase()) return item.name;
  return `${item.name} ${variant}`;
}

export function formatDeliveryAddress(address: OrderAlertOrder["address"]): string {
  const cityLine = [address.city, address.postalCode].filter(Boolean).join(" ");
  return [address.line1, address.line2, address.area, cityLine].filter(Boolean).join(", ");
}

/* The Telegram message, in Telegram's HTML dialect. One message per order:
   what was bought, for how much, who ordered it, where it goes, and a link
   back into the portal. */
export function orderAlertMessage(alert: OrderAlert, portalUrl: string): string {
  if (alert.kind === "test") {
    const who = alert.requestedBy ? ` by ${escapeTelegramHtml(alert.requestedBy)}` : "";
    return [
      "✅ <b>Adhel Mart order alerts are working.</b>",
      `This test was sent from the staff portal${who}. Every new website order will arrive in this chat the moment it is placed.`,
    ].join("\n");
  }
  /* Shrink the line list until the message fits, rather than cutting the
     text and leaving Telegram an unclosed tag it would refuse. */
  let message = buildOrderMessage(alert.order, portalUrl, orderAlertMaxItems);
  let limit = orderAlertMaxItems;
  while (message.length > telegramMessageMaxChars && limit > 1) {
    limit = Math.floor(limit / 2);
    message = buildOrderMessage(alert.order, portalUrl, limit);
  }
  return message;
}

function buildOrderMessage(order: OrderAlertOrder, portalUrl: string, itemLimit: number): string {
  const esc = escapeTelegramHtml;
  const lines: string[] = [];
  lines.push(`🛒 <b>New website order ${esc(order.orderNumber)}</b>`);
  const payment = [paymentMethodLabel(order.paymentMethod)];
  if (order.paymentReference) payment.push(`ref ${order.paymentReference}`);
  lines.push(`<b>${formatTaka(order.total)}</b> · ${esc(payment.join(" · "))}`);
  lines.push("");

  lines.push(`👤 ${esc(order.customer.name || "Name not given")}`);
  lines.push(`📞 ${esc(order.customer.phone || "No phone number")}`);
  const where = formatDeliveryAddress(order.address);
  lines.push(`📍 ${esc(where || "No address given")}`);
  lines.push("");

  const shown = order.items.slice(0, itemLimit);
  if (shown.length === 0) {
    lines.push("No lines were recorded on this order.");
  }
  for (const item of shown) {
    lines.push(
      `• ${formatQuantity(item.quantity)} × ${esc(itemLabel(item))} — ${formatTaka(item.lineTotal)}`,
    );
  }
  if (order.items.length > shown.length) {
    lines.push(`… and ${order.items.length - shown.length} more lines`);
  }
  lines.push("");

  const breakdown = [`Subtotal ${formatTaka(order.subtotal)}`];
  if (order.discount > 0) {
    const coupon = order.couponCode ? ` (${esc(order.couponCode)})` : "";
    breakdown.push(`discount −${formatTaka(order.discount)}${coupon}`);
  }
  breakdown.push(
    order.deliveryFee > 0 ? `delivery ${formatTaka(order.deliveryFee)}` : "free delivery",
  );
  lines.push(breakdown.join(" · "));
  if (order.notes) {
    const note =
      order.notes.length > orderAlertMaxNoteChars
        ? `${order.notes.slice(0, orderAlertMaxNoteChars)}…`
        : order.notes;
    lines.push(`📝 ${esc(note)}`);
  }
  lines.push("");
  lines.push(
    `<a href="${esc(portalUrl)}">Open the staff portal</a> and search for ${esc(order.orderNumber)}.`,
  );
  return lines.join("\n");
}

/* The chats the database wants this alert in (Settings › Telegram). Empty
   means "use the server's TELEGRAM_CHAT_ID". */
export function alertChatIds(raw: unknown): number[] {
  const body = record(raw);
  if (!Array.isArray(body.chat_ids)) return [];
  const ids: number[] = [];
  for (const value of body.chat_ids) {
    const id = typeof value === "number" ? value : Number(value);
    if (Number.isInteger(id) && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

/* "Bearer <secret>" → the secret, or null for anything else. */
export function bearerToken(header: string | null | undefined): string | null {
  if (!header) return null;
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header);
  return match ? match[1] : null;
}

/* Compares the shared secret without leaking its length or a matching
   prefix through timing: every byte is looked at whatever the input. */
export function secretsMatch(expected: string, provided: string | null | undefined): boolean {
  if (!expected || !provided) return false;
  const left = new TextEncoder().encode(expected);
  const right = new TextEncoder().encode(provided);
  let difference = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    difference |= (left[index] ?? 0) ^ (right[index] ?? 0);
  }
  return difference === 0;
}
