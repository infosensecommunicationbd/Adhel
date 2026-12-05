"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Search, SlidersHorizontal, X } from "lucide-react";
import { ProductCard } from "./product-card";
import { StarRating } from "./star-rating";
import {
  meetsRating,
  savingOf,
  savingPercentOf,
  type Category,
  type Product,
} from "./data";
import { formatBdt } from "../lib/commerce-totals";

export type CatalogSort =
  | "recommended"
  | "price-low"
  | "price-high"
  | "discount"
  | "name";

type Facet = { value: string; count: number };

/* "Recommended" keeps the order the page handed in — catalog order in the shop,
   biggest saving on the deals page — so every list stays in its own best order
   until the shopper asks for something else. */
function sortProducts(products: Product[], sort: CatalogSort): Product[] {
  const sorted = [...products];
  switch (sort) {
    case "price-low":
      return sorted.sort((a, b) => a.price - b.price);
    case "price-high":
      return sorted.sort((a, b) => b.price - a.price);
    case "discount":
      return sorted.sort((a, b) => savingPercentOf(b) - savingPercentOf(a));
    case "name":
      return sorted.sort((a, b) => a.name.localeCompare(b.name));
    default:
      return sorted;
  }
}

function matchesQuery(product: Product, query: string): boolean {
  if (!query) return true;
  return (
    product.name.toLowerCase().includes(query) ||
    product.sku.toLowerCase().includes(query) ||
    product.brand.toLowerCase().includes(query) ||
    product.category.toLowerCase().includes(query) ||
    (product.tags ?? []).some((tag) => tag.includes(query))
  );
}

