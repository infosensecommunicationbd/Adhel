import assert from "node:assert/strict";
import test from "node:test";
import {
  categoryPath,
  categorySlugOf,
  countByCategory,
  findCategoryBySlug,
  meetsRating,
  savingOf,
  savingPercentOf,
  selectDeals,
  selectHotProducts,
} from "../app/data.ts";
import { summarizeReviews } from "../lib/supabase/reviews.ts";

function product(changes = {}) {
  return {
    id: changes.sku ?? "id",
    name: "Miniket Rice",
    baseUnit: "kg",
    unit: "1 kg",
    price: 74,
    category: "Rice",
    brand: "Adhel",
    stock: 12,
    sku: "ADM-RIC-M25",
    glyph: "R",
    /* The storefront rails only show products that have a photo. */
    image: "https://cdn.test/miniket.webp",
    productId: "product-id",
    ratingCount: 0,
    ...changes,
  };
}

function review(rating, changes = {}) {
  return {
    id: `review-${rating}`,
    rating,
    createdAt: "2026-08-08T00:00:00.000Z",
    ...changes,
  };
}

test("a saving only exists while compare-at is above the live price", () => {
  assert.equal(savingOf(product({ price: 74, compareAt: 90 })), 16);
  /* A stale compare-at at or below the price is not a discount. */
  assert.equal(savingOf(product({ price: 74, compareAt: 74 })), 0);
  assert.equal(savingOf(product({ price: 74, compareAt: 60 })), 0);
  assert.equal(savingOf(product({ price: 74 })), 0);
  assert.equal(savingPercentOf(product({ price: 75, compareAt: 100 })), 25);
  assert.equal(savingPercentOf(product({ price: 75 })), 0);
});

test("deals are in-stock price cuts, biggest saving first", () => {
  const deals = selectDeals([
    product({ sku: "SMALL", price: 90, compareAt: 100 }),
    product({ sku: "OUT", price: 50, compareAt: 200, stock: 0 }),
    product({ sku: "PLAIN", price: 40 }),
    product({ sku: "BIG", price: 100, compareAt: 160 }),
  ]);

  assert.deepEqual(
    deals.map((item) => item.sku),
    ["BIG", "SMALL"],
  );
});

test("a product without a photo is never a deal or a hot pick", () => {
  const bare = { image: undefined };
  assert.deepEqual(
    selectDeals([product({ sku: "NOPIC", price: 50, compareAt: 100, ...bare })]),
    [],
  );
  assert.deepEqual(
    selectHotProducts([product({ sku: "NOPIC", badge: "Featured", ...bare })]),
    [],
  );
});

test("hot products are the team's featured picks, not a sales ranking", () => {
  const hot = selectHotProducts([
    product({ sku: "PICK", badge: "Featured" }),
    product({ sku: "GONE", badge: "Featured", stock: 0 }),
    product({ sku: "PLAIN" }),
  ]);

  assert.deepEqual(
    hot.map((item) => item.sku),
    ["PICK"],
  );
});

test("category links slug the name and survive a non-Latin one", () => {
  assert.equal(categorySlugOf("Beauty & Health"), "beauty-health");
  assert.equal(categoryPath("Fresh Produce"), "/category/fresh-produce");

  /* A fully Bengali name slugs to nothing, so it falls back to the encoded
     name rather than collapsing every such category onto one address. */
  const bengali = categorySlugOf("চাল");
  assert.notEqual(bengali, "");
  assert.equal(bengali, encodeURIComponent("চাল"));
});

test("a slug resolves back to its category, by slug or by name", () => {
  const categories = [{ name: "Beauty & Health" }, { name: "চাল" }];

  assert.equal(
    findCategoryBySlug(categories, "beauty-health")?.name,
    "Beauty & Health",
  );
  assert.equal(
    findCategoryBySlug(categories, encodeURIComponent("চাল"))?.name,
    "চাল",
  );
  assert.equal(findCategoryBySlug(categories, "nothing-here"), undefined);
  assert.equal(findCategoryBySlug(categories, ""), undefined);
});

/* An unrated product must never fall into a star bucket. Treating a missing
   rating as 0 would be just as wrong as treating it as 5. */
test("the star filter only matches products that were actually rated", () => {
  assert.equal(meetsRating(product({ rating: 4.5 }), 4), true);
  assert.equal(meetsRating(product({ rating: 3.9 }), 4), false);
  assert.equal(meetsRating(product(), 4), false);
  /* "Any rating" lets everything through, rated or not. */
  assert.equal(meetsRating(product(), 0), true);
  assert.equal(meetsRating(product({ rating: 1 }), 0), true);
});

test("the review summary agrees with the list it was built from", () => {
  const summary = summarizeReviews([review(5), review(4), review(4), review(1)]);

  assert.equal(summary.count, 4);
  assert.equal(summary.average, 3.5);
  /* Index 0 is one star, index 4 is five. */
  assert.deepEqual(summary.histogram, [1, 0, 0, 2, 1]);
});

test("a product with no reviews summarises to nothing rather than zero stars", () => {
  const summary = summarizeReviews([]);

  assert.equal(summary.count, 0);
  assert.equal(summary.average, 0);
  assert.deepEqual(summary.histogram, [0, 0, 0, 0, 0]);
});

test("category cards count only the products filed under them", () => {
  const counts = countByCategory([
    product({ sku: "A", category: "Rice" }),
    product({ sku: "B", category: "Rice" }),
    product({ sku: "C", category: "Oil" }),
    product({ sku: "D", category: "" }),
  ]);

  assert.equal(counts.get("Rice"), 2);
  assert.equal(counts.get("Oil"), 1);
  assert.equal(counts.size, 2);
});
