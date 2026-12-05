"use client";

import { createBrowserClient } from "@supabase/ssr";
import { getPublicSupabaseConfig } from "./env";
import type { Database } from "./database.types";

let browserClient:
  | ReturnType<typeof createBrowserClient<Database>>
  | undefined;

export function createClient() {
  if (browserClient) {
    return browserClient;
  }

  const { url, publishableKey } = getPublicSupabaseConfig();
  browserClient = createBrowserClient<Database>(url, publishableKey);

  return browserClient;
}
