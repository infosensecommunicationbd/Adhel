import type { Metadata } from "next";
import NotFoundClient from "./not-found-client";

export const metadata: Metadata = {
  title: "Page not found",
  description:
    "This address is not part of Adhel Mart. Browse the shop for groceries and daily essentials delivered across Dhaka.",
};

/* The catalog is deliberately not read here: a 404 is the one response a crawler
   can hit thousands of times, and the provider fetches the live catalog on mount
   anyway, exactly as the sign-in page does. */
export default function NotFound() {
  return <NotFoundClient catalog={[]} />;
}
