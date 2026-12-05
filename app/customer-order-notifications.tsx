"use client";

/* Order-status notifications for a signed-in shopper: the bell in the
   storefront header and the account header, the card that slides in at the
   bottom-right when staff move an order along, and the desktop notification
   the browser shows on the shopper's behalf.

   Everything here is per-browser. The bell's list and the sound preference
   live in localStorage; desktop alerts are whatever the browser's own
   permission says. Nothing is written to the database, and nothing is shown
   that realtime or get_my_orders did not report.

   This deliberately mirrors the staff bell (app/staff-portal/order-
   notifications.tsx) without importing from it: the portal and the storefront
   are separate on purpose, and the two bells answer different people. */

import {
  Bell,
  BellOff,
  BellRing,
  Check,
  CheckCircle2,
  ChefHat,
  PackageCheck,
  Receipt,
  RotateCcw,
  Volume2,
  VolumeX,
  X,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CustomerOrder, Database } from "../lib/supabase/database.types";
import { createClient } from "../lib/supabase/client";
import { customerOrderStatusLabel } from "../lib/order-status";
import {
  addCustomerOrderNotice,
  catchUpCustomerOrderNotices,
  clearCustomerOrderNotices,
  customerNoticeHeadline,
  customerOrderNoticeSoundKey,
  customerOrderNoticeStorageKey,
  describeCustomerOrderNotice,
  emptyCustomerOrderNoticeStore,
  isNotifiableStatusEvent,
  markCustomerOrderNoticesRead,
  noticeFromStatusEvent,
  parseCustomerOrderNoticeStore,
  relativeCustomerNoticeTime,
  statusEventFromRow,
  unreadCustomerOrderNoticeCount,
  type CustomerNoticeStatus,
  type CustomerOrderNotice,
  type CustomerOrderNoticeStore,
} from "../lib/customer-order-notices";

type Client = SupabaseClient<Database>;

type DesktopAlertState = "unsupported" | "off" | "on" | "blocked";

/* One list per account, so a shared phone never shows the previous
   shopper's orders to the next one. */
function storageKeyFor(userId: string): string {
  return `${customerOrderNoticeStorageKey}:${userId}`;
}

function readStore(userId: string | null): CustomerOrderNoticeStore {
  if (!userId) return emptyCustomerOrderNoticeStore;
  try {
    return parseCustomerOrderNoticeStore(window.localStorage.getItem(storageKeyFor(userId)));
  } catch {
    return emptyCustomerOrderNoticeStore;
  }
}

function writeStore(userId: string | null, store: CustomerOrderNoticeStore) {
  if (!userId) return;
  try {
    window.localStorage.setItem(storageKeyFor(userId), JSON.stringify(store));
  } catch {
    /* Private mode or a full quota: the bell still works for this visit. */
  }
}

function readSoundPreference(): boolean {
  try {
    return window.localStorage.getItem(customerOrderNoticeSoundKey) !== "off";
  } catch {
    return true;
  }
}

function desktopAlertState(): DesktopAlertState {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  if (Notification.permission === "granted") return "on";
  if (Notification.permission === "denied") return "blocked";
  return "off";
}

/* Two soft tones, generated on the spot so there is no audio file to cache.
   Browsers only let a page make sound after the user has interacted with
   it; a shopper who signed in has. */
function playNoticeChime() {
  try {
    const AudioCtx =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const context = new AudioCtx();
    const start = context.currentTime;
    for (const [frequency, at] of [
      [784, 0],
      [1046.5, 0.16],
    ] as const) {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = "sine";
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, start + at);
      gain.gain.exponentialRampToValueAtTime(0.16, start + at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + at + 0.35);
      oscillator.connect(gain).connect(context.destination);
      oscillator.start(start + at);
      oscillator.stop(start + at + 0.4);
    }
    window.setTimeout(() => void context.close().catch(() => undefined), 1200);
  } catch {
    /* No audio is never worth an error. */
  }
}

