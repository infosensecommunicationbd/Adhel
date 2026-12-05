import assert from "node:assert/strict";
import test from "node:test";
import {
  fromHomepageDraft,
  homepageDraftEquals,
  toHomepageDraft,
  validateHomepageSections,
} from "../app/staff-portal/admin-data.ts";
import { homepageSectionsFixture } from "./fixtures/staff-editor-fixtures.ts";
import { homepageDealsLimit, planHomepageRails } from "../app/data.ts";

function sectionDraft(changes = {}) {
  return {
    id: "section-1",
    title: "Trending this week",
    titleAlignment: "center",
    maxProducts: "6",
    isActive: true,
    products: [
      { variantId: "variant-a", sku: "SKU-A" },
      { variantId: "variant-b", sku: "SKU-B" },
    ],
    ...changes,
  };
}

/* One section on its own, the way the resolver was exercised before the rails
   were planned together. */
function resolveSectionProducts(section, catalog) {
  return planHomepageRails(catalog, [section]).sections[0]?.items ?? [];
}

function product(sku) {
  return { id: `id-${sku}`, sku, name: sku, unit: "1 KG", price: 10, category: "Grocery", brand: "Adhel", stock: 5, glyph: "A", image: `https://cdn.test/${sku}.webp` };
}

test("a seeded section reports no problems", () => {
  const errors = validateHomepageSections(
    toHomepageDraft(homepageSectionsFixture),
  );
  assert.deepEqual(errors, {});
});

test("a section needs a title and at least one product", () => {
  const errors = validateHomepageSections([
    sectionDraft({ title: "   ", products: [] }),
  ]);

  assert.equal(errors["section.section-1.title"], "Add a section title.");
  assert.equal(
    errors["section.section-1.products"],
    "Choose at least one product.",
  );
});

test("a title longer than the limit is rejected", () => {
  const errors = validateHomepageSections([
    sectionDraft({ title: "x".repeat(61) }),
  ]);

  assert.equal(
    errors["section.section-1.title"],
    "Keep the title under 60 characters.",
  );
});

test("the display count has to fall between one and twenty-four", () => {
  for (const maxProducts of ["0", "25", "", "abc"]) {
    const errors = validateHomepageSections([sectionDraft({ maxProducts })]);
    assert.equal(
      errors["section.section-1.maxProducts"],
      "Choose between 1 and 24 products to display.",
      `expected ${JSON.stringify(maxProducts)} to be rejected`,
    );
  }

  assert.deepEqual(
    validateHomepageSections([sectionDraft({ maxProducts: "24" })]),
    {},
  );
});

test("the draft round trips through the saved shape", () => {
  const restored = toHomepageDraft(
    fromHomepageDraft(toHomepageDraft(homepageSectionsFixture)),
  );
  assert.deepEqual(restored, toHomepageDraft(homepageSectionsFixture));
});

test("saving trims the title and coerces the display count", () => {
  const [saved] = fromHomepageDraft([
    sectionDraft({ title: "  Weekend picks  ", maxProducts: "9" }),
  ]);

  assert.equal(saved.title, "Weekend picks");
  assert.equal(saved.maxProducts, 9);
});

test("reordering sections counts as a change", () => {
  const a = [sectionDraft(), sectionDraft({ id: "section-2" })];
  const b = [sectionDraft({ id: "section-2" }), sectionDraft()];

  assert.equal(homepageDraftEquals(a, a.map((entry) => ({ ...entry }))), true);
  assert.equal(homepageDraftEquals(a, b), false);
});

test("reordering the products inside a section counts as a change", () => {
  const a = [sectionDraft()];
  const b = [
    sectionDraft({
      products: [
        { variantId: "variant-b", sku: "SKU-B" },
        { variantId: "variant-a", sku: "SKU-A" },
      ],
    }),
  ];

  assert.equal(homepageDraftEquals(a, b), false);
});

/* The admin read leaves sku empty and the save response fills it in, so
   comparing it would mark a freshly saved page dirty. */
test("a sku appearing after a save is not a change", () => {
  const a = [
    sectionDraft({
      products: [
        { variantId: "variant-a", sku: "" },
        { variantId: "variant-b", sku: "" },
      ],
    }),
  ];

  assert.equal(homepageDraftEquals(a, [sectionDraft()]), true);
});

test("a section renders its products in the order they were chosen", () => {
  const section = {
    id: "section-1",
    title: "Trending",
    titleAlignment: "center",
    maxProducts: 6,
    isActive: true,
    products: [
      { variantId: "variant-b", sku: "SKU-B" },
      { variantId: "variant-a", sku: "SKU-A" },
    ],
  };

  const resolved = resolveSectionProducts(section, [
    product("SKU-A"),
    product("SKU-B"),
  ]);

  assert.deepEqual(
    resolved.map((entry) => entry.sku),
    ["SKU-B", "SKU-A"],
  );
});

