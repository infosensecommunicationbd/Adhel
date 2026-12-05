import type { Metadata } from "next";
import { notFound } from "next/navigation";
import CategoryClient from "./category-client";
import {
  loadInitialCatalog,
  loadInitialDeliverySettings,
} from "../../storefront-data";
import {
  categoryPath,
  categorySlugOf,
  deriveCategories,
  findCategoryBySlug,
} from "../../data";
import { JsonLd } from "../../json-ld";
import {
  breadcrumbSchema,
  categoryCrumbs,
  collectionPageSchema,
  graph,
  itemListSchema,
  storeSchema,
  websiteSchema,
} from "../../../lib/seo/structured-data";

/* The catalog is the only source of categories, so the title is resolved the
   same way the product route resolves a SKU: read live, fall back to the
   slug's own words when Supabase is unavailable rather than inventing a
   category name — and keep the canonical either way, so a page that could not
   be read still points at itself and not at whatever query it arrived with. */
function fallbackMetadata(slug: string): Metadata {
  let label = slug;
  try {
    label = decodeURIComponent(slug);
  } catch {
    /* A slug that is not valid percent-encoding is shown as typed. */
  }
  label = label.replace(/[-_]+/g, " ").trim();
  const title = label
    ? label.replace(/\b\p{L}/gu, (char) => char.toUpperCase())
    : "Category";
  return {
    title,
    description: `Shop ${title} at Adhel Mart — live prices, real stock, and delivery across Dhaka.`,
    alternates: { canonical: `/category/${slug}` },
  };
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  try {
    const catalog = await loadInitialCatalog();
    const category = findCategoryBySlug(deriveCategories(catalog), slug);
    if (!category) return fallbackMetadata(slug);
    return {
      title: category.name,
      description: `Shop ${category.name} at Adhel Mart — live prices, real stock, and delivery across Dhaka.`,
      /* Built from the category's own name rather than echoing the slug that
         was requested, so the encoded spelling of a Bengali name and the
         readable one settle on a single indexable address. */
      alternates: { canonical: categoryPath(category.name) },
    };
  } catch {
    return fallbackMetadata(slug);
  }
}

export default async function CategoryPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const [catalog, deliverySettings] = await Promise.all([
    loadInitialCatalog(),
    loadInitialDeliverySettings(),
  ]);
  const category = findCategoryBySlug(deriveCategories(catalog), slug);
  /* Same rule as the product route: an aisle that no longer exists answers
     404, but only once the catalog has actually loaded. */
  if (!category && catalog.length) notFound();
  const products = category
    ? catalog.filter((item) => item.category === category.name)
    : [];

  return (
    <>
      {/* A category that could not be resolved describes nothing, so it gets
          no structured data rather than an empty collection. */}
      {category ? (
        <JsonLd
          data={graph(
            collectionPageSchema({
              name: category.name,
              description: `Shop ${category.name} at Adhel Mart — live prices, real stock, and delivery across Dhaka.`,
              path: categoryPath(category.name),
            }),
            breadcrumbSchema(categoryCrumbs(category.name)),
            itemListSchema(products),
            /* collectionPageSchema points isPartOf at the WebSite node, and
               that node in turn names the store as its publisher, so both
               have to be in this document — an @id resolving to nothing is a
               dangling reference, not a link to the homepage. */
            websiteSchema(),
            storeSchema(),
          )}
        />
      ) : null}
      <CategoryClient
        catalog={catalog}
        slug={slug}
        deliverySettings={deliverySettings}
      />
    </>
  );
}

/* Same reasoning as the product pages: each category is prerendered at build
   time and revalidated on the layout's timer; a category created later
   renders on its first visit. */
export async function generateStaticParams() {
  const catalog = await loadInitialCatalog();
  return deriveCategories(catalog).map((category) => ({
    slug: categorySlugOf(category.name),
  }));
}
