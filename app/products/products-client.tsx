"use client";

import Link from "next/link";
import { useState } from "react";
import { CatalogBrowser } from "../catalog-browser";
import {
  PageHeader,
  StorePage,
  resolveCategory,
  useLocationQuery,
  type StoreView,
} from "../store-page";
import type { Product } from "../data";
import type { DeliverySettings } from "../../lib/commerce-totals";

export default function ProductsClient({
  catalog,
  deliverySettings,
}: {
  catalog: Product[];
  deliverySettings: DeliverySettings;
}) {
  return (
    <StorePage catalog={catalog} deliverySettings={deliverySettings}>
      {(view) => <ProductsView {...view} />}
    </StorePage>
  );
}

function ProductsView({ products, categories, search, setSearch }: StoreView) {
  const requested = useLocationQuery();
  const [categoryOverride, setCategoryOverride] = useState<string | null>(null);

  /* A category arrives from a link as ?category=, and holds until the shopper
     picks a different one in the sidebar. */
  const category = resolveCategory(
    categoryOverride ?? requested.get("category") ?? "All",
    categories,
  );

  return (
    <main id="main-content" tabIndex={-1}>
      <PageHeader title="All products" titleHidden />
      <CatalogBrowser
        products={products}
        categories={categories}
        category={category}
        onCategoryChange={setCategoryOverride}
        search={search}
        onSearchChange={setSearch}
        emptyTitle="No products are listed yet"
        emptyMessage="The live catalog is connected but nothing is published for sale."
        emptyAction={<Link href="/">Back to the shop</Link>}
      />
    </main>
  );
}