/* Shows the browser's own notification. A plain Notification is preferred
   because its click lands straight back in this tab; Android Chrome refuses
   that constructor and wants a service worker's copy instead, so any
   registration the origin has is tried before giving up. */
async function showSystemNotification(
  title: string,
  body: string,
  tag: string,
  onOpen: () => void,
) {
  if (desktopAlertState() !== "on") return;
  const options: NotificationOptions = {
    body,
    tag,
    icon: "/icon-192.png",
    badge: "/icon-192.png",
  };
  try {
    const notification = new Notification(title, options);
    notification.onclick = () => {
      window.focus();
      onOpen();
      notification.close();
    };
    return;
  } catch {
    /* Fall through to the worker. */
  }
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    await registration?.showNotification(title, options);
  } catch {
    /* Neither route available: the in-page card still showed. */
  }
}

function clientOrNull(): Client | null {
  try {
    return createClient();
  } catch {
    /* Supabase unconfigured: there is nothing to listen to. */
    return null;
  }
}

type UseCustomerOrderNoticesOptions = {
  /* The signed-in shopper's auth id; null while signed out, which turns the
     listener off. Their own actions are matched against it. */
  userId: string | null;
  /* Takes the shopper to their orders. */
  onOpenOrders: () => void;
};

export function useCustomerOrderNotices({ userId, onOpenOrders }: UseCustomerOrderNoticesOptions) {
  /* Read once: the server has no storage and renders the empty bell; the
     browser's first render has the list. */
  const [store, setStore] = useState<CustomerOrderNoticeStore>(() =>
    typeof window === "undefined" ? emptyCustomerOrderNoticeStore : readStore(userId),
  );
  /* The account can change under a mounted shell (sign in, sign out, switch);
     the list follows it during the same render, never showing a stale one. */
  const [storeUser, setStoreUser] = useState(userId);
  if (storeUser !== userId) {
    setStoreUser(userId);
    setStore(typeof window === "undefined" ? emptyCustomerOrderNoticeStore : readStore(userId));
  }
  const [alert, setAlert] = useState<{ notice: CustomerOrderNotice; extra: number } | null>(null);
  const [soundOn, setSoundOn] = useState(() =>
    typeof window === "undefined" ? true : readSoundPreference(),
  );
  const [desktop, setDesktop] = useState<DesktopAlertState>(() => desktopAlertState());
  const storeRef = useRef(store);
  const openRef = useRef(onOpenOrders);
  const soundRef = useRef(soundOn);
  /* The listener below outlives any one render; these refs hand it the
     latest navigation and sound preference without resubscribing. */
  useEffect(() => {
    openRef.current = onOpenOrders;
    soundRef.current = soundOn;
  }, [onOpenOrders, soundOn]);
  /* Keeps the ref in step when the account switch above replaces the store. */
  useEffect(() => {
    storeRef.current = store;
  }, [store]);

  const commit = useCallback((next: CustomerOrderNoticeStore) => {
    if (next === storeRef.current) return;
    storeRef.current = next;
    setStore(next);
    writeStore(userId, next);
  }, [userId]);

  const openNotice = useCallback(
    (notice: CustomerOrderNotice) => {
      commit(
        markCustomerOrderNoticesRead(storeRef.current, [notice.id], new Date().toISOString()),
      );
      setAlert(null);
      openRef.current();
    },
    [commit],
  );

  const announce = useCallback(
    (added: CustomerOrderNotice[]) => {
      if (!added.length) return;
      const newest = added[0];
      setAlert((current) => ({
        notice: newest,
        extra: added.length - 1 + (current ? current.extra + 1 : 0),
      }));
      if (soundRef.current) playNoticeChime();
      const { title, body } = describeCustomerOrderNotice(newest);
      void showSystemNotification(title, body, `adhel-customer-order-${newest.id}`, () =>
        openNotice(newest),
      );
    },
    [openNotice],
  );

  /* Realtime: every status event inserted while the site is open, plus a
     sweep on each (re)subscribe for anything that changed while it was
     closed or disconnected. Realtime replays nothing, so the sweep is what
     makes the bell trustworthy after a phone goes to sleep.

     Events are matched to the shopper's own orders as get_my_orders reports
     them; an event for an order not in that list refreshes the list once and
     is otherwise dropped, never shown with a guessed number. */
  useEffect(() => {
    const client = clientOrNull();
    if (!userId || !client) return;
    let cancelled = false;
    const orderNumbers = new Map<string, string>();
    let ordersLoad: Promise<void> | null = null;

    const loadOrders = () => {
      if (!ordersLoad) {
        ordersLoad = (async () => {
          try {
            const { data, error } = await client.rpc("get_my_orders");
            if (error || cancelled) return;
            for (const order of (data ?? []) as CustomerOrder[]) {
              if (order?.id && order.order_number) orderNumbers.set(order.id, order.order_number);
            }
          } catch {
            /* The map keeps whatever it had; unknown events are dropped. */
          } finally {
            ordersLoad = null;
          }
        })();
      }
      return ordersLoad;
    };

    const sweep = async () => {
      await loadOrders();
      if (cancelled) return;
      const current = storeRef.current;
      const now = new Date().toISOString();
      /* A first-ever run only sets the watermark; the history is not news. */
      if (!current.seenUntil || orderNumbers.size === 0) {
        commit(catchUpCustomerOrderNotices(current, [], now).store);
        return;
      }
      const { data, error } = await client
        .from("order_status_events")
        .select("id, order_id, status, note, actor_id, created_at")
        .in("order_id", [...orderNumbers.keys()])
        .gt("created_at", current.seenUntil)
        .order("created_at", { ascending: false })
        .limit(40);
      if (cancelled || error) return;
      const rows = (data ?? [])
        .map((row) => statusEventFromRow(row))
        .filter((row): row is NonNullable<typeof row> => row !== null)
        .filter((row) => isNotifiableStatusEvent(row, userId))
        .map((row) => noticeFromStatusEvent(row, orderNumbers))
        .filter((row): row is CustomerOrderNotice => row !== null);
      const result = catchUpCustomerOrderNotices(storeRef.current, rows, now);
      commit(result.store);
      announce(result.added);
    };

    const handleEvent = async (raw: unknown) => {
      const event = statusEventFromRow(raw);
      if (!event || !isNotifiableStatusEvent(event, userId)) return;
      let notice = noticeFromStatusEvent(event, orderNumbers);
      if (!notice) {
        /* An order placed since the list was read — the first thing staff do
           to it should still ring. */
        await loadOrders();
        if (cancelled) return;
        notice = noticeFromStatusEvent(event, orderNumbers);
        if (!notice) return;
      }
      const result = addCustomerOrderNotice(storeRef.current, notice);
      if (!result.added) return;
      commit(result.store);
      announce([notice]);
    };

    const channel = client
      .channel(`customer-order-notices-${userId}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "order_status_events" },
        (payload) => void handleEvent(payload.new),
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") void sweep();
      });

    return () => {
      cancelled = true;
      void client.removeChannel(channel);
    };
  }, [announce, commit, userId]);

  /* The card leaves on its own; the bell keeps the record. */
  useEffect(() => {
    if (!alert) return;
    const timeout = window.setTimeout(() => setAlert(null), 15_000);
    return () => window.clearTimeout(timeout);
  }, [alert]);

  /* A sample pop-up, so the shopper sees what their device will show — and
     finds out straight away if the system's own settings hide it. */
  const sendTestAlert = useCallback(async () => {
    await showSystemNotification(
      "Order updates are on",
      "This is how we will let you know when your order is confirmed, being prepared, or delivered.",
      "adhel-customer-order-test",
      () => window.focus(),
    );
  }, []);

  const enableDesktopAlerts = useCallback(async () => {
    if (desktopAlertState() === "unsupported") return;
    try {
      await Notification.requestPermission();
    } catch {
      /* Older browsers throw on the promise form; the state read below is
         the truth either way. */
    }
    const next = desktopAlertState();
    setDesktop(next);
    if (next === "on") void sendTestAlert();
  }, [sendTestAlert]);

  const toggleSound = useCallback(() => {
    setSoundOn((current) => {
      const next = !current;
      try {
        window.localStorage.setItem(customerOrderNoticeSoundKey, next ? "on" : "off");
      } catch {
        /* Preference lives for this visit only. */
      }
      if (next) playNoticeChime();
      return next;
    });
  }, []);

  return {
    store,
    unread: unreadCustomerOrderNoticeCount(store),
    alert,
    dismissAlert: () => setAlert(null),
    openNotice,
    markAllRead: () =>
      commit(markCustomerOrderNoticesRead(storeRef.current, "all", new Date().toISOString())),
    clear: () => commit(clearCustomerOrderNotices(storeRef.current)),
    soundOn,
    toggleSound,
    desktop,
    enableDesktopAlerts,
  };
}

const statusIcons: Record<CustomerNoticeStatus, typeof Bell> = {
  pending_payment: Receipt,
  paid: CheckCircle2,
  processing: ChefHat,
  partially_fulfilled: PackageCheck,
  fulfilled: PackageCheck,
  cancelled: XCircle,
  refunded: RotateCcw,
};

function StatusIcon({ status, size }: { status: CustomerNoticeStatus; size: number }) {
  const Icon = statusIcons[status];
  return <Icon size={size} />;
}

function toneClass(status: CustomerNoticeStatus): string {
  if (status === "cancelled" || status === "refunded") return " is-cancelled";
  if (status === "fulfilled" || status === "partially_fulfilled") return " is-done";
  return "";
}

type BellProps = {
  store: CustomerOrderNoticeStore;
  unread: number;
  soundOn: boolean;
  desktop: DesktopAlertState;
  onOpen: (notice: CustomerOrderNotice) => void;
  onMarkAllRead: () => void;
  onClear: () => void;
  onToggleSound: () => void;
  onEnableDesktop: () => void;
};

export function CustomerOrderBell({
  store,
  unread,
  soundOn,
  desktop,
  onOpen,
  onMarkAllRead,
  onClear,
  onToggleSound,
  onEnableDesktop,
}: BellProps) {
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const tick = window.setInterval(() => setNow(Date.now()), 30_000);
    const onPointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.clearInterval(tick);
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const label = unread
    ? `Order updates — ${unread} new ${unread === 1 ? "update" : "updates"}`
    : "Order updates";

  const desktopRow = useMemo(() => {
    if (desktop === "unsupported") return null;
    if (desktop === "on") {
      return (
        <span className="customer-bell-pref is-on">
          <Check size={13} /> Desktop alerts on
        </span>
      );
    }
    if (desktop === "blocked") {
      return (
        <span
          className="customer-bell-pref is-blocked"
          title="Allow notifications for this site in your browser's settings to turn them back on."
        >
          <BellOff size={13} /> Blocked by the browser
        </span>
      );
    }
    return (
      <button
        type="button"
        className="customer-bell-pref customer-bell-enable"
        onClick={onEnableDesktop}
      >
        <BellRing size={13} /> Turn on desktop alerts
      </button>
    );
  }, [desktop, onEnableDesktop]);

  return (
    <div className="customer-bell" ref={rootRef}>
      <button
        type="button"
        className={`customer-bell-trigger${unread ? " has-unread" : ""}`}
        aria-label={label}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => {
          setNow(Date.now());
          setOpen((current) => !current);
        }}
      >
        <Bell size={19} />
        {unread ? (
          <span className="customer-bell-badge" aria-hidden="true">
            {unread > 99 ? "99+" : unread}
          </span>
        ) : null}
      </button>
      {open ? (
        <div className="customer-bell-panel" role="dialog" aria-label="Order updates">
          <div className="customer-bell-head">
            <strong>Order updates</strong>
            <div className="customer-bell-head-actions">
              {unread ? (
                <button type="button" onClick={onMarkAllRead}>
                  Mark all read
                </button>
              ) : null}
              {store.notices.length ? (
                <button type="button" onClick={onClear}>
                  Clear
                </button>
              ) : null}
            </div>
          </div>
          {store.notices.length ? (
            <ul className="customer-bell-list">
              {store.notices.map((notice) => (
                <li key={notice.id}>
                  <button
                    type="button"
                    className={`customer-bell-item${notice.readAt ? "" : " is-unread"}${toneClass(notice.status)}`}
                    onClick={() => {
                      setOpen(false);
                      onOpen(notice);
                    }}
                  >
                    <span className="customer-bell-item-icon" aria-hidden="true">
                      <StatusIcon status={notice.status} size={16} />
                    </span>
                    <span className="customer-bell-item-main">
                      <strong>{customerNoticeHeadline(notice.status)}</strong>
                      <small>
                        {notice.orderNumber} · {customerOrderStatusLabel(notice.status)}
                      </small>
                      {notice.status === "cancelled" && notice.note ? (
                        <em>{notice.note}</em>
                      ) : null}
                    </span>
                    <span className="customer-bell-item-time">
                      {relativeCustomerNoticeTime(notice.at, now)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="customer-bell-empty">
              <Bell size={22} />
              No updates yet. When we confirm, prepare, or deliver an order of yours, it will
              show up here.
            </p>
          )}
          <div className="customer-bell-foot">
            {desktopRow}
            <button
              type="button"
              className={`customer-bell-pref${soundOn ? " is-on" : ""}`}
              onClick={onToggleSound}
              aria-pressed={soundOn}
            >
              {soundOn ? <Volume2 size={13} /> : <VolumeX size={13} />}
              {soundOn ? "Sound on" : "Sound off"}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

type AlertProps = {
  alert: { notice: CustomerOrderNotice; extra: number } | null;
  onView: (notice: CustomerOrderNotice) => void;
  onDismiss: () => void;
};

export function CustomerOrderAlert({ alert, onView, onDismiss }: AlertProps) {
  if (!alert) return null;
  const { notice, extra } = alert;
  const { body } = describeCustomerOrderNotice(notice);
  return (
    <div className={`customer-alert${toneClass(notice.status)}`} role="status" aria-live="polite">
      <span className="customer-alert-icon" aria-hidden="true">
        <StatusIcon status={notice.status} size={19} />
      </span>
      <div className="customer-alert-main">
        <strong>{customerNoticeHeadline(notice.status)}</strong>
        <small>
          {body}
          {extra > 0 ? ` · +${extra} more` : ""}
        </small>
      </div>
      <button type="button" className="customer-alert-view" onClick={() => onView(notice)}>
        View
      </button>
      <button type="button" className="customer-alert-close" onClick={onDismiss} aria-label="Dismiss">
        <X size={15} />
      </button>
    </div>
  );
}

/* The one thing a header mounts: the bell with its list, and the card that
   slides in at the bottom-right when an order moves. Rendered only for a
   signed-in shopper, so nothing here reaches the public HTML. */
export function CustomerOrderNotifications({
  userId,
  onOpenOrders,
}: {
  userId: string | null;
  onOpenOrders: () => void;
}) {
  const notices = useCustomerOrderNotices({ userId, onOpenOrders });
  if (!userId) return null;
  return (
    <>
      <CustomerOrderBell
        store={notices.store}
        unread={notices.unread}
        soundOn={notices.soundOn}
        desktop={notices.desktop}
        onOpen={notices.openNotice}
        onMarkAllRead={notices.markAllRead}
        onClear={notices.clear}
        onToggleSound={notices.toggleSound}
        onEnableDesktop={() => void notices.enableDesktopAlerts()}
      />
      <CustomerOrderAlert
        alert={notices.alert}
        onView={notices.openNotice}
        onDismiss={notices.dismissAlert}
      />
    </>
  );
}
