/* Derivations the account page shows a shopper about their own orders.

   Everything here is computed from what get_my_orders already returns — the
   due figures deliberately have no RPC of their own, so the portal can never
   disagree with the order list it sits beside. A due (baki) sale is an order
   whose newest payment intent has provider 'due'; it stays owed until staff
   record the payment, which flips payment_status to 'paid'. */

import type { CustomerOrder } from "./supabase/database.types";

/* Statuses that still owe the shopper an update. */
const openStatuses = new Set<CustomerOrder["status"]>([
  "pending_payment",
  "paid",
  "processing",
  "partially_fulfilled",
]);

/* A cancelled due never became money owed; a refunded one was settled. */
const settledWithoutPayment = new Set<CustomerOrder["status"]>([
  "cancelled",
  "refunded",
]);

export function isDueOrder(order: CustomerOrder): boolean {
  return order.payment_method === "due";
}

/* Counter sales are numbered POS- by create_staff_sale; online orders ORD- by
   place_order. A counter sale left the shop in the customer's hands, so the
   delivery stepper and the cancel action are both wrong for it. */
export function isCounterSale(order: CustomerOrder): boolean {
  return order.order_number.startsWith("POS-");
}

export function isOutstandingDue(order: CustomerOrder): boolean {
  return (
    isDueOrder(order) &&
    order.payment_status !== "paid" &&
    !settledWithoutPayment.has(order.status)
  );
}

export type DueSummary = {
  /* BDT still owed across every open due order. */
  outstandingTotal: number;
  outstanding: CustomerOrder[];
  /* Dues the shop has recorded as collected. */
  cleared: CustomerOrder[];
};

export function summarizeDues(orders: CustomerOrder[]): DueSummary {
  const outstanding = orders.filter(isOutstandingDue);
  const cleared = orders.filter(
    (order) => isDueOrder(order) && order.payment_status === "paid",
  );
  return {
    outstandingTotal: outstanding.reduce(
      (sum, order) => sum + Number(order.total),
      0,
    ),
    outstanding,
    cleared,
  };
}

/* The four moments a shopper is waiting on, in delivery order. Cancelled and
   refunded orders return -1: they are off the track, not at a point on it. */
export const orderProgressSteps = [
  "Order placed",
  "Confirmed",
  "Preparing",
  "Delivered",
] as const;

export function orderProgressStep(status: CustomerOrder["status"]): number {
  switch (status) {
    case "draft":
    case "pending_payment":
      return 0;
    case "paid":
      return 1;
    case "processing":
    case "partially_fulfilled":
      return 2;
    case "fulfilled":
      return 3;
    default:
      return -1;
  }
}

export function isOpenOrder(order: CustomerOrder): boolean {
  /* A counter sale sits at "processing" but nothing is on its way. */
  return openStatuses.has(order.status) && !isCounterSale(order);
}

/* The order the overview leads with: the newest one still moving, or failing
   that the newest one at all, so the panel is never blank for a returning
   shopper. Orders arrive from get_my_orders newest first already, but sorting
   here keeps the answer right even if a caller reordered them. */
export function latestTrackedOrder(
  orders: CustomerOrder[],
): CustomerOrder | null {
  const byNewest = [...orders].sort(
    (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at),
  );
  return byNewest.find(isOpenOrder) ?? byNewest[0] ?? null;
}

/* When staff recorded a due as collected. record_due_payment leaves exactly
   this note on the order's event log; the order's own timestamps never move. */
export function dueClearedAt(order: CustomerOrder): string | null {
  for (let index = order.events.length - 1; index >= 0; index -= 1) {
    if (order.events[index].note === "Due payment received") {
      return order.events[index].created_at;
    }
  }
  return null;
}

export type BuyAgainEntry = {
  sku: string;
  name: string;
  /* When the shopper last ordered it, for the caption under the name. */
  lastOrderedAt: string;
  timesOrdered: number;
};

/* SKUs from past orders, most recently bought first, deduplicated. The caller
   still has to match each SKU against the live catalog — a product that has
   since been retired is not offered back. */
export function buyAgainEntries(
  orders: CustomerOrder[],
  limit = 8,
): BuyAgainEntry[] {
  const byNewest = [...orders]
    .filter((order) => !settledWithoutPayment.has(order.status))
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  const entries = new Map<string, BuyAgainEntry>();
  for (const order of byNewest) {
    for (const item of order.items) {
      const existing = entries.get(item.sku);
      if (existing) {
        existing.timesOrdered += 1;
      } else {
        entries.set(item.sku, {
          sku: item.sku,
          name: item.name,
          lastOrderedAt: order.created_at,
          timesOrdered: 1,
        });
      }
    }
  }
  return [...entries.values()].slice(0, limit);
}