function countBrands(products: readonly Product[]): Facet[] {
  const counts = new Map<string, number>();
  for (const product of products) {
    if (!product.brand) continue;
    counts.set(product.brand, (counts.get(product.brand) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
}

function toggle(set: ReadonlySet<string>, value: string): Set<string> {
  const next = new Set(set);
  if (next.has(value)) next.delete(value);
  else next.add(value);
  return next;
}

/* Only the price bounds a shopper can actually reach, so the placeholders
   describe the list in front of them rather than the whole catalog. */
function priceBounds(products: readonly Product[]): { min: number; max: number } {
  if (!products.length) return { min: 0, max: 0 };
  let min = Infinity;
  let max = 0;
  for (const product of products) {
    if (product.price < min) min = product.price;
    if (product.price > max) max = product.price;
  }
  return { min: Math.floor(min), max: Math.ceil(max) };
}

const sortTabs: { key: CatalogSort; label: string }[] = [
  { key: "recommended", label: "Recommended" },
  { key: "price-low", label: "Price: low to high" },
  { key: "price-high", label: "Price: high to low" },
  { key: "discount", label: "Biggest discount" },
  { key: "name", label: "Name: A to Z" },
];

/* One product browser for the shop, a single category, the deals page, and the
   hot picks. Each caller narrows the list first and this owns the filtering the
   shopper does on top of it, so a filter behaves the same everywhere. */
export function CatalogBrowser({
  products,
  categories,
  category,
  onCategoryChange,
  search,
  onSearchChange,
  recommendedLabel,
  emptyTitle,
  emptyMessage,
  emptyAction,
}: {
  /* Already scoped by the page: all products, one category, deals, or picks. */
  products: readonly Product[];
  /* Pass an empty list on a page that is already one category. */
  categories: readonly Category[];
  category: string;
  onCategoryChange: (value: string) => void;
  search: string;
  onSearchChange: (value: string) => void;
  recommendedLabel?: string;
  /* Shown when the scoped list itself is empty, before any filter applies. */
  emptyTitle: string;
  emptyMessage: string;
  emptyAction?: ReactNode;
}) {
  const [brands, setBrands] = useState<ReadonlySet<string>>(new Set());
  const [brandQuery, setBrandQuery] = useState("");
  const [minPrice, setMinPrice] = useState("");
  const [maxPrice, setMaxPrice] = useState("");
  const [minRating, setMinRating] = useState(0);
  const [inStockOnly, setInStockOnly] = useState(false);
  const [dealsOnly, setDealsOnly] = useState(false);
  const [sort, setSort] = useState<CatalogSort>("recommended");
  const [filtersOpen, setFiltersOpen] = useState(false);

  /* On a phone the panel is a full-height sheet over the results. While it is
     up it owns the viewport: the list behind it must not scroll away under the
     shopper's thumb, and Escape has to close it like every other overlay. */
  useEffect(() => {
    if (!filtersOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setFiltersOpen(false);
    };
    /* The sheet only exists below 780px. Rotate a phone to landscape while it
       is open and the panel becomes the desktop sidebar again, leaving the page
       scroll-locked with nothing on screen to unlock it. */
    const wide = window.matchMedia("(min-width: 781px)");
    const onWide = () => {
      if (wide.matches) setFiltersOpen(false);
    };
    document.body.classList.add("scroll-locked");
    window.addEventListener("keydown", onKeyDown);
    wide.addEventListener("change", onWide);
    return () => {
      document.body.classList.remove("scroll-locked");
      window.removeEventListener("keydown", onKeyDown);
      wide.removeEventListener("change", onWide);
    };
  }, [filtersOpen]);

  const query = search.trim().toLowerCase();

  /* Category and search decide which facets are worth offering, so the brand
     counts describe the list the shopper is actually looking at. */
  const scoped = useMemo(
    () =>
      products.filter(
        (product) =>
          (category === "All" || product.category === category) &&
          matchesQuery(product, query),
      ),
    [category, products, query],
  );

  const brandFacets = useMemo(() => countBrands(scoped), [scoped]);
  const bounds = useMemo(() => priceBounds(scoped), [scoped]);
  const dealCount = useMemo(
    () => scoped.filter((product) => savingOf(product) > 0).length,
    [scoped],
  );
  const inStockCount = useMemo(
    () => scoped.filter((product) => product.stock > 0).length,
    [scoped],
  );
  /* Whole-star floors, counted the same way the filter itself decides, so the
     number beside a row is exactly what picking it leaves on screen. */
  const ratingFacets = useMemo(
    () =>
      [4, 3, 2, 1].map((minimum) => ({
        minimum,
        count: scoped.filter((product) => meetsRating(product, minimum)).length,
      })),
    [scoped],
  );
  /* Nothing rated in this list means the group has nothing to offer. */
  const ratedCount = useMemo(
    () => scoped.filter((product) => product.rating !== undefined).length,
    [scoped],
  );

  const visibleBrandFacets = useMemo(() => {
    const wanted = brandQuery.trim().toLowerCase();
    if (!wanted) return brandFacets;
    return brandFacets.filter((facet) =>
      facet.value.toLowerCase().includes(wanted),
    );
  }, [brandFacets, brandQuery]);

  const min = Number.parseFloat(minPrice);
  const max = Number.parseFloat(maxPrice);

  const visible = useMemo(() => {
    const filtered = scoped.filter((product) => {
      if (brands.size && !brands.has(product.brand)) return false;
      if (Number.isFinite(min) && product.price < min) return false;
      if (Number.isFinite(max) && product.price > max) return false;
      if (!meetsRating(product, minRating)) return false;
      if (inStockOnly && product.stock <= 0) return false;
      if (dealsOnly && savingOf(product) <= 0) return false;
      return true;
    });
    return sortProducts(filtered, sort);
  }, [brands, dealsOnly, inStockOnly, max, min, minRating, scoped, sort]);

  const applied: { key: string; label: string; clear: () => void }[] = [
    ...(category !== "All"
      ? [
          {
            key: `category:${category}`,
            label: category,
            clear: () => onCategoryChange("All"),
          },
        ]
      : []),
    ...(query
      ? [
          {
            key: "q",
            label: `“${search.trim()}”`,
            clear: () => onSearchChange(""),
          },
        ]
      : []),
    ...[...brands].map((brand) => ({
      key: `brand:${brand}`,
      label: brand,
      clear: () => setBrands((current) => toggle(current, brand)),
    })),
    ...(Number.isFinite(min) || Number.isFinite(max)
      ? [
          {
            key: "price",
            label: `${Number.isFinite(min) ? formatBdt(min) : "Any"} – ${
              Number.isFinite(max) ? formatBdt(max) : "Any"
            }`,
            clear: () => {
              setMinPrice("");
              setMaxPrice("");
            },
          },
        ]
      : []),
    ...(minRating > 0
      ? [
          {
            key: "rating",
            label: `${minRating}★ & up`,
            clear: () => setMinRating(0),
          },
        ]
      : []),
    ...(inStockOnly
      ? [{ key: "stock", label: "In stock", clear: () => setInStockOnly(false) }]
      : []),
    ...(dealsOnly
      ? [{ key: "deals", label: "On offer", clear: () => setDealsOnly(false) }]
      : []),
  ];

  const clearAll = () => {
    setBrands(new Set());
    setBrandQuery("");
    setMinPrice("");
    setMaxPrice("");
    setMinRating(0);
    setInStockOnly(false);
    setDealsOnly(false);
    onCategoryChange("All");
    onSearchChange("");
  };

  if (!products.length) {
    return (
      <div className="container">
        <div className="empty-state">
          <Search size={28} />
          <h3>{emptyTitle}</h3>
          <p>{emptyMessage}</p>
          {emptyAction}
        </div>
      </div>
    );
  }

  return (
    <div className="container catalog-layout">
      <button
        className="catalog-filter-toggle"
        type="button"
        aria-expanded={filtersOpen}
        onClick={() => setFiltersOpen(true)}
      >
        <SlidersHorizontal size={16} aria-hidden="true" />
        Filters
        {applied.length ? <span>{applied.length}</span> : null}
      </button>

      {filtersOpen ? (
        <button
          className="catalog-backdrop"
          type="button"
          aria-label="Close filters"
          onClick={() => setFiltersOpen(false)}
        />
      ) : null}

      <aside
        className="catalog-filters"
        data-open={filtersOpen ? "true" : "false"}
      >
        <div className="catalog-filters-head">
          <strong>Filters</strong>
          {applied.length ? (
            <button
              type="button"
              className="catalog-filters-clear"
              onClick={clearAll}
            >
              Clear all
            </button>
          ) : null}
          <button
            type="button"
            className="catalog-filters-close"
            aria-label="Close filters"
            onClick={() => setFiltersOpen(false)}
          >
            <X size={18} />
          </button>
        </div>

        {categories.length > 1 ? (
          <section className="filter-group">
            <h2>Category</h2>
            <div className="filter-options">
              <label className="filter-check">
                <input
                  type="radio"
                  name="catalog-category"
                  checked={category === "All"}
                  onChange={() => onCategoryChange("All")}
                />
                <span>All categories</span>
                <em>{products.length}</em>
              </label>
              {categories.map((item) => (
                <label className="filter-check" key={item.name}>
                  <input
                    type="radio"
                    name="catalog-category"
                    checked={category === item.name}
                    onChange={() => onCategoryChange(item.name)}
                  />
                  <span>{item.name}</span>
                  <em>
                    {
                      products.filter(
                        (product) => product.category === item.name,
                      ).length
                    }
                  </em>
                </label>
              ))}
            </div>
          </section>
        ) : null}

        {brandFacets.length > 1 ? (
          <section className="filter-group">
            <h2>Brand</h2>
            {brandFacets.length > 8 ? (
              <input
                className="filter-search"
                value={brandQuery}
                onChange={(event) => setBrandQuery(event.target.value)}
                placeholder="Search brands"
                aria-label="Search brands"
              />
            ) : null}
            <div className="filter-options">
              {visibleBrandFacets.length ? (
                visibleBrandFacets.map((facet) => (
                  <label className="filter-check" key={facet.value}>
                    <input
                      type="checkbox"
                      checked={brands.has(facet.value)}
                      onChange={() =>
                        setBrands((current) => toggle(current, facet.value))
                      }
                    />
                    <span>{facet.value}</span>
                    <em>{facet.count}</em>
                  </label>
                ))
              ) : (
                <p className="filter-none">No brand matches that.</p>
              )}
            </div>
          </section>
        ) : null}

        {bounds.max > bounds.min ? (
          <section className="filter-group">
            <h2>Price</h2>
            <div className="filter-price">
              <input
                type="number"
                inputMode="numeric"
                min={0}
                value={minPrice}
                onChange={(event) => setMinPrice(event.target.value)}
                placeholder={String(bounds.min)}
                aria-label="Minimum price in taka"
              />
              <span>to</span>
              <input
                type="number"
                inputMode="numeric"
                min={0}
                value={maxPrice}
                onChange={(event) => setMaxPrice(event.target.value)}
                placeholder={String(bounds.max)}
                aria-label="Maximum price in taka"
              />
            </div>
            <p className="filter-note">
              Prices here run {formatBdt(bounds.min)} to {formatBdt(bounds.max)}.
            </p>
          </section>
        ) : null}

        {ratedCount ? (
          <section className="filter-group">
            <h2>Customer rating</h2>
            <div className="filter-options">
              <label className="filter-check">
                <input
                  type="radio"
                  name="catalog-rating"
                  checked={minRating === 0}
                  onChange={() => setMinRating(0)}
                />
                <span>Any rating</span>
                <em>{scoped.length}</em>
              </label>
              {ratingFacets.map((facet) => (
                <label className="filter-check" key={facet.minimum}>
                  <input
                    type="radio"
                    name="catalog-rating"
                    checked={minRating === facet.minimum}
                    onChange={() => setMinRating(facet.minimum)}
                  />
                  <StarRating value={facet.minimum} size={12} />
                  <span>&amp; up</span>
                  <em>{facet.count}</em>
                </label>
              ))}
            </div>
          </section>
        ) : null}

        <section className="filter-group">
          <h2>Availability</h2>
          <div className="filter-options">
            <label className="filter-check">
              <input
                type="checkbox"
                checked={inStockOnly}
                onChange={() => setInStockOnly((on) => !on)}
              />
              <span>In stock only</span>
              <em>{inStockCount}</em>
            </label>
            <label className="filter-check">
              <input
                type="checkbox"
                checked={dealsOnly}
                onChange={() => setDealsOnly((on) => !on)}
              />
              <span>On offer</span>
              <em>{dealCount}</em>
            </label>
          </div>
        </section>
      </aside>

      <div className="catalog-results">
        <div className="catalog-results-head">
          <div className="catalog-sort-tabs" aria-label="Sort products">
            {sortTabs.map((tab) => (
              <button
                type="button"
                key={tab.key}
                className={`sort-tab ${
                  sort === tab.key ? "sort-tab-active" : ""
                }`}
                aria-pressed={sort === tab.key}
                onClick={() => setSort(tab.key)}
              >
                {tab.key === "recommended" && recommendedLabel
                  ? recommendedLabel
                  : tab.label}
              </button>
            ))}
          </div>
          <span className="result-count">
            {visible.length} product{visible.length === 1 ? "" : "s"}
          </span>
        </div>

        {applied.length ? (
          <div className="catalog-applied">
            {applied.map((chip) => (
              <button
                type="button"
                className="catalog-chip"
                key={chip.key}
                onClick={chip.clear}
              >
                {chip.label}
                <X size={12} aria-hidden="true" />
                <span className="sr-only">Remove filter</span>
              </button>
            ))}
          </div>
        ) : null}

        {visible.length ? (
          <div className="product-grid">
            {visible.map((product, index) => (
              <ProductCard
                product={product}
                key={product.id}
                priority={index < 4}
              />
            ))}
          </div>
        ) : (
          <div className="empty-state">
            <Search size={28} />
            <h3>No products match these filters</h3>
            <p>Loosen a filter, or clear them all to see the full list again.</p>
            <button type="button" onClick={clearAll}>
              Clear all filters
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
