"use client";

/* New-order notifications for the staff portal: the bell in the top bar, the
   card that slides in when an order lands, and the desktop notification the
   browser shows on the owner's behalf.

   Everything here is per-browser. The bell's list and the sound preference
   live in localStorage; desktop alerts are whatever the browser's own
   permission says. Nothing is written to the database. */

import {
  Bell,
  BellOff,
  BellRing,
  Check,
  ShoppingCart,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../../lib/supabase/database.types";
import {
  addOrderNotice,
  catchUpOrderNotices,
  clearOrderNotices,
  describeOrderNotice,
  emptyOrderNoticeStore,
  markOrderNoticesRead,
  noticeFromOrderRow,
  orderNoticeSoundKey,
  orderNoticeStorageKey,
  parseOrderNoticeStore,
  relativeOrderTime,
  unreadOrderNoticeCount,
  type OrderNotice,
  type OrderNoticeStore,
} from "../../lib/order-notices";

type Client = SupabaseClient<Database>;

export type DesktopAlertState = "unsupported" | "off" | "on" | "blocked";

const formatAmount = (value: number) => `BDT ${Math.round(value).toLocaleString("en-US")}`;

function readStore(): OrderNoticeStore {
  try {
    return parseOrderNoticeStore(window.localStorage.getItem(orderNoticeStorageKey));
  } catch {
    return emptyOrderNoticeStore;
  }
}

function writeStore(store: OrderNoticeStore) {
  try {
    window.localStorage.setItem(orderNoticeStorageKey, JSON.stringify(store));
  } catch {
    /* Private mode or a full quota: the bell still works for this visit. */
  }
}

/* The one-line offer under the top bar, closed once per browser. */
const desktopNudgeKey = "adhel-staff-desktop-nudge";

function readNudgeDismissed(): boolean {
  try {
    return window.localStorage.getItem(desktopNudgeKey) === "dismissed";
  } catch {
    return false;
  }
}

function readSoundPreference(): boolean {
  try {
    return window.localStorage.getItem(orderNoticeSoundKey) !== "off";
  } catch {
    return true;
  }
}

export function desktopAlertState(): DesktopAlertState {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  if (Notification.permission === "granted") return "on";
  if (Notification.permission === "denied") return "blocked";
  return "off";
}

/* A soft three-note chime, generated on the spot so there is no audio file
   to cache. Each note is a sine with a quieter octave partial on top, which
   reads as a small bell rather than a beep; the notes climb a major chord
   (C5, E5, G5) and each fades over most of a second, so a new order sounds
   like a pleasant "ding" rather than an alarm. Browsers only let a page make
   sound after the user has interacted with it, which a signed-in portal
   always has. */
function playOrderChime() {
  try {
    const AudioCtx =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const context = new AudioCtx();
    const start = context.currentTime + 0.02;
    const master = context.createGain();
    master.gain.value = 0.5;
    /* A gentle low-pass takes the edge off the upper partials so the chime
       stays soft even through small laptop speakers. */
    const warmth = context.createBiquadFilter();
    warmth.type = "lowpass";
    warmth.frequency.value = 2600;
    master.connect(warmth).connect(context.destination);
    const notes: Array<[number, number]> = [
      [523.25, 0],
      [659.25, 0.14],
      [783.99, 0.28],
    ];
    /* Fundamental, then the octave above at a third of the level and half
       the length: the partial gives the attack its bell-like shimmer and is
       gone before the note is. */
    const partials: Array<[number, number, number]> = [
      [1, 0.16, 0.9],
      [2, 0.05, 0.45],
    ];
    for (const [frequency, at] of notes) {
      for (const [ratio, level, hold] of partials) {
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        const noteStart = start + at;
        oscillator.type = "sine";
        oscillator.frequency.value = frequency * ratio;
        gain.gain.setValueAtTime(0.0001, noteStart);
        gain.gain.exponentialRampToValueAtTime(level, noteStart + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.0001, noteStart + hold);
        oscillator.connect(gain).connect(master);
        oscillator.start(noteStart);
        oscillator.stop(noteStart + hold + 0.05);
      }
    }
    window.setTimeout(() => void context.close().catch(() => undefined), 1800);
  } catch {
    /* No audio is never worth an error. */
  }
}

/* Shows the browser's own notification. A plain Notification is preferred
   because its click lands straight back in this tab; Android Chrome refuses
   that constructor and wants the service worker's copy instead, whose click
   the worker routes back through postMessage (see public/sw.js). */
async function showDesktopAlert(
  notice: OrderNotice,
  customerName: string | null | undefined,
  onOpen: () => void,
) {
  const { title, body } = describeOrderNotice(notice, formatAmount, customerName);
  await showSystemNotification(
    title,
    body,
    `adhel-order-${notice.id}`,
    { orderId: notice.id, orderNumber: notice.orderNumber },
    onOpen,
  );
}

async function showSystemNotification(
  title: string,
  body: string,
  tag: string,
  data: Record<string, string>,
  onOpen: () => void,
) {
  if (desktopAlertState() !== "on") return;
  const options: NotificationOptions = {
    body,
    tag,
    icon: "/icon-192.png",
    badge: "/icon-192.png",
    data,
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
    const registration = await navigator.serviceWorker?.getRegistration("/staff-portal");
    await registration?.showNotification(title, options);
  } catch {
    /* Neither route available: the in-portal card still showed. */
  }
}

export type UseOrderNoticesOptions = {
  /* Read when the listener starts, so the portal's client ref need not be
     read during render. Must be a stable function. */
  getClient: () => Client | null;
  /* Only a live, signed-in portal listens. */
  live: boolean;
  /* Customer names by order id, for the wording; the list works without them. */
  customerNames: ReadonlyMap<string, string>;
  /* Takes the user to the order in the Orders list. */
  onOpenOrder: (notice: OrderNotice) => void;
};

export function useOrderNotices({ getClient, live, customerNames, onOpenOrder }: UseOrderNoticesOptions) {
  /* Read once, the way the sidebar preference is: the server has no storage
     and renders the empty bell; the browser's first render has the list. */
  const [store, setStore] = useState<OrderNoticeStore>(() =>
    typeof window === "undefined" ? emptyOrderNoticeStore : readStore(),
  );
  const [alert, setAlert] = useState<{ notice: OrderNotice; extra: number } | null>(null);
  const [soundOn, setSoundOn] = useState(() =>
    typeof window === "undefined" ? true : readSoundPreference(),
  );
  const [desktop, setDesktop] = useState<DesktopAlertState>(() => desktopAlertState());
  const [nudgeDismissed, setNudgeDismissed] = useState(() =>
    typeof window === "undefined" ? true : readNudgeDismissed(),
  );
  const storeRef = useRef(store);
  const namesRef = useRef(customerNames);
  const openRef = useRef(onOpenOrder);
  const soundRef = useRef(soundOn);
  /* The listener below outlives any one render; these refs hand it the
     latest names, navigation, and sound preference without resubscribing. */
  useEffect(() => {
    namesRef.current = customerNames;
    openRef.current = onOpenOrder;
    soundRef.current = soundOn;
  }, [customerNames, onOpenOrder, soundOn]);

  const commit = useCallback((next: OrderNoticeStore) => {
    if (next === storeRef.current) return;
    storeRef.current = next;
    setStore(next);
    writeStore(next);
  }, []);

  const openNotice = useCallback(
    (notice: OrderNotice) => {
      commit(markOrderNoticesRead(storeRef.current, [notice.id], new Date().toISOString()));
      setAlert(null);
      openRef.current(notice);
    },
    [commit],
  );

  const announce = useCallback(
    (added: OrderNotice[]) => {
      if (!added.length) return;
      const newest = added[0];
      setAlert((current) => ({
        notice: newest,
        extra: added.length - 1 + (current ? current.extra + 1 : 0),
      }));
      if (soundRef.current) playOrderChime();
      void showDesktopAlert(newest, namesRef.current.get(newest.id), () => openNotice(newest));
    },
    [openNotice],
  );

  /* Realtime: every order inserted while the portal is open, plus a sweep
     on each (re)subscribe for anything placed while it was closed or
     disconnected. Realtime replays nothing, so the sweep is what makes the
     bell trustworthy after a laptop lid closes. */
  useEffect(() => {
    const client = getClient();
    if (!live || !client) return;
    let cancelled = false;

    const sweep = async () => {
      const current = storeRef.current;
      let query = client
        .from("orders")
        .select("id, order_number, total, created_at, order_source")
        .eq("order_source", "storefront")
        .order("created_at", { ascending: false })
        .limit(40);
      if (current.seenUntil) query = query.gt("created_at", current.seenUntil);
      const { data, error } = await query;
      if (cancelled || error) return;
      const rows = (data ?? [])
        .map((row) => noticeFromOrderRow(row))
        .filter((row): row is OrderNotice => row !== null);
      const result = catchUpOrderNotices(storeRef.current, rows, new Date().toISOString());
      commit(result.store);
      announce(result.added);
    };

    const channel = client
      .channel("order-notices")
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "orders" },
        (payload) => {
          const notice = noticeFromOrderRow(payload.new);
          if (!notice) return;
          const result = addOrderNotice(storeRef.current, notice);
          if (!result.added) return;
          commit(result.store);
          announce([notice]);
        },
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") void sweep();
      });

    return () => {
      cancelled = true;
      void client.removeChannel(channel);
    };
  }, [announce, commit, getClient, live]);

  /* A click on the service worker's notification comes back as a message. */
  useEffect(() => {
    if (typeof navigator === "undefined" || !navigator.serviceWorker) return;
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; orderId?: string } | null;
      if (data?.type !== "adhel:open-order" || !data.orderId) return;
      const notice = storeRef.current.notices.find((entry) => entry.id === data.orderId);
      if (notice) openNotice(notice);
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    return () => navigator.serviceWorker.removeEventListener("message", onMessage);
  }, [openNotice]);

  /* The card leaves on its own; the bell keeps the record. */
  useEffect(() => {
    if (!alert) return;
    const timeout = window.setTimeout(() => setAlert(null), 15_000);
    return () => window.clearTimeout(timeout);
  }, [alert]);

  /* A sample pop-up, so the owner can see what Windows will show — and find
     out straight away if the system's own notification settings hide it. */
  const sendTestAlert = useCallback(async () => {
    await showSystemNotification(
      "Desktop alerts are on",
      `${formatAmount(1250)} · this is how a new website order will pop up, even while you are in another app.`,
      "adhel-order-test",
      {},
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

  const dismissNudge = useCallback(() => {
    setNudgeDismissed(true);
    try {
      window.localStorage.setItem(desktopNudgeKey, "dismissed");
    } catch {
      /* Shown again next visit; harmless. */
    }
  }, []);

  const toggleSound = useCallback(() => {
    setSoundOn((current) => {
      const next = !current;
      try {
        window.localStorage.setItem(orderNoticeSoundKey, next ? "on" : "off");
      } catch {
        /* Preference lives for this visit only. */
      }
      if (next) playOrderChime();
      return next;
    });
  }, []);

  return {
    store,
    unread: unreadOrderNoticeCount(store),
    alert,
    dismissAlert: () => setAlert(null),
    openNotice,
    markAllRead: () => commit(markOrderNoticesRead(storeRef.current, "all", new Date().toISOString())),
    clear: () => commit(clearOrderNotices(storeRef.current)),
    soundOn,
    toggleSound,
    desktop,
    enableDesktopAlerts,
    /* Offer the desktop pop-up until it is on, or the owner says not now. */
    showNudge: live && !nudgeDismissed && (desktop === "off" || desktop === "blocked"),
    dismissNudge,
  };
}

type NudgeProps = {
  show: boolean;
  desktop: DesktopAlertState;
  onEnable: () => void;
  onDismiss: () => void;
};

/* One line under the top bar: the same offer the bell makes, but visible
   without opening anything, because a pop-up nobody turned on is the same
   as no pop-up. */
export function DesktopAlertNudge({ show, desktop, onEnable, onDismiss }: NudgeProps) {
  if (!show) return null;
  const blocked = desktop === "blocked";
  return (
    <div className={`desktop-nudge${blocked ? " is-blocked" : ""}`} role="region" aria-label="Desktop alerts">
      <span className="desktop-nudge-icon" aria-hidden="true">
        {blocked ? <BellOff size={16} /> : <BellRing size={16} />}
      </span>
      <p>
        {blocked ? (
          <>
            <strong>Desktop pop-ups are blocked for this site.</strong> Click the lock icon in the
            address bar, set Notifications to Allow, then reload this page.
          </>
        ) : (
          <>
            <strong>Get a pop-up on your desktop for new orders.</strong> Like Gmail, it shows even
            while you are in another app or tab.
          </>
        )}
      </p>
      {blocked ? null : (
        <button type="button" className="desktop-nudge-on" onClick={onEnable}>
          Turn on
        </button>
      )}
      <button type="button" className="desktop-nudge-later" onClick={onDismiss}>
        {blocked ? "Got it" : "Not now"}
      </button>
    </div>
  );
}

type BellProps = {
  store: OrderNoticeStore;
  unread: number;
  customerNames: ReadonlyMap<string, string>;
  soundOn: boolean;
  desktop: DesktopAlertState;
  onOpen: (notice: OrderNotice) => void;
  onMarkAllRead: () => void;
  onClear: () => void;
  onToggleSound: () => void;
  onEnableDesktop: () => void;
};

export function OrderNoticeBell({
  store,
  unread,
  customerNames,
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
    ? `Notifications — ${unread} new ${unread === 1 ? "order" : "orders"}`
    : "Notifications";

  const desktopRow = useMemo(() => {
    if (desktop === "unsupported") return null;
    if (desktop === "on") {
      return (
        <span className="order-bell-pref is-on">
          <Check size={13} /> Desktop alerts on
        </span>
      );
    }
    if (desktop === "blocked") {
      return (
        <span
          className="order-bell-pref is-blocked"
          title="Allow notifications for this site in the browser's settings to turn them back on."
        >
          <BellOff size={13} /> Blocked by the browser
        </span>
      );
    }
    return (
      <button type="button" className="order-bell-pref order-bell-enable" onClick={onEnableDesktop}>
        <BellRing size={13} /> Turn on desktop alerts
      </button>
    );
  }, [desktop, onEnableDesktop]);

  return (
    <div className="order-bell" ref={rootRef}>
      <button
        type="button"
        className={`order-bell-trigger${unread ? " has-unread" : ""}`}
        aria-label={label}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => {
          setNow(Date.now());
          setOpen((current) => !current);
        }}
      >
        <Bell size={18} />
        {unread ? (
          <span className="order-bell-badge" aria-hidden="true">
            {unread > 99 ? "99+" : unread}
          </span>
        ) : null}
      </button>
      {open ? (
        <div className="order-bell-panel" role="dialog" aria-label="New order notifications">
          <div className="order-bell-head">
            <strong>Notifications</strong>
            <div className="order-bell-head-actions">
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
            <ul className="order-bell-list">
              {store.notices.map((notice) => {
                const who = customerNames.get(notice.id);
                return (
                  <li key={notice.id}>
                    <button
                      type="button"
                      className={`order-bell-item${notice.readAt ? "" : " is-unread"}`}
                      onClick={() => {
                        setOpen(false);
                        onOpen(notice);
                      }}
                    >
                      <span className="order-bell-item-icon" aria-hidden="true">
                        <ShoppingCart size={15} />
                      </span>
                      <span className="order-bell-item-main">
                        <strong>New order {notice.orderNumber}</strong>
                        <small>
                          {formatAmount(notice.total)}
                          {who ? ` · ${who}` : ""}
                        </small>
                      </span>
                      <span className="order-bell-item-time">
                        {relativeOrderTime(notice.placedAt, now)}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="order-bell-empty">
              <Bell size={20} />
              No new orders yet. Website orders will show up here the moment they are placed.
            </p>
          )}
          <div className="order-bell-foot">
            {desktopRow}
            <button
              type="button"
              className={`order-bell-pref${soundOn ? " is-on" : ""}`}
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
  alert: { notice: OrderNotice; extra: number } | null;
  customerNames: ReadonlyMap<string, string>;
  onView: (notice: OrderNotice) => void;
  onDismiss: () => void;
};

export function NewOrderAlert({ alert, customerNames, onView, onDismiss }: AlertProps) {
  if (!alert) return null;
  const { notice, extra } = alert;
  const who = customerNames.get(notice.id);
  return (
    <div className="order-alert" role="status" aria-live="polite">
      <span className="order-alert-icon" aria-hidden="true">
        <ShoppingCart size={18} />
      </span>
      <div className="order-alert-main">
        <strong>New order {notice.orderNumber}</strong>
        <small>
          {formatAmount(notice.total)}
          {who ? ` · ${who}` : ""}
          {extra > 0 ? ` · +${extra} more` : ""}
        </small>
      </div>
      <button type="button" className="order-alert-view" onClick={() => onView(notice)}>
        View
      </button>
      <button type="button" className="order-alert-close" onClick={onDismiss} aria-label="Dismiss">
        <X size={15} />
      </button>
    </div>
  );
}
