/* Order-status notices for the storefront bell a signed-in shopper sees.
 *
 * A notice is a small, per-browser record of one of the shopper's orders
 * changing state — confirmed, being prepared, delivered, cancelled. The store
 * lives in localStorage so the bell keeps its list across reloads, and
 * `seenUntil` remembers how far the catch-up query has looked, so a change
 * staff made while the tab was closed still lands in the bell on the next
 * visit — without ever re-announcing changes that were already there.
 *
 * Every notice is built from a `public.order_status_events` row the database
 * handed over, matched to an order number `get_my_orders` returned. Nothing
 * here invents an order or a status.
 *
 * Kept free of runtime imports so the node test can load it directly. The
 * staff bell (`lib/order-notices.ts`) has the same shape on purpose; the two
 * are separate because they answer different people and must not drift
 * together by accident.
 */

export type CustomerNoticeStatus =
  | "pending_payment"
  | "paid"
  | "processing"
  | "partially_fulfilled"
  | "fulfilled"
  | "cancelled"
  | "refunded";

export type CustomerOrderNotice = {
  /* The status event's id, so one event can never become two notices. */
  id: string;
  orderId: string;
  orderNumber: string;
  status: CustomerNoticeStatus;
  /* The event's note — for a cancellation, the reason staff wrote for the
     shopper. Null when the event carried none. */
  note: string | null;
  /* ISO timestamp the status changed. */
  at: string;
  /* ISO timestamp the notice was opened or marked read; null while unread. */
  readAt: string | null;
};

export type CustomerOrderNoticeStore = {
  /* Status changes on or before this instant have already been considered;
     null on a browser that has never run the bell before. */
  seenUntil: string | null;
  /* Newest first. */
  notices: CustomerOrderNotice[];
};

export const customerOrderNoticeStorageKey = "adhel-customer-order-notices";
export const customerOrderNoticeSoundKey = "adhel-customer-order-sound";
export const customerOrderNoticesMax = 40;

export const emptyCustomerOrderNoticeStore: CustomerOrderNoticeStore = {
  seenUntil: null,
  notices: [],
};

const noticeStatuses: ReadonlySet<string> = new Set<CustomerNoticeStatus>([
  "pending_payment",
  "paid",
  "processing",
  "partially_fulfilled",
  "fulfilled",
  "cancelled",
  "refunded",
]);

function asNoticeStatus(value: unknown): CustomerNoticeStatus | null {
  return typeof value === "string" && noticeStatuses.has(value)
    ? (value as CustomerNoticeStatus)
    : null;
}

/* Reads the store back from storage, tolerating anything that is not the
   shape written above — an older version, a hand-edited value, or garbage. */
export function parseCustomerOrderNoticeStore(
  raw: string | null | undefined,
): CustomerOrderNoticeStore {
  if (!raw) return emptyCustomerOrderNoticeStore;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return emptyCustomerOrderNoticeStore;
    const record = parsed as Record<string, unknown>;
    const seenUntil =
      typeof record.seenUntil === "string" && Number.isFinite(Date.parse(record.seenUntil))
        ? record.seenUntil
        : null;
    const notices = Array.isArray(record.notices)
      ? record.notices
          .map((entry) => noticeFromStored(entry))
          .filter((entry): entry is CustomerOrderNotice => entry !== null)
      : [];
    return { seenUntil, notices: sortNotices(notices).slice(0, customerOrderNoticesMax) };
  } catch {
    return emptyCustomerOrderNoticeStore;
  }
}

function noticeFromStored(entry: unknown): CustomerOrderNotice | null {
  if (!entry || typeof entry !== "object") return null;
  const record = entry as Record<string, unknown>;
  if (
    typeof record.id !== "string" ||
    typeof record.orderId !== "string" ||
    typeof record.orderNumber !== "string"
  ) {
    return null;
  }
  const status = asNoticeStatus(record.status);
  if (!status) return null;
  if (typeof record.at !== "string" || !Number.isFinite(Date.parse(record.at))) return null;
  return {
    id: record.id,
    orderId: record.orderId,
    orderNumber: record.orderNumber,
    status,
    note: typeof record.note === "string" && record.note.trim() ? record.note : null,
    at: record.at,
    readAt: typeof record.readAt === "string" ? record.readAt : null,
  };
}

/* The parts of a `public.order_status_events` row the bell reads — the shape
   realtime hands over on INSERT and the shape a direct select returns. */
export type OrderStatusEventRow = {
  id: string;
  order_id: string;
  status: string;
  note: string | null;
  actor_id: string | null;
  created_at: string;
};

export function statusEventFromRow(row: unknown): OrderStatusEventRow | null {
  if (!row || typeof row !== "object") return null;
  const record = row as Record<string, unknown>;
  if (
    typeof record.id !== "string" ||
    typeof record.order_id !== "string" ||
    typeof record.status !== "string"
  ) {
    return null;
  }
  const createdAt = typeof record.created_at === "string" ? record.created_at : "";
  if (!Number.isFinite(Date.parse(createdAt))) return null;
  return {
    id: record.id,
    order_id: record.order_id,
    status: record.status,
    note: typeof record.note === "string" ? record.note : null,
    actor_id: typeof record.actor_id === "string" ? record.actor_id : null,
    created_at: new Date(createdAt).toISOString(),
  };
}

/* Which events are news to the shopper. Their own actions are not: placing
   the order and cancelling it themselves both write an event, and a bell that
   rang for those would be telling them what they just did. A null actor is a
   system change and counts. */
