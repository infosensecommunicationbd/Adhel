/* Like hero-banner.ts and unlike every other sibling in this folder, this module
   carries no "use client" directive on purpose. app/page.tsx is a server
   component and calls loadHomepageSections directly so section titles are in the
   first HTML response; a client module imported from a server component resolves
   to a client reference rather than a callable function, and the call would
   throw. Nothing here touches the browser, so it is safe on both sides. */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, HomepageSectionPayload } from "./database.types";

type Client = SupabaseClient<Database>;

export type HomepageTitleAlignment = "left" | "center" | "right";

/* A reference, not a product. Price, stock, image, and discount stay owned by
   the catalog, so a section can never render a stale price, and the same
   section works against the authored preview catalog and the live one. */
export type HomepageSectionProduct = {
  variantId: string;
  sku: string;
};

export type HomepageSection = {
  id: string;
  title: string;
  titleAlignment: HomepageTitleAlignment;
  maxProducts: number;
  isActive: boolean;
  products: HomepageSectionProduct[];
};

export const homepageSectionMinProducts = 1;
export const homepageSectionMaxProducts = 24;
export const defaultHomepageMaxProducts = 12;

/* Unlike the hero banner, empty is the correct floor. A hero-less homepage is
   broken; a homepage with no custom sections is simply the homepage as it was
   before this feature existed. */
export const fallbackHomepageSections: HomepageSection[] = [];

/* Row shapes are described structurally rather than imported: the generated Row
   types widen title_alignment to text, and both the RPC payload and a plain
   select need to feed the same mappers. */
type SectionRowLike = {
  id: string;
  title: string;
  title_alignment: string;
  max_products: number;
  is_active: boolean;
};

type SectionProductRowLike = {
  variant_id: string;
  sku: string;
};

function toTitleAlignment(
  value: string | null | undefined,
): HomepageTitleAlignment {
  return value === "left" || value === "right" ? value : "center";
}

/* Clamped rather than trusted: the column has a check constraint, but a row
   written before it or by a future migration should still render something
   sensible instead of an empty rail. */
function toMaxProducts(value: number | null | undefined): number {
  if (!Number.isFinite(value)) return defaultHomepageMaxProducts;
  return Math.min(
    homepageSectionMaxProducts,
    Math.max(homepageSectionMinProducts, Math.trunc(value as number)),
  );
}

export function toHomepageSection(
  row: SectionRowLike,
  products: SectionProductRowLike[],
): HomepageSection {
  return {
    id: row.id,
    title: row.title,
    titleAlignment: toTitleAlignment(row.title_alignment),
    maxProducts: toMaxProducts(row.max_products),
    isActive: row.is_active,
    products: products.map((product) => ({
      variantId: product.variant_id,
      sku: product.sku,
    })),
  };
}

export function toHomepageSections(
  payload: HomepageSectionPayload[] | null | undefined,
): HomepageSection[] {
  return (payload ?? []).map((section) =>
    toHomepageSection(section, section.products ?? []),
  );
}

/* Turning a section's references into products happens in app/data.ts
   (planHomepageRails), alongside the deals and featured pickers, so the
   homepage can plan all of its rails together and show each product once. */

function toSectionPayload(section: HomepageSection, index: number) {
  return {
    id: section.id,
    title: section.title,
    title_alignment: section.titleAlignment,
    max_products: section.maxProducts,
    /* Sent for readability only. The function derives the stored order from the
       array position, at both levels, so the list can never save with gaps. */
    sort_order: index,
    is_active: section.isActive,
    products: section.products.map((product, position) => ({
      variant_id: product.variantId,
      sku: product.sku,
      sort_order: position,
    })),
  };
}

/* The shopper's view: active sections holding active products only.
   get_homepage_sections is granted to anon so sections render before a session
   exists. */
export async function loadHomepageSections(
  client: Client,
): Promise<HomepageSection[]> {
  const { data, error } = await client.rpc("get_homepage_sections");
  if (error) {
    throw new Error(`Unable to load the homepage sections: ${error.message}`);
  }
  return toHomepageSections(data as HomepageSectionPayload[] | null);
}

/* The editor's view. Read straight from the tables rather than through the RPC:
   homepage_sections_public_read already returns switched-off sections to staff,
   so no second definer function is needed to see them.
 *
 * sku comes back empty here rather than joined from product_variants. The admin
 * panel already holds every variant, keyed by id, in the list it loads for the
 * inventory screens, so it labels a reference from there; joining would be a
 * second read of data the page has. Only the storefront needs the SKU, and its
 * RPC supplies it. Nothing compares the field, for exactly this reason. */
/* One row per product per section, so this is the read that reaches PostgREST's
   1,000-row ceiling first — around 42 full sections — and it would truncate
   silently, quietly emptying the tail of the homepage. Paged here rather than
   through lib/supabase/pagination because this module is imported directly by
   its test under Node's type stripping, which cannot resolve the extensionless
   specifier the bundler is happy with. */
async function loadAllSectionProducts(
  client: Client,
): Promise<Array<{ section_id: string; variant_id: string }>> {
  const pageSize = 500;
  const rows: Array<{ section_id: string; variant_id: string }> = [];
  for (let from = 0; ; from += pageSize) {
    const result = await client
      .from("homepage_section_products")
      .select("section_id, variant_id")
      .order("sort_order")
      .order("created_at")
      .range(from, from + pageSize - 1);
    if (result.error) {
      throw new Error(
        `Unable to load the homepage section products: ${result.error.message}`,
      );
    }
    const page = result.data ?? [];
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
}

export async function loadHomepageSectionsAdmin(
  client: Client,
): Promise<HomepageSection[]> {
  const [sectionsResult, membershipResult] = await Promise.all([
    client
      .from("homepage_sections")
      .select("*")
      .order("sort_order")
      .order("created_at"),
    loadAllSectionProducts(client),
  ]);

  if (sectionsResult.error) {
    throw new Error(
      `Unable to load the homepage sections: ${sectionsResult.error.message}`,
    );
  }
  /* loadAllPages throws on failure and hands back the rows themselves, so
     there is no result envelope to check here. */

  const bySection = new Map<string, SectionProductRowLike[]>();
  for (const row of membershipResult) {
    const list = bySection.get(row.section_id) ?? [];
    list.push({ variant_id: row.variant_id, sku: "" });
    bySection.set(row.section_id, list);
  }

  return (sectionsResult.data ?? []).map((row) =>
    toHomepageSection(row, bySection.get(row.id) ?? []),
  );
}

/* One call replaces every section. The admin saves everything behind a single
   button, and the function is transactional, so a shopper never sees a
   half-applied edit. */
export async function saveHomepageSections(
  client: Client,
  sections: HomepageSection[],
): Promise<HomepageSection[]> {
  const { data, error } = await client.rpc("save_homepage_sections", {
    sections: sections.map(toSectionPayload),
  });
  if (error) {
    throw new Error(`Unable to save the homepage sections: ${error.message}`);
  }
  return toHomepageSections(data as HomepageSectionPayload[] | null);
}
