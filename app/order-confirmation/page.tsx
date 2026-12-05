import type { Metadata } from "next";
import { Suspense } from "react";
import OrderConfirmationClient from "./order-confirmation-client";

export const metadata: Metadata = {
  /* Nothing here means anything without a session, so it is kept out of
     the index rather than the crawl: the page stays fetchable so this
     directive is actually read. */
  robots: { index: false, follow: true },
  title: "Order status",
  description: "Verify and review your Adhel Mart order.",
};

export default function OrderConfirmationPage() {
  return (
    <Suspense fallback={<main id="main-content" tabIndex={-1} className="checkout-loading"><p>Loading order confirmation…</p></main>}>
      <OrderConfirmationClient />
    </Suspense>
  );
}
