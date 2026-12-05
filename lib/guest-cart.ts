/* The guest basket: what a visitor with no Supabase session has in their
   basket, kept in this browser alone. Browsing creates nothing on the server;
   the anonymous session (and the customers row that goes with it) exists only
   once a guest actually places an order.

   A line is a SKU and a quantity — nothing else. Price, stock, name and image
   are looked up in the live catalog on every render, so a basket stored last
   week can never quote last week's price.

   No imports: this file is unit-tested with `node --experimental-strip-types`,
   which cannot resolve extensionless relative imports. */

export const guestCartStorageKey = "adhel-guest-cart-v1";

export type GuestCartLine = { sku: string; quantity: number };

function isUsableQuantity(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/* Later entries win over earlier ones for the same SKU, and the SKU's place
   in the basket is where it first appeared. SKUs are case-sensitive: that is
   how the catalog stores them and how set_cart_item matches them. */
function dedupeLines(lines: GuestCartLine[]): GuestCartLine[] {
  const bySku = new Map<string, number>();
  for (const line of lines) bySku.set(line.sku, line.quantity);
  return Array.from(bySku, ([sku, quantity]) => ({ sku, quantity }));
}

/* Tolerant of anything localStorage may hand back: missing, not JSON, not an
   array, entries that are not objects, quantities that are strings, NaN,
   negative or zero. Whatever survives is a positive-quantity line. */
export function parseGuestCart(raw: string | null): GuestCartLine[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  const lines: GuestCartLine[] = [];
  for (const entry of parsed) {
    if (!entry || typeof entry !== "object") continue;
    const { sku, quantity } = entry as { sku?: unknown; quantity?: unknown };
    if (typeof sku !== "string" || !sku) continue;
    if (!isUsableQuantity(quantity)) continue;
    lines.push({ sku, quantity });
  }
  return dedupeLines(lines);
}

export function serializeGuestCart(lines: GuestCartLine[]): string {
  return JSON.stringify(
    dedupeLines(lines.filter((line) => isUsableQuantity(line.quantity))).map(
      ({ sku, quantity }) => ({ sku, quantity }),
    ),
  );
}

/* Returns a new list; a quantity of zero or less removes the line. */
export function setGuestCartLine(
  lines: GuestCartLine[],
  sku: string,
  quantity: number,
): GuestCartLine[] {
  const current = dedupeLines(lines);
  if (!isUsableQuantity(quantity)) {
    return current.filter((line) => line.sku !== sku);
  }
  if (current.some((line) => line.sku === sku)) {
    return current.map((line) =>
      line.sku === sku ? { sku, quantity } : line,
    );
  }
  return [...current, { sku, quantity }];
}

/* The writes that bring a server basket up to a guest's basket when the two
   meet — a guest signing in, or checkout creating their anonymous session.

   For each guest line the server quantity becomes max(server, guest), clamped
   to `limitFor(sku)` (live stock and the unit ceiling, as the caller works it
   out). Lines only the server has are left alone, so nothing an account
   already had is lost to a smaller guest basket. A SKU whose limit is zero or
   less — out of stock, or gone from the catalog — is skipped rather than
   written, and a SKU whose server quantity already matches is not written at
   all, so a repeated merge is a no-op. */
export function planGuestCartMerge(
  serverLines: GuestCartLine[],
  guestLines: GuestCartLine[],
  limitFor: (sku: string) => number,
): GuestCartLine[] {
  const server = new Map<string, number>();
  for (const line of serverLines) {
    server.set(line.sku, Number.isFinite(line.quantity) ? line.quantity : 0);
  }

  const writes: GuestCartLine[] = [];
  for (const guest of dedupeLines(guestLines)) {
    if (!isUsableQuantity(guest.quantity)) continue;
    const limit = limitFor(guest.sku);
    if (!Number.isFinite(limit) || limit <= 0) continue;
    const current = server.get(guest.sku) ?? 0;
    const wanted = Math.min(limit, Math.max(current, guest.quantity));
    if (wanted !== current) writes.push({ sku: guest.sku, quantity: wanted });
  }
  return writes;
}
