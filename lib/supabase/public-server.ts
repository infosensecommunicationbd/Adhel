import "server-only";

import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { getPublicSupabaseConfig } from "./env";
import type { Database } from "./database.types";

/* A Supabase client with no session at all, for the storefront's public
   reads. It runs as the anonymous role, which is what every shopper's
   server render ran as anyway.

   What matters is what it does not do: it never reads the request cookies.
   Next treats a page that reads cookies as one that must be rendered for
   every visit, so while the catalog came through the cookie-bound client in
   server.ts nothing on the storefront could be cached. With this client the
   pages are plain functions of the database and can be revalidated on a
   timer (see the root layout). Anything that needs the signed-in shopper
   still goes through server.ts or, as today, through the browser. */
export function createPublicClient() {
  const { url, publishableKey } = getPublicSupabaseConfig();
  return createSupabaseClient<Database>(url, publishableKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}
