"use client";

/* Public brand assets are served directly because the deployed image optimizer is unavailable. */
/* eslint-disable @next/next/no-img-element */

import Link from "next/link";
import { useMemo } from "react";
import { ArrowRight } from "lucide-react";
import { categoryPath, countByCategory, type Product } from "../data";
import type { DeliverySettings } from "../../lib/commerce-totals";
import {
  EmptyCatalog,
  PageHeader,
  StorePage,
  type StoreView,
} from "../store-page";

export default function CategoriesClient({
  catalog,
  deliverySettings,
}: {
  catalog: Product[];
  deliverySettings: DeliverySettings;
}) {
  return (
    <StorePage
      catalog={catalog}
      deliverySettings={deliverySettings}
      ownsSearch={false}
    >
      {(view) => <CategoriesView {...view} />}
    </StorePage>
  );
}

/* Categories are derived from the live catalog, so a card only exists while
   something is stocked behind it. Each one hands its name to the shop page
   rather than owning a second product grid of its own. */
function CategoriesView({ products, categories }: StoreView) {
  const counts = useMemo(() => countByCategory(products), [products]);

  return (
    <main id="main-content" tabIndex={-1}>
      {/* Breadcrumb plus an sr-only h1 — the category grid speaks for itself. */}
      <PageHeader title="Categories" titleHidden />

      <section className="section container">
        <div className="section-heading">
          <div>
            <span className="section-kicker">
              {categories.length} categor{categories.length === 1 ? "y" : "ies"}
            </span>
            <h2>Shop by category</h2>
          </div>
          <Link href="/products">
            All products <ArrowRight size={16} />
          </Link>
        </div>

        {categories.length ? (
          <div className="category-grid">
            {categories.map((item) => {
              const count = counts.get(item.name) ?? 0;
              return (
                <Link
                  className="category-card"
                  key={item.name}
                  href={categoryPath(item.name)}
                  aria-label={`${item.name} — ${count} product${
                    count === 1 ? "" : "s"
                  }`}
                >
                  <span className="category-cover">
                    {item.image ? (
                      <img src={item.image} alt="" loading="lazy" />
                    ) : (
                      <span className="category-cover-fallback">
                        {item.name.slice(0, 1)}
                      </span>
                    )}
                  </span>
                  <span className="category-label">{item.name}</span>
                  <span className="category-count">
                    {count} product{count === 1 ? "" : "s"}
                  </span>
                </Link>
              );
            })}
          </div>
        ) : (
          <EmptyCatalog
            title="No categories yet"
            message="Products in the live catalog are not filed under a category."
            action={<Link href="/products">Browse all products</Link>}
          />
        )}
      </section>
    </main>
  );
}
