"use client";

/* Hands the server-loaded site links (social addresses, payment methods) to
   the footer, which is a client component mounted by every storefront page.
   The root layout provides it once, so no page has to thread it through. */

import { createContext, useContext, type ReactNode } from "react";
import { defaultSiteLinks, type SiteLinks } from "../lib/supabase/site-links";

const SiteLinksContext = createContext<SiteLinks>(defaultSiteLinks);

export function SiteLinksProvider({ value, children }: { value: SiteLinks; children: ReactNode }) {
  return <SiteLinksContext.Provider value={value}>{children}</SiteLinksContext.Provider>;
}

export function useSiteLinks(): SiteLinks {
  return useContext(SiteLinksContext);
}
