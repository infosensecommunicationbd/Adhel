import type { Metadata } from "next";
import AccountClient from "../account/account-client";

export const metadata: Metadata = {
  /* Nothing here means anything without a session, so it is kept out of
     the index rather than the crawl: the page stays fetchable so this
     directive is actually read. */
  robots: { index: false, follow: true },
  title: "Sign up",
  description:
    "Create an Adhel Mart account to track orders, settle dues, and check out faster.",
};

/* The twin of /login, opening on the Sign up tab. Both hand the same screen the
   same ?next=, so a shopper who starts on one and switches tabs still lands
   back where they were sent from. */
export default async function SignupPage({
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
      initialAuthMode="signup"
      initialAuthError={params.auth_error ?? null}
      initialTab="overview"
      signedInRedirect={params.next ?? "/account"}
    />
  );
}
