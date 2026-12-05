import type { Metadata } from "next";
import AccountClient from "../account/account-client";

export const metadata: Metadata = {
  /* Nothing here means anything without a session, so it is kept out of
     the index rather than the crawl: the page stays fetchable so this
     directive is actually read. */
  robots: { index: false, follow: true },
  title: "Log in",
  description:
    "Sign in to your Adhel Mart account to track orders, see your dues, and shop faster.",
};

/* Logging in is a place a shopper can be sent, bookmark, and land on with the
   right title, so it gets a route of its own rather than a query on /account.
   ?next= carries whatever asked for the sign-in; AccountClient is what decides
   whether that path is safe to follow.

   A repeated key ("?next=/a&next=/b") arrives as an array, so the types say so
   rather than promising a string the URL never guaranteed — the screen refuses
   anything that is not a single path. */
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{
    next?: string | string[];
    auth_error?: string | string[];
  }>;
}) {
  const params = await searchParams;
  return (
    <AccountClient
      initialAuthMode="login"
      initialAuthError={params.auth_error ?? null}
      initialTab="overview"
      signedInRedirect={params.next ?? "/account"}
    />
  );
}
