"use client";

/* eslint-disable @next/next/no-img-element */

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ArrowRight,
  Check,
  Clock3,
  MapPin,
  PackageCheck,
  ReceiptText,
  UserRoundPlus,
} from "lucide-react";
import { useEffect, useState } from "react";
import { CommerceProvider, useCommerce } from "../commerce-context";
import { createClient } from "../../lib/supabase/client";
import type { CustomerOrder } from "../../lib/supabase/database.types";
import { formatBdt } from "../../lib/commerce-totals";
import {
  customerOrderStatusLabel,
  customerOrderStatusNote,
} from "../../lib/order-status";

/* Wording lives in lib/order-status so this page and the account order list
   cannot drift apart on what pending_payment means for a bKash order. */

function formatDate(value: string): string {
  return new Intl.DateTimeFormat("en-BD", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

export default function OrderConfirmationClient() {
  return (
    <CommerceProvider>
      <OrderConfirmationContent />
    </CommerceProvider>
  );
}

function OrderConfirmationContent() {
  const query = useSearchParams();
  const orderId = query.get("id")?.trim() ?? "";
  const { mode, error: commerceError, getOrders, retryConnection } = useCommerce();
  const [order, setOrder] = useState<CustomerOrder | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  /* A guest order lives on an anonymous session that only this browser
     holds. Creating an account upgrades that session in place, so the order
     follows them; the nudge below says so. Null until the browser answers. */
  const [guestOrder, setGuestOrder] = useState<boolean | null>(null);

  useEffect(() => {
    if (mode !== "live") return;
    let active = true;
    void createClient()
      .auth.getUser()
      .then(({ data }) => {
        if (active) setGuestOrder(!data.user || data.user.is_anonymous === true);
      })
      .catch(() => {
        /* Unknown is shown as a signed-in order: no nudge, nothing wrong. */
      });
    return () => {
      active = false;
    };
  }, [mode]);

  useEffect(() => {
    if (mode !== "live" || !orderId) return;
    let active = true;
    void getOrders()
      .then((orders) => {
        if (!active) return;
        const verified = orders.find((item) => item.id === orderId);
        if (!verified) throw new Error("This order could not be verified for the current account.");
        setOrder(verified);
      })
      .catch((loadFailure) => {
        if (!active) return;
        setLoadError(
          loadFailure instanceof Error
            ? loadFailure.message
            : "This order could not be verified.",
        );
      });
    return () => {
      active = false;
    };
  }, [getOrders, mode, orderId]);

  if (mode === "checking" || (mode === "live" && orderId && !order && !loadError)) {
    return <main id="main-content" tabIndex={-1} className="checkout-loading"><p>Verifying your order…</p></main>;
  }

  if (mode === "unavailable") {
    return (
      <ConfirmationError
        message={commerceError ?? "Live order data is unavailable."}
        onRetry={() => void retryConnection()}
      />
    );
  }

  if (!orderId || loadError || !order) {
    return <ConfirmationError message={loadError ?? "No valid order was supplied."} />;
  }

  const address = order.shipping_address as {
    area?: string;
    city?: string;
  };
  const area = [address.area, address.city].filter(Boolean).join(", ");

  return (
    <main id="main-content" tabIndex={-1} className="confirmation-shell">
      <Link href="/" className="confirmation-brand">
        <img src="/adhel-logo.png" width={190} height={35} alt="Adhel Mart" />
      </Link>
      <section className="confirmation-card">
        <span className="confirmation-check"><Check size={29} /></span>
        <small>{customerOrderStatusLabel(order.status, order.payment_method, order.payment_status)}</small>
        <h1>Thank you. We have your order.</h1>
        <p>This confirmation was loaded from your live Adhel Mart order history.</p>

        <div className="confirmation-number">
          <span><ReceiptText size={18} /> Order number</span>
          <strong>{order.order_number}</strong>
        </div>

        <div className="confirmation-facts">
          <article><Clock3 size={19} /><span><small>Placed</small><strong>{formatDate(order.created_at)}</strong></span></article>
          {area ? <article><MapPin size={19} /><span><small>Delivery area</small><strong>{area}</strong></span></article> : null}
          <article><PackageCheck size={19} /><span><small>Order total</small><strong>{formatBdt(Number(order.total))}</strong></span></article>
        </div>

        <div className="confirmation-payment">
          <span>Current status</span>
          <strong>{customerOrderStatusLabel(order.status, order.payment_method, order.payment_status)}</strong>
          {/* A bKash shopper has already parted with the money, so this is
              where they are told what happens to it next. Nothing is shown for
              cash, where the label already says all there is to say. */}
          {customerOrderStatusNote(order.status, order.payment_method, order.payment_status) ? (
            <small>{customerOrderStatusNote(order.status, order.payment_method, order.payment_status)}</small>
          ) : null}
          {order.payment_reference ? (
            <small>
              Transaction ID: <b>{order.payment_reference}</b>
            </small>
          ) : null}
        </div>

        {guestOrder ? (
          <div className="confirmation-account-nudge">
            <UserRoundPlus size={18} />
            <span>
              <strong>Keep track of this order</strong>
              Create an account with your email and this order, along with your
              delivery details, is saved to it.
            </span>
            <Link className="button button-secondary" href="/signup?next=%2Faccount%3Ftab%3Dorders">
              Create account
            </Link>
          </div>
        ) : null}

        <div className="confirmation-actions">
          {guestOrder ? null : (
            <Link className="button button-primary" href="/account?tab=orders">Track order <ArrowRight size={16} /></Link>
          )}
          <Link className={guestOrder ? "button button-primary" : "button button-secondary"} href="/">Continue shopping</Link>
        </div>
      </section>
    </main>
  );
}

function ConfirmationError({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <main id="main-content" tabIndex={-1} className="confirmation-shell">
      <Link href="/" className="confirmation-brand">
        <img src="/adhel-logo.png" width={190} height={35} alt="Adhel Mart" />
      </Link>
      <section className="confirmation-card" role="alert">
        <span className="confirmation-check"><ReceiptText size={26} /></span>
        <small>Order not verified</small>
        <h1>We could not confirm this order</h1>
        <p>{message}</p>
        <div className="confirmation-actions">
          {onRetry ? <button className="button button-primary" type="button" onClick={onRetry}>Try again</button> : null}
          <Link className="button button-secondary" href="/account?tab=orders">View order history</Link>
        </div>
      </section>
    </main>
  );
}
