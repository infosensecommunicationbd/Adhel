import "server-only";

import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { getPublicSupabaseConfig } from "./env";
import type { Database } from "./database.types";

export async function createClient() {
  const cookieStore = await cookies();
  const { url, publishableKey } = getPublicSupabaseConfig();

  return createServerClient<Database>(url, publishableKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => {
            cookieStore.set(name, value, options);
          });
        } catch {
          // Server Components cannot always write cookies. There is no
          // session-refresh middleware to pick them up either — middleware.ts
          // matches "/" only, to route MCP handshakes — so a refreshed token
          // is simply not persisted from here. Nothing depends on it today:
          // every authenticated read is client-side and /auth/callback is a
          // Route Handler, which can write. The first server component that
          // needs a session will need that boundary adding.
        }
      },
    },
  });
}
