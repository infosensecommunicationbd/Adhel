"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { CatalogBrowser } from "../catalog-browser";
import { selectDeals, type Product } from "../data";
import type { DeliverySettings } from "../../lib/commerce-totals";
import {
  PageHeader,
  StorePage,
  resolveCategory,
  useLocationQuery,
  type StoreView,
} from "../store-page";

export default function DealsClient({
  catalog,
  deliverySettings,
}: {
  catalog: Product[];
  deliverySettings: DeliverySettings;
}) {
  return (
    <StorePage catalog={catalog} deliverySettings={deliverySettings}>
      {(view) => <DealsView {...view} />}
    </StorePage>
  );
}

/* The same list the homepage rail shows, without the twelve-card cut. A deal is
   a compare-at price above the live price on something still in stock, so this
   page can never advertise a saving the basket will not honour. */
function DealsView({ products, categories, search, setSearch }: StoreView) {
  const requested = useLocationQuery();
  const [categoryOverride, setCategoryOverride] = useState<string | null>(null);

  const deals = useMemo(() => selectDeals(products), [products]);

  /* Only offer categories that actually have something reduced. */
  const dealCategories = useMemo(
    () =>
      categories.filter((item) =>
        deals.some((deal) => deal.category === item.name),
      ),
    [categories, deals],
  );

  const category = resolveCategory(
    categoryOverride ?? requested.get("category") ?? "All",
    dealCategories,
  );

  return (
    <main id="main-content" tabIndex={-1}>
      {/* Breadcrumb plus an sr-only h1 — the deals grid speaks for itself. */}
      <PageHeader title="Deals" titleHidden />

      <CatalogBrowser
        products={deals}
        categories={dealCategories}
        category={category}
        onCategoryChange={setCategoryOverride}
        search={search}
        onSearchChange={setSearch}
        recommendedLabel="Biggest saving"
        emptyTitle="No deals running right now"
        emptyMessage="Nothing in the catalog is reduced at the moment. The full shop is still stocked and priced live."
        emptyAction={<Link href="/products">Browse all products</Link>}
      />
    </main>
  );
}