export function isNotifiableStatusEvent(
  event: OrderStatusEventRow,
  selfId: string | null,
): boolean {
  if (!asNoticeStatus(event.status)) return false;
  if (selfId && event.actor_id === selfId) return false;
  return true;
}

/* Builds a notice from an event row and the order number `get_my_orders`
   reported for that order. Returns null when the order is not one of the
   shopper's — the caller should refresh its order list and try once more,
   then drop the event rather than show a number it does not have. */
export function noticeFromStatusEvent(
  event: OrderStatusEventRow,
  orderNumbers: { get(orderId: string): string | undefined },
): CustomerOrderNotice | null {
  const status = asNoticeStatus(event.status);
  if (!status) return null;
  const orderNumber = orderNumbers.get(event.order_id);
  if (!orderNumber) return null;
  const note = event.note?.trim();
  return {
    id: event.id,
    orderId: event.order_id,
    orderNumber,
    status,
    note: note ? note : null,
    at: event.created_at,
    readAt: null,
  };
}

function sortNotices(notices: CustomerOrderNotice[]): CustomerOrderNotice[] {
  return [...notices].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

function laterIso(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  return Date.parse(b) > Date.parse(a) ? b : a;
}

/* Adds one notice, returning the same store when the event is already
   listed — so a realtime event and a catch-up query for the same change can
   never produce two entries or two alerts. */
export function addCustomerOrderNotice(
  store: CustomerOrderNoticeStore,
  notice: CustomerOrderNotice,
): { store: CustomerOrderNoticeStore; added: boolean } {
  if (store.notices.some((entry) => entry.id === notice.id)) return { store, added: false };
  const notices = sortNotices([{ ...notice, readAt: null }, ...store.notices]).slice(
    0,
    customerOrderNoticesMax,
  );
  return {
    store: { seenUntil: laterIso(store.seenUntil, notice.at), notices },
    added: true,
  };
}

/* Folds in events fetched after a (re)connect. On a browser that has never
   run the bell, nothing is announced — the history is not news — and the
   watermark simply starts now. Otherwise every change newer than the
   watermark that is not already listed becomes an unread notice. */
export function catchUpCustomerOrderNotices(
  store: CustomerOrderNoticeStore,
  rows: CustomerOrderNotice[],
  now: string,
): { store: CustomerOrderNoticeStore; added: CustomerOrderNotice[] } {
  if (!store.seenUntil) {
    return { store: { ...store, seenUntil: now }, added: [] };
  }
  const since = Date.parse(store.seenUntil);
  let next = store;
  const added: CustomerOrderNotice[] = [];
  for (const row of sortNotices(rows)) {
    if (Date.parse(row.at) <= since) continue;
    const result = addCustomerOrderNotice(next, row);
    if (result.added) {
      next = result.store;
      added.push(row);
    }
  }
  return { store: { ...next, seenUntil: laterIso(next.seenUntil, now) }, added };
}

export function markCustomerOrderNoticesRead(
  store: CustomerOrderNoticeStore,
  ids: "all" | string[],
  now: string,
): CustomerOrderNoticeStore {
  const wanted = ids === "all" ? null : new Set(ids);
  let changed = false;
  const notices = store.notices.map((entry) => {
    if (entry.readAt || (wanted && !wanted.has(entry.id))) return entry;
    changed = true;
    return { ...entry, readAt: now };
  });
  return changed ? { ...store, notices } : store;
}

export function clearCustomerOrderNotices(
  store: CustomerOrderNoticeStore,
): CustomerOrderNoticeStore {
  return store.notices.length ? { ...store, notices: [] } : store;
}

export function unreadCustomerOrderNoticeCount(store: CustomerOrderNoticeStore): number {
  return store.notices.reduce((count, entry) => count + (entry.readAt ? 0 : 1), 0);
}

/* The sentence a shopper is told for each change. The short chip beside it
   in the account page comes from `customerOrderStatusLabel`; these are the
   longer, spoken forms the bell, the card, and the desktop pop-up all share,
   so the three never disagree about what happened. */
const headlines: Record<CustomerNoticeStatus, string> = {
  pending_payment: "Order received",
  paid: "Payment confirmed",
  processing: "Your order is being prepared",
  partially_fulfilled: "Part of your order has been delivered",
  fulfilled: "Delivered / handed over",
  cancelled: "Your order was cancelled",
  refunded: "Your order was refunded",
};

export function customerNoticeHeadline(status: CustomerNoticeStatus): string {
  return headlines[status];
}

/* Title and body for the desktop pop-up and the in-page card. A cancellation
   carries the reason staff wrote, because "cancelled" with no why is the one
   message that sends a shopper straight to the phone. */
export function describeCustomerOrderNotice(notice: CustomerOrderNotice): {
  title: string;
  body: string;
} {
  const title = `${headlines[notice.status]} — ${notice.orderNumber}`;
  if (notice.status === "cancelled") {
    return {
      title,
      body: notice.note ? `Reason: ${notice.note}` : "Contact us if you were not expecting this.",
    };
  }
  return { title, body: `Order ${notice.orderNumber} · Adhel Mart` };
}

/* Short relative wording for the bell list. Anything older than a day shows
   the date, so the list never says "3 days ago" next to a stale change. */
export function relativeCustomerNoticeTime(iso: string, now: number): string {
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return "";
  const seconds = Math.max(0, Math.round((now - then) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return new Date(then).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}
