/* New-order notices for the staff portal bell.
 *
 * A notice is a small, per-browser record of a storefront order arriving.
 * The store lives in localStorage so the bell keeps its list across reloads,
 * and `seenUntil` remembers how far the catch-up query has looked, so an
 * order placed while the browser was closed still lands in the bell on the
 * next open — without ever re-announcing orders that were already there.
 *
 * Kept free of runtime imports so the node test can load it directly.
 */

export type OrderNoticeSource = "storefront" | "staff";

export type OrderNotice = {
  id: string;
  orderNumber: string;
  total: number;
  /* ISO timestamp the order was placed. */
  placedAt: string;
  source: OrderNoticeSource;
  /* ISO timestamp the notice was opened or marked read; null while unread. */
  readAt: string | null;
};

export type OrderNoticeStore = {
  /* Orders placed on or before this instant have already been considered;
     null on a browser that has never run the portal before. */
  seenUntil: string | null;
  /* Newest first. */
  notices: OrderNotice[];
};

export const orderNoticeStorageKey = "adhel-staff-order-notices";
export const orderNoticeSoundKey = "adhel-staff-order-sound";
export const orderNoticesMax = 40;

export const emptyOrderNoticeStore: OrderNoticeStore = {
  seenUntil: null,
  notices: [],
};

/* Reads the store back from storage, tolerating anything that is not the
   shape written above — an older version, a hand-edited value, or garbage. */
export function parseOrderNoticeStore(raw: string | null | undefined): OrderNoticeStore {
  if (!raw) return emptyOrderNoticeStore;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return emptyOrderNoticeStore;
    const record = parsed as Record<string, unknown>;
    const seenUntil =
      typeof record.seenUntil === "string" && Number.isFinite(Date.parse(record.seenUntil))
        ? record.seenUntil
        : null;
    const notices = Array.isArray(record.notices)
      ? record.notices
          .map((entry) => noticeFromStored(entry))
          .filter((entry): entry is OrderNotice => entry !== null)
      : [];
    return { seenUntil, notices: sortNotices(notices).slice(0, orderNoticesMax) };
  } catch {
    return emptyOrderNoticeStore;
  }
}

function noticeFromStored(entry: unknown): OrderNotice | null {
  if (!entry || typeof entry !== "object") return null;
  const record = entry as Record<string, unknown>;
  if (typeof record.id !== "string" || typeof record.orderNumber !== "string") return null;
  if (typeof record.placedAt !== "string" || !Number.isFinite(Date.parse(record.placedAt))) {
    return null;
  }
  return {
    id: record.id,
    orderNumber: record.orderNumber,
    total: typeof record.total === "number" && Number.isFinite(record.total) ? record.total : 0,
    placedAt: record.placedAt,
    source: record.source === "staff" ? "staff" : "storefront",
    readAt: typeof record.readAt === "string" ? record.readAt : null,
  };
}

/* Builds a notice from a raw `public.orders` row — the shape realtime hands
   over on INSERT and the shape a direct select returns. Returns null for
   anything that is not recognisably an order. */
export function noticeFromOrderRow(row: unknown): OrderNotice | null {
  if (!row || typeof row !== "object") return null;
  const record = row as Record<string, unknown>;
  if (typeof record.id !== "string" || typeof record.order_number !== "string") return null;
  const placedAt = typeof record.created_at === "string" ? record.created_at : "";
  if (!Number.isFinite(Date.parse(placedAt))) return null;
  const total = Number(record.total);
  return {
    id: record.id,
    orderNumber: record.order_number,
    total: Number.isFinite(total) ? total : 0,
    placedAt: new Date(placedAt).toISOString(),
    source: record.order_source === "staff" ? "staff" : "storefront",
    readAt: null,
  };
}

/* Only orders shoppers place on the website ring the bell. Sales staff
   record at the counter are their own doing and already on screen. */
export function isNotifiableOrder(notice: OrderNotice): boolean {
  return notice.source === "storefront";
}

function sortNotices(notices: OrderNotice[]): OrderNotice[] {
  return [...notices].sort((a, b) => Date.parse(b.placedAt) - Date.parse(a.placedAt));
}

function laterIso(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  return Date.parse(b) > Date.parse(a) ? b : a;
}

/* Adds one notice, returning the same store when the order is already
   listed — so a realtime event and a catch-up query for the same order can
   never produce two entries or two alerts. */
export function addOrderNotice(
  store: OrderNoticeStore,
  notice: OrderNotice,
): { store: OrderNoticeStore; added: boolean } {
  if (!isNotifiableOrder(notice)) return { store, added: false };
  if (store.notices.some((entry) => entry.id === notice.id)) return { store, added: false };
  const notices = sortNotices([{ ...notice, readAt: null }, ...store.notices]).slice(
    0,
    orderNoticesMax,
  );
  return {
    store: { seenUntil: laterIso(store.seenUntil, notice.placedAt), notices },
    added: true,
  };
}

/* Folds in orders fetched after a (re)connect. On a browser that has never
   run the portal, nothing is announced — the history is not news — and the
   watermark simply starts now. Otherwise every storefront order newer than
   the watermark that is not already listed becomes an unread notice. */
export function catchUpOrderNotices(
  store: OrderNoticeStore,
  rows: OrderNotice[],
  now: string,
): { store: OrderNoticeStore; added: OrderNotice[] } {
  if (!store.seenUntil) {
    return { store: { ...store, seenUntil: now }, added: [] };
  }
  const since = Date.parse(store.seenUntil);
  let next = store;
  const added: OrderNotice[] = [];
  for (const row of sortNotices(rows)) {
    if (Date.parse(row.placedAt) <= since) continue;
    const result = addOrderNotice(next, row);
    if (result.added) {
      next = result.store;
      added.push(row);
    }
  }
  return { store: { ...next, seenUntil: laterIso(next.seenUntil, now) }, added };
}

export function markOrderNoticesRead(
  store: OrderNoticeStore,
  ids: "all" | string[],
  now: string,
): OrderNoticeStore {
  const wanted = ids === "all" ? null : new Set(ids);
  let changed = false;
  const notices = store.notices.map((entry) => {
    if (entry.readAt || (wanted && !wanted.has(entry.id))) return entry;
    changed = true;
    return { ...entry, readAt: now };
  });
  return changed ? { ...store, notices } : store;
}

export function clearOrderNotices(store: OrderNoticeStore): OrderNoticeStore {
  return store.notices.length ? { ...store, notices: [] } : store;
}

export function unreadOrderNoticeCount(store: OrderNoticeStore): number {
  return store.notices.reduce((count, entry) => count + (entry.readAt ? 0 : 1), 0);
}

/* The words a desktop notification and the in-portal card both use, so the
   two never disagree about what arrived. */
export function describeOrderNotice(
  notice: OrderNotice,
  formatAmount: (value: number) => string,
  customerName?: string | null,
): { title: string; body: string } {
  const who = customerName?.trim();
  return {
    title: `New order ${notice.orderNumber}`,
    body: `${formatAmount(notice.total)}${who ? ` · ${who}` : ""} · placed on the website`,
  };
}

/* Short relative wording for the bell list. Anything older than a day shows
   the date, so the list never says "3 days ago" next to a stale order. */
export function relativeOrderTime(iso: string, now: number): string {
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
