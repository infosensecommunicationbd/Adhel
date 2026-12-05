"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { CatalogBrowser } from "../catalog-browser";
import { selectHotProducts, type Product } from "../data";
import type { DeliverySettings } from "../../lib/commerce-totals";
import {
  PageHeader,
  StorePage,
  resolveCategory,
  useLocationQuery,
  type StoreView,
} from "../store-page";

export default function HotProductsClient({
  catalog,
  deliverySettings,
}: {
  catalog: Product[];
  deliverySettings: DeliverySettings;
}) {
  return (
    <StorePage catalog={catalog} deliverySettings={deliverySettings}>
      {(view) => <HotProductsView {...view} />}
    </StorePage>
  );
}

/* Hot means featured by the store team, which is the only popularity signal the
   storefront actually has: units sold lives in the reporting RPCs and is not
   part of the public catalog. The copy says so rather than implying a ranking
   nobody computed. */
function HotProductsView({
  products,
  categories,
  search,
  setSearch,
}: StoreView) {
  const requested = useLocationQuery();
  const [categoryOverride, setCategoryOverride] = useState<string | null>(null);

  const hot = useMemo(() => selectHotProducts(products), [products]);

  const hotCategories = useMemo(
    () =>
      categories.filter((item) =>
        hot.some((product) => product.category === item.name),
      ),
    [categories, hot],
  );

  const category = resolveCategory(
    categoryOverride ?? requested.get("category") ?? "All",
    hotCategories,
  );

  return (
    <main id="main-content" tabIndex={-1}>
      {/* Breadcrumb plus an sr-only h1 — the featured grid speaks for itself. */}
      <PageHeader title="Hot products" titleHidden />

      <CatalogBrowser
        products={hot}
        categories={hotCategories}
        category={category}
        onCategoryChange={setCategoryOverride}
        search={search}
        onSearchChange={setSearch}
        recommendedLabel="Team picks"
        emptyTitle="Nothing is featured right now"
        emptyMessage="The team has not marked any product as featured. The full shop and the current deals are both still open."
        emptyAction={
          <span className="empty-state-links">
            <Link href="/products">Browse all products</Link>
            <Link href="/deals">See deals</Link>
          </span>
        }
      />
    </main>
  );
}
