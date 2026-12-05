export type Product = {
  /* The live Supabase variant UUID. */
  id: string;
  /* The product behind the variant. Reviews belong to the product, because a
     shopper rates the rice, not the 1 kg pack of it. */
  productId: string;
  name: string;
  /* Inventory and Supabase cart quantities are stored in this unit. */
  baseUnit: string;
  /* Customer-facing variant/pack label. */
  unit: string;
  price: number;
  compareAt?: number;
  category: string;
  brand: string;
  stock: number;
  sku: string;
  badge?: string;
  glyph: string;
  image?: string;
  description?: string;
  /* Search-result copy and search terms, written from the staff portal or the
     MCP. Absent (or empty) until the shop writes them; the product page then
     falls back to copy assembled from the row itself. */
  seoTitle?: string;
  seoDescription?: string;
  tags?: string[];
  /* Absent until at least one customer has reviewed the product. */
  rating?: number;
  ratingCount: number;
};

/* The star filter offers whole-star floors ("4 stars and up"), so an unrated
   product is never swept into a rating bucket it did not earn. */
export function meetsRating(product: Product, minimum: number): boolean {
  if (minimum <= 0) return true;
  return product.rating !== undefined && product.rating >= minimum;
}

export type Category = {
  name: string;
  glyph: string;
  detail: string;
  /* Cover art borrowed from the first product in the category that has one. */
  image?: string;
};

export function deriveGlyph(name: string): string {
  return name.trim().slice(0, 1).toUpperCase() || "A";
}

/* Detail links use the public SKU rather than exposing an internal UUID. */
export function productPath(sku: string): string {
  return `/product/${encodeURIComponent(sku)}`;
}

/* Category links use a readable slug of the name. The storefront catalog RPC
   returns category names only, so the slug is derived here with the same rule
   the categories table uses; a name that slugs to nothing — a fully Bengali
   one, say — falls back to the encoded name so it still has an address. */
export function categorySlugOf(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || encodeURIComponent(name.trim());
}

export function categoryPath(name: string): string {
  return `/category/${categorySlugOf(name)}`;
}

export function findCategoryBySlug<T extends Pick<Category, "name">>(
  categories: readonly T[],
  slug: string,
): T | undefined {
  const wanted = slug.trim().toLowerCase();
  if (!wanted) return undefined;
  /* The router decodes route params before they reach a page, so this second
     pass only helps a caller that hands over a still-encoded name — and it
     throws a URIError on a lone "%", taking the whole render down with it. */
  let decoded = wanted;
  try {
    decoded = decodeURIComponent(wanted);
  } catch {
    decoded = wanted;
  }
  return categories.find((item) => {
    const slug = categorySlugOf(item.name).toLowerCase();
    const name = item.name.trim().toLowerCase();
    /* "House Hold" was renamed to Household; keep the old slug working. */
    if (wanted === "house-hold" && (slug === "household" || name === "household")) {
      return true;
    }
    return slug === wanted || name === decoded;
  });
}

export function findProductBySku<T extends Pick<Product, "sku">>(
  catalog: readonly T[],
  sku: string,
): T | undefined {
  const wanted = sku.trim().toLowerCase();
  if (!wanted) return undefined;
  return catalog.find((item) => item.sku.toLowerCase() === wanted);
}

/* What a shopper saves on one product, and how much of the old price that is.
   Both answers come from compare-at, which is only set when it is above the
   live price, so an unset or stale compare-at reads as no saving at all. */
export function savingOf(product: Product): number {
  return product.compareAt && product.compareAt > product.price
    ? product.compareAt - product.price
    : 0;
}

export function savingPercentOf(product: Product): number {
  const saving = savingOf(product);
  return saving > 0 && product.compareAt
    ? Math.round((saving / product.compareAt) * 100)
    : 0;
}

/* A deal is a live price cut on something a shopper can actually buy. The
   biggest saving leads, so the homepage rail and the deals page agree on the
   order and the rail is simply the top of the same list. */
export function selectDeals(source: readonly Product[]): Product[] {
  return source
    .filter(
      (product) =>
        product.stock > 0 && savingOf(product) > 0 && Boolean(product.image),
    )
    .sort((a, b) => savingOf(b) - savingOf(a));
}

/* "Hot" is a staff pick, not a guess: it is the Featured flag from the catalog,
   which the portal owns. Sales figures live in reporting and never reach the
   storefront, so nothing here pretends to rank by what actually sold. */
