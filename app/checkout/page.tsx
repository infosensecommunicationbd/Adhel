import type { Metadata } from "next";
import CheckoutClient from "./checkout-client";

export const metadata: Metadata = {
  /* Nothing here means anything without a session, so it is kept out of
     the index rather than the crawl: the page stays fetchable so this
     directive is actually read. */
  robots: { index: false, follow: true },
  title: "Checkout",
  description: "Secure checkout for your Adhel Mart order.",
};

export default function CheckoutPage() {
  return <CheckoutClient />;
}
