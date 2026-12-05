"use client";

/* Public brand assets are served directly because the deployed image optimizer is unavailable. */
/* eslint-disable @next/next/no-img-element */

import Link from "next/link";
import { useMemo } from "react";
import { ChevronRight } from "lucide-react";
import { CatalogBrowser } from "../../catalog-browser";
import { findCategoryBySlug, type Product } from "../../data";
import { StorePage, type StoreView } from "../../store-page";
import type { DeliverySettings } from "../../../lib/commerce-totals";

export default function CategoryClient({
  catalog,
  slug,
  deliverySettings,
}: {
  catalog: Product[];
  slug: string;
  deliverySettings: DeliverySettings;
}) {
  return (
    <StorePage catalog={catalog} deliverySettings={deliverySettings}>
      {(view) => <CategoryView {...view} slug={slug} />}
    </StorePage>
  );
}

/* One aisle of the shop. The list is already narrowed to this category, so the
   browser's own category filter stays out of the way and the sidebar offers
   only what still separates these products: brand, price, availability. */
function CategoryView({
  products,
  categories,
  search,
  setSearch,
  slug,
}: StoreView & { slug: string }) {
  const category = findCategoryBySlug(categories, slug);

  const inCategory = useMemo(
    () =>
      category
        ? products.filter((product) => product.category === category.name)
        : [],
    [category, products],
  );

  if (!category) {
    return (
      <main id="main-content" tabIndex={-1} className="storefront-status">
        <h1>That category is not in the shop</h1>
        <p>
          It may have been renamed, or nothing is stocked under it right now.
        </p>
        <Link className="button button-primary" href="/categories">
          See all categories
        </Link>
      </main>
    );
  }

  return (
    <main id="main-content" tabIndex={-1}>
      <section className="category-banner">
        <div className="container">
          <div className="category-banner-inner">
            <div className="category-banner-copy">
              <nav className="page-crumbs" aria-label="Breadcrumb">
                <Link href="/">Home</Link>
                <ChevronRight size={13} aria-hidden="true" />
                <Link href="/categories">Categories</Link>
                <ChevronRight size={13} aria-hidden="true" />
                <span aria-current="page">{category.name}</span>
              </nav>
              <span className="section-kicker">
                {inCategory.length} product{inCategory.length === 1 ? "" : "s"}
              </span>
              <h1>{category.name}</h1>
              <p>
                Everything stocked under {category.name} right now, with live
                prices and cash on delivery or bKash across Dhaka.
              </p>
            </div>
            {category.image ? (
              <span className="category-banner-art">
                <img src={category.image} alt="" loading="lazy" />
              </span>
            ) : null}
          </div>
        </div>
      </section>

      <CatalogBrowser
        products={inCategory}
        categories={[]}
        category="All"
        onCategoryChange={() => {}}
        search={search}
        onSearchChange={setSearch}
        emptyTitle={`Nothing in ${category.name} right now`}
        emptyMessage="This aisle is empty at the moment. The rest of the shop is still stocked."
        emptyAction={
          <span className="empty-state-links">
            <Link href="/categories">All categories</Link>
            <Link href="/products">All products</Link>
          </span>
        }
      />
    </main>
  );
}