export function selectHotProducts(source: readonly Product[]): Product[] {
  return source.filter(
    (product) =>
      product.stock > 0 &&
      product.badge === "Featured" &&
      Boolean(product.image),
  );
}

/* How many products sit behind each category name, for the category cards. */
export function countByCategory(
  source: readonly Product[],
): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const product of source) {
    if (!product.category) continue;
    counts.set(product.category, (counts.get(product.category) ?? 0) + 1);
  }
  return counts;
}

/* Categories are derived only from the catalog returned by Supabase. */
export function deriveCategories(source: Product[]): Category[] {
  const names: string[] = [];
  const covers = new Map<string, string>();
  for (const product of source) {
    if (!product.category) continue;
    if (!names.includes(product.category)) names.push(product.category);
    if (product.image && !covers.has(product.category)) {
      covers.set(product.category, product.image);
    }
  }
  return names.map((name, index) => ({
    name,
    glyph: String(index + 1).padStart(2, "0"),
    detail: name,
    image: covers.get(name),
  }));
}

/* ---------- Homepage rails ----------

   Every rail used to pick from the whole catalog on its own, so a discounted,
   featured product the staff had also put in a section rendered three times
   before the "All products" grid showed it a fourth. On a shop with six
   products that read as a page of repeats. Here a product is claimed by one
   rail and one only; the grid at the bottom stays complete because it is the
   catalog, not a highlight.

   Staff sections claim first: those picks are deliberate, whereas a deal or a
   Featured flag is a property the automatic rails merely notice. A section
   product that happens to be discounted still wears its discount tag and still
   appears on /deals — it just is not repeated on the homepage.

   Lives here, with no runtime imports, so the unit tests can load it the way
   they load selectDeals. The section shape is structural for the same reason:
   the real HomepageSection type satisfies it without this module importing
   the Supabase layer. */

export const homepageDealsLimit = 12;
export const homepageFeaturedLimit = 8;

export type HomepageSectionLike = {
  id: string;
  maxProducts: number;
  products: readonly { sku: string }[];
};

export type MerchandisedSection<S extends HomepageSectionLike> = {
  section: S;
  items: Product[];
};

export type HomepageRails<S extends HomepageSectionLike> = {
  /* Staff sections, in their saved order, minus any that resolve to nothing. */
  sections: MerchandisedSection<S>[];
  deals: Product[];
  featured: Product[];
};

/* Turns one section's references into the products its rail renders. A
   reference that does not resolve — an archived product, or a SKU the preview
   catalog has never heard of — is dropped rather than rendered as a hole, and
   the cap is applied after that so a section always shows as many cards as it
   can. `taken` is what earlier rails already show; skipping those before the
   cap, rather than after, lets a section whose first pick is taken elsewhere
   still fill up from its later picks. */
function resolveSection(
  section: HomepageSectionLike,
  bySku: ReadonlyMap<string, Product>,
  taken: ReadonlySet<string>,
): Product[] {
  const resolved: Product[] = [];
  for (const reference of section.products) {
    if (resolved.length >= section.maxProducts) break;
    const product = bySku.get(reference.sku);
    if (!product || taken.has(product.id)) continue;
    if (!product.image) continue;
    if (resolved.some((item) => item.id === product.id)) continue;
    resolved.push(product);
  }
  return resolved;
}

export function planHomepageRails<S extends HomepageSectionLike>(
  products: readonly Product[],
  homepageSections: readonly S[],
): HomepageRails<S> {
  /* Keyed by variant id: a 1 kg and a 5 kg pack are two cards, not one. */
  const shown = new Set<string>();
  const bySku = new Map(products.map((product) => [product.sku, product]));

  const sections: MerchandisedSection<S>[] = [];
  for (const section of homepageSections) {
    const items = resolveSection(section, bySku, shown);
    if (!items.length) continue;
    for (const item of items) shown.add(item.id);
    sections.push({ section, items });
  }

  const claim = (candidates: readonly Product[], limit: number): Product[] => {
    const kept: Product[] = [];
    for (const product of candidates) {
      if (kept.length >= limit) break;
      if (shown.has(product.id)) continue;
      shown.add(product.id);
      kept.push(product);
    }
    return kept;
  };

  const deals = claim(selectDeals(products), homepageDealsLimit);
  const featured = claim(selectHotProducts(products), homepageFeaturedLimit);

  return { sections, deals, featured };
}
