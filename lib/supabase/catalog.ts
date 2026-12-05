import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, StorefrontCatalog } from "./database.types";
import { deriveGlyph, type Product } from "../../app/data";

type Client = SupabaseClient<Database>;

/* The catalog is public: get_storefront_catalog is granted to anon so the
   storefront renders before a shopper session exists. */
export async function loadStorefrontCatalog(
  client: Client,
): Promise<StorefrontCatalog> {
  const { data, error } = await client.rpc("get_storefront_catalog");
  if (error) throw new Error(`Unable to load the catalog: ${error.message}`);
  return (data ?? []) as StorefrontCatalog;
}

function displayUnit(item: StorefrontCatalog[number]): string {
  const variant = item.variant_name.trim();
  const unit = item.unit_name.trim();
  if (!variant) return unit;
  if (variant.toLowerCase() === item.product_name.trim().toLowerCase()) return unit;
  if (/^\d+(?:\.\d+)?$/.test(variant) && unit) return `${variant} ${unit}`;
  return variant;
}

/* A customer-visible catalog stays entirely database-backed. Missing fields
   remain absent instead of being filled from a seed or authored demo file. */
export function toStorefrontProducts(catalog: StorefrontCatalog): Product[] {
  return catalog.map((item) => {
    const price = Number(item.price);
    const compareAtRaw =
      item.compare_at_price === null ? undefined : Number(item.compare_at_price);
    const compareAt =
      compareAtRaw !== undefined && compareAtRaw > price
        ? compareAtRaw
        : undefined;

    /* A product with no reviews has no rating at all rather than a zero, so
       nothing renders an empty five-star row as if it were a bad score. */
    const ratingCount = Number(item.rating_count ?? 0);
    const ratingAverage =
      ratingCount > 0 &&
      item.rating_average !== null &&
      item.rating_average !== undefined
        ? Number(item.rating_average)
        : undefined;

    return {
      productId: item.product_id,
      id: item.variant_id,
      name: item.product_name,
      baseUnit: item.unit_name.trim(),
      unit: displayUnit(item),
      price,
      compareAt,
      category: item.category_name ?? "",
      brand: item.brand ?? "",
      stock: Number(item.available),
      sku: item.sku,
      badge: item.is_featured ? "Featured" : undefined,
      glyph: deriveGlyph(item.product_name),
      image: item.image_url ?? undefined,
      description: item.description ?? undefined,
      seoTitle: item.seo_title ?? undefined,
      seoDescription: item.seo_description ?? undefined,
      tags: Array.isArray(item.tags)
        ? item.tags.filter((tag): tag is string => typeof tag === "string")
        : [],
      rating: ratingAverage,
      ratingCount,
    };
  });
}
