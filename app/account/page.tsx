import type { Metadata } from "next";
import AccountClient, { type AccountTab } from "./account-client";

export const metadata: Metadata = {
  /* Nothing here means anything without a session, so it is kept out of
     the index rather than the crawl: the page stays fetchable so this
     directive is actually read. */
  robots: { index: false, follow: true },
  title: "My account",
  description: "Manage your Adhel Mart profile, delivery address, and orders.",
};

/* Plain /account lands on the overview, which answers the three questions a
   shopper arrives with — where is my order, what do I owe, what did I buy.
   Links that promise something narrower (the footer's "Order history", the
   checkout's address link) say so with ?tab=. */
function readTab(value: string | undefined): AccountTab {
  return value === "profile" ||
    value === "address" ||
    value === "orders" ||
    value === "dues"
    ? value
    : "overview";
}

export default async function AccountPage({
  searchParams,
}: {
  searchParams: Promise<{ mode?: string; auth_error?: string; tab?: string }>;
}) {
  const params = await searchParams;
  const initialAuthMode = params.mode === "signup" ? "signup" : "login";
  return (
    <AccountClient
      initialAuthMode={initialAuthMode}
      initialAuthError={params.auth_error ?? null}
      initialTab={readTab(params.tab)}
    />
  );
}