test("the display count caps how many products render", () => {
  const section = {
    id: "section-1",
    title: "Trending",
    titleAlignment: "center",
    maxProducts: 2,
    isActive: true,
    products: ["SKU-A", "SKU-B", "SKU-C"].map((sku) => ({
      variantId: `variant-${sku}`,
      sku,
    })),
  };

  const resolved = resolveSectionProducts(section, [
    product("SKU-A"),
    product("SKU-B"),
    product("SKU-C"),
  ]);

  assert.equal(resolved.length, 2);
});

/* An archived product leaves its reference behind. The row has to close over
   the gap rather than render a hole, and still fill up to its limit. */
test("a product missing from the catalog is dropped, not rendered as a gap", () => {
  const section = {
    id: "section-1",
    title: "Trending",
    titleAlignment: "center",
    maxProducts: 2,
    isActive: true,
    products: ["SKU-A", "SKU-GONE", "SKU-C"].map((sku) => ({
      variantId: `variant-${sku}`,
      sku,
    })),
  };

  const resolved = resolveSectionProducts(section, [
    product("SKU-A"),
    product("SKU-C"),
  ]);

  assert.deepEqual(
    resolved.map((entry) => entry.sku),
    ["SKU-A", "SKU-C"],
  );
});

/* The homepage plans its rails together: a product the catalog flags three
   ways — discounted, Featured, and picked for a staff section — used to render
   three times above the grid. On a six-product shop that was most of the page. */
function railProduct(sku, changes = {}) {
  return { ...product(sku), ...changes };
}

function railSection(id, skus, changes = {}) {
  return {
    id,
    title: id,
    titleAlignment: "center",
    maxProducts: 6,
    isActive: true,
    products: skus.map((sku) => ({ variantId: `variant-${sku}`, sku })),
    ...changes,
  };
}

test("a product appears in one homepage rail only", () => {
  const potato = railProduct("POTATO", { price: 30, compareAt: 40, badge: "Featured" });
  const onion = railProduct("ONION", { price: 50, compareAt: 60 });
  const egg = railProduct("EGG", { badge: "Featured" });
  const tea = railProduct("TEA");

  const rails = planHomepageRails(
    [potato, onion, egg, tea],
    [railSection("Trending this week", ["POTATO", "TEA"])],
  );

  /* The staff pick keeps both of its products. */
  assert.deepEqual(
    rails.sections.map((entry) => entry.items.map((item) => item.sku)),
    [["POTATO", "TEA"]],
  );
  /* Hot deals gets the discounted product the section did not claim. */
  assert.deepEqual(rails.deals.map((item) => item.sku), ["ONION"]);
  /* Featured gets the flagged product neither of the above claimed. */
  assert.deepEqual(rails.featured.map((item) => item.sku), ["EGG"]);

  const seen = [
    ...rails.sections.flatMap((entry) => entry.items),
    ...rails.deals,
    ...rails.featured,
  ].map((item) => item.id);
  assert.equal(new Set(seen).size, seen.length);
});

test("a later staff section fills from its own remaining picks", () => {
  const catalog = ["A", "B", "C", "D"].map((sku) => railProduct(sku));
  const rails = planHomepageRails(catalog, [
    railSection("First", ["A", "B"]),
    railSection("Second", ["A", "C", "D"], { maxProducts: 2 }),
  ]);
  /* "A" is taken by the first section, and the cap of two still lets the
     second show two products rather than one product and a gap. */
  assert.deepEqual(
    rails.sections.map((entry) => entry.items.map((item) => item.sku)),
    [["A", "B"], ["C", "D"]],
  );
});

test("a rail left with nothing to show is dropped rather than rendered empty", () => {
  const only = railProduct("ONLY", { price: 10, compareAt: 20, badge: "Featured" });
  const rails = planHomepageRails([only], [railSection("Picks", ["ONLY"])]);
  assert.equal(rails.sections.length, 1);
  assert.deepEqual(rails.deals, []);
  assert.deepEqual(rails.featured, []);

  const noSections = planHomepageRails([only], []);
  assert.deepEqual(noSections.sections, []);
  assert.deepEqual(noSections.deals.map((item) => item.sku), ["ONLY"]);
  assert.deepEqual(noSections.featured, []);
});

test("the automatic rails keep their caps after deduplication", () => {
  const catalog = Array.from({ length: 20 }, (_, index) =>
    railProduct(`D${index}`, { price: 10, compareAt: 20 + index }),
  );
  const rails = planHomepageRails(catalog, [railSection("Picks", ["D19", "D18"])]);
  assert.equal(rails.deals.length, homepageDealsLimit);
  /* The two biggest savings went to the staff section; the rail starts after them. */
  assert.deepEqual(rails.deals.slice(0, 2).map((item) => item.sku), ["D17", "D16"]);
});
