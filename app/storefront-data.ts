/* Server-side storefront reads, shared by every shopper-facing route.

   Keeping them in one place means a new page cannot invent a different failure
   story: server rendering may include live content, but it never substitutes
   demo merchandising when Supabase is unavailable. The client provider owns the
   visible checking/error state and retries the live reads after hydration.

   Every read here goes through the session-free client on purpose. None of
   this data depends on who is looking, and reading the request cookies would
   make each page uncacheable; as it stands the pages revalidate on the timer
   the root layout sets. Do not switch a loader to the cookie-bound client
   without accepting that the whole storefront goes back to rendering on
   every visit. */

import { cache } from "react";
import { isSupabaseConfigured } from "../lib/supabase/env";
import { createPublicClient } from "../lib/supabase/public-server";
import {
  defaultHeroSettings,
  loadHeroBannerConfig,
  type HeroBannerConfig,
} from "../lib/supabase/hero-banner";
import {
  loadHomepageSections,
  type HomepageSection,
} from "../lib/supabase/homepage-sections";
import {
  defaultHomepageContent,
  loadHomepageContent,
  type HomepageContent,
} from "../lib/supabase/homepage-content";
import {
  defaultPromoPopup,
  loadPromoPopup,
  type PromoPopup,
} from "../lib/supabase/promo-popup";
import {
  checkCoupon,
  toPromoCouponOffer,
  type PromoCouponOffer,
} from "../lib/supabase/coupons";

export type { PromoCouponOffer };
import { defaultSiteLinks, loadSiteLinks, type SiteLinks } from "../lib/supabase/site-links";
import {
  loadStorefrontCatalog,
  toStorefrontProducts,
} from "../lib/supabase/catalog";
import { loadDeliverySettings } from "../lib/supabase/delivery-settings";
import {
  defaultDeliverySettings,
  type DeliverySettings,
} from "../lib/commerce-totals";
import type { Product } from "./data";

export const emptyHeroBanner: HeroBannerConfig = {
  settings: defaultHeroSettings,
  slides: [],
};

export async function loadInitialHeroBanner(): Promise<HeroBannerConfig> {
  if (!isSupabaseConfigured()) return emptyHeroBanner;
  try {
    const client = createPublicClient();
    return await loadHeroBannerConfig(client);
  } catch {
    return emptyHeroBanner;
  }
}

/* Read here rather than in the client provider so section titles are in the
   first HTML response, for the same reason the banner is. The floor is an empty
   list, not a built-in section: a homepage with no merchandised rows is simply
   the homepage as it was before they existed, so a failure here costs nothing. */
export async function loadInitialHomepageSections(): Promise<HomepageSection[]> {
  if (!isSupabaseConfigured()) return [];
  try {
    const client = createPublicClient();
    return await loadHomepageSections(client);
  } catch {
    return [];
  }
}

/* The editable blocks below the grid, in the first HTML response for the same
   reason the banner is. The floor is the built-in wording, which is exactly
   what the page showed before the blocks were editable. */
export async function loadInitialHomepageContent(): Promise<HomepageContent> {
  if (!isSupabaseConfigured()) return defaultHomepageContent;
  try {
    const client = createPublicClient();
    return await loadHomepageContent(client);
  } catch {
    return defaultHomepageContent;
  }
}

/* The pop-up offer, read on the server so the decision to show it is made
   against fresh data on every visit. The floor is "off". A coupon code on
   the pop-up is printed only while the coupon itself can be used: expired,
   used up, or switched off, it is dropped here rather than shown. */
/* The footer's social links and accepted payment methods, read once per
   request by the root layout. A shop that never saved any shows the same
   footer it always did. */
export async function loadInitialSiteLinks(): Promise<SiteLinks> {
  if (!isSupabaseConfigured()) return defaultSiteLinks;
  try {
    const client = createPublicClient();
    return await loadSiteLinks(client);
  } catch {
    return defaultSiteLinks;
  }
}

export type InitialPromoPopup = {
  popup: PromoPopup;
  /* Null when the pop-up has no code, or the code is not usable right now. */
  couponOffer: PromoCouponOffer | null;
};

export async function loadInitialPromoPopup(): Promise<InitialPromoPopup> {
  if (!isSupabaseConfigured()) {
    return { popup: defaultPromoPopup, couponOffer: null };
  }
  try {
    const client = createPublicClient();
    const popup = await loadPromoPopup(client);
    if (!popup.couponCode) return { popup, couponOffer: null };
    try {
      const check = await checkCoupon(client, popup.couponCode, null);
      const offer = toPromoCouponOffer(check);
      if (!offer) return { popup: { ...popup, couponCode: "" }, couponOffer: null };
      return { popup, couponOffer: offer };
    } catch {
      return { popup: { ...popup, couponCode: "" }, couponOffer: null };
    }
  } catch {
    return { popup: defaultPromoPopup, couponOffer: null };
  }
}

/* Server-rendered for the same reason the banner is: the delivery charge is
   printed in the announcement bar and all over the delivery page, so reading
   it only after hydration would show the previous price for a beat. */
export async function loadInitialDeliverySettings(): Promise<DeliverySettings> {
  if (!isSupabaseConfigured()) return defaultDeliverySettings;
  try {
    const client = createPublicClient();
    return await loadDeliverySettings(client);
  } catch {
    return defaultDeliverySettings;
  }
}

/* Routes that resolve a product or category read the catalog in both
   generateMetadata and the page body. get_storefront_catalog is an RPC, so it
   is a POST and Next's request memoization does not cover it; cache() makes
   the pair one read per request instead of two. */
export const loadInitialCatalog = cache(
  async function loadInitialCatalog(): Promise<Product[]> {
    if (!isSupabaseConfigured()) return [];
    try {
      const client = createPublicClient();
      return toStorefrontProducts(await loadStorefrontCatalog(client));
    } catch {
      return [];
    }
  },
);
