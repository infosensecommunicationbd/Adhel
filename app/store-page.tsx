"use client";

/* Public brand assets are served directly because the deployed image optimizer is unavailable. */
/* eslint-disable @next/next/no-img-element */

import Link from "next/link";
import { ChevronRight, Search } from "lucide-react";
import {
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { CommerceProvider, useCommerce } from "./commerce-context";
import { StoreShell } from "./site-chrome";
import type { DeliverySettings } from "../lib/commerce-totals";
import type { Category, Product } from "./data";

/* A search from another page arrives as ?q= and a category as ?category=. The
   query string is read as an external store rather than through useSearchParams
   so the page still server-renders in full, and rather than in an effect so the
   first client render already has it. */
/* popstate covers the back gesture, but the router navigates with
   history.pushState, which fires nothing — so a same-route link carrying ?q=
   or ?category= (the header's "See all results" while already on /products)
   left this snapshot stale. Patch the two methods once and announce them. */
const LOCATION_CHANGED = "adhel:locationchange";
let historyAnnounced = false;

function announceHistoryChanges() {
  if (historyAnnounced || typeof window === "undefined") return;
  historyAnnounced = true;
  for (const method of ["pushState", "replaceState"] as const) {
    const original = window.history[method];
    window.history[method] = function patched(
      this: History,
      ...args: Parameters<History["pushState"]>
    ) {
      const result = original.apply(this, args);
      window.dispatchEvent(new Event(LOCATION_CHANGED));
      return result;
    };
  }
}

function subscribeToLocation(onChange: () => void) {
  announceHistoryChanges();
  window.addEventListener("popstate", onChange);
  window.addEventListener(LOCATION_CHANGED, onChange);
  return () => {
    window.removeEventListener("popstate", onChange);
    window.removeEventListener(LOCATION_CHANGED, onChange);
  };
}

export function useLocationQuery(): URLSearchParams {
  const search = useSyncExternalStore(
    subscribeToLocation,
    () => window.location.search,
    () => "",
  );
  return useMemo(() => new URLSearchParams(search), [search]);
}

export type StoreView = {
  products: Product[];
  categories: Category[];
  search: string;
  setSearch: (value: string) => void;
  /* Handed down rather than read with a hook, because the render prop runs
     inside StorePageContent — a hook called in there would belong to that
     component, not to the page writing the JSX. */
  deliverySettings: DeliverySettings;
};

/* Every catalog page below the homepage needs the same three things: the live
   catalog, the shared chrome, and one honest answer when the catalog cannot be
   read. Holding them here keeps a new page down to its own content, and keeps
   the outage screen identical wherever a shopper meets it. */
export function StorePage({
  catalog,
  deliverySettings,
  requiresCatalog = true,
  ownsSearch = true,
  children,
}: {
  catalog: Product[];
  /* Only pages that print the charge in their first paint need to pass this;
     everywhere else the provider's live read fills it in on mount. */
  deliverySettings?: DeliverySettings;
  /* An information page still shows its content when the catalog is down. */
  requiresCatalog?: boolean;
  /* A page that filters its own list controls the header search box; one that
     does not leaves it uncontrolled, so submitting lands on /products. */
  ownsSearch?: boolean;
  children: (view: StoreView) => ReactNode;
}) {
  return (
    <CommerceProvider
      initialCatalog={catalog}
      initialDeliverySettings={deliverySettings}
    >
      <StorePageContent requiresCatalog={requiresCatalog} ownsSearch={ownsSearch}>
        {children}
      </StorePageContent>
    </CommerceProvider>
  );
}

function StorePageContent({
  requiresCatalog,
  ownsSearch,
  children,
}: {
  requiresCatalog: boolean;
  ownsSearch: boolean;
  children: (view: StoreView) => ReactNode;
}) {
  const {
    catalog: products,
    catalogCategories: categories,
    deliverySettings,
    mode,
    error,
    retryConnection,
  } = useCommerce();
  const [searchOverride, setSearchOverride] = useState<string | null>(null);
  const requested = useLocationQuery();

  /* The shopper's own typing wins once they touch the box. */
  const search = searchOverride ?? requested.get("q") ?? "";
  const shellSearch = ownsSearch ? search : undefined;
  const shellOnSearchChange = ownsSearch ? setSearchOverride : undefined;

  if (requiresCatalog && mode === "checking" && !products.length) {
    return (
      <StoreShell search={shellSearch} onSearchChange={shellOnSearchChange}>
        <main id="main-content" tabIndex={-1} className="storefront-status" aria-live="polite">
          <img src="/adhel-mark.png" width={64} height={64} alt="" />
          <h1>Loading the live store</h1>
          <p>Checking current products, prices, and availability…</p>
        </main>
      </StoreShell>
    );
  }

  if (requiresCatalog && mode === "unavailable") {
    return (
      <StoreShell search={shellSearch} onSearchChange={shellOnSearchChange}>
        <main id="main-content" tabIndex={-1} className="storefront-status" role="alert">
          <h1>The store is temporarily unavailable</h1>
          <p>{error ?? "Live products could not be loaded."}</p>
          <button
            className="button button-primary"
            type="button"
            onClick={() => void retryConnection()}
          >
            Try again
          </button>
        </main>
      </StoreShell>
    );
  }

  if (requiresCatalog && !products.length) {
    return (
      <StoreShell search={shellSearch} onSearchChange={shellOnSearchChange}>
        <main id="main-content" tabIndex={-1}>
          <section className="storefront-status">
            <h1>No products are available right now</h1>
            <p>
              The live catalog is connected, but it does not contain any active
              products.
            </p>
          </section>
        </main>
      </StoreShell>
    );
  }

  return (
    <StoreShell search={shellSearch} onSearchChange={shellOnSearchChange}>
      {children({
        products,
        categories,
        search,
        setSearch: setSearchOverride,
        deliverySettings,
      })}
    </StoreShell>
  );
}

/* The banner every page below the homepage opens with, so a shopper always
   knows where they are and how to get back. */
export function PageHeader({
  kicker,
  title,
  description,
  titleHidden,
  children,
}: {
  kicker?: string;
  title: string;
  description?: string;
  /* The breadcrumb already names the page, so a header can drop the visible
     heading without costing the page its one h1. */
  titleHidden?: boolean;
  children?: ReactNode;
}) {
  return (
    <section className="page-head">
      <div className="container">
        <nav className="page-crumbs" aria-label="Breadcrumb">
          <Link href="/">Home</Link>
          <ChevronRight size={13} aria-hidden="true" />
          <span aria-current="page">{title}</span>
        </nav>
        {kicker ? <span className="section-kicker">{kicker}</span> : null}
        <h1 className={titleHidden ? "sr-only" : undefined}>{title}</h1>
        {description ? <p>{description}</p> : null}
        {children ? <div className="page-head-extra">{children}</div> : null}
      </div>
    </section>
  );
}

export function filterCatalog(
  products: readonly Product[],
  { query, category }: { query: string; category: string },
): Product[] {
  const wanted = query.trim().toLowerCase();
  return products.filter((product) => {
    const matchesCategory = category === "All" || product.category === category;
    const matchesSearch =
      !wanted ||
      product.name.toLowerCase().includes(wanted) ||
      product.sku.toLowerCase().includes(wanted) ||
      product.brand.toLowerCase().includes(wanted) ||
      product.category.toLowerCase().includes(wanted);
    return matchesCategory && matchesSearch;
  });
}

/* A live catalog can drop a category while it is selected. Falling back to
   "All" during render keeps the shopper off an empty grid without an extra
   state round-trip. */
export function resolveCategory(
  category: string,
  categories: readonly { name: string }[],
): string {
  return category === "All" || categories.some((item) => item.name === category)
    ? category
    : "All";
}

export function EmptyCatalog({
  title,
  message,
  action,
}: {
  title: string;
  message: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <Search size={28} />
      <h3>{title}</h3>
      <p>{message}</p>
      {action}
    </div>
  );
}
