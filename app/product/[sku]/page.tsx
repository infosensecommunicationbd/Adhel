import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  categoryPath,
  findProductBySku,
  productPath,
  type Product,
} from "../../data";
import {
  loadInitialCatalog,
  loadInitialDeliverySettings,
} from "../../storefront-data";
import ProductDetail from "./product-detail";
import { JsonLd } from "../../json-ld";
import {
  breadcrumbSchema,
  graph,
  productSchema,
  storeSchema,
} from "../../../lib/seo/structured-data";
import { formatBdt } from "../../../lib/commerce-totals";

type ProductRoute = { params: Promise<{ sku: string }> };

/* loadInitialCatalog is request-cached, so resolving the product for the title
   here and again for the page body below is one catalog read, not two. */
async function resolveProduct(sku: string): Promise<Product | undefined> {
  return findProductBySku(await loadInitialCatalog(), sku);
}

export async function generateMetadata({
  params,
}: ProductRoute): Promise<Metadata> {
  const { sku } = await params;
  /* Already percent-decoded by the router. Decoding a second time turns a SKU
     containing "%" into a URIError, and there is no try/catch around this one,
     so it takes the whole metadata pass down with it. */
  const product = await resolveProduct(sku);

  if (!product) {
    return {
      title: "Product",
      description: "Groceries and daily essentials from Adhel Mart.",
      /* Still canonical to itself: an unresolved SKU is a page that exists and
         may resolve again once the catalog is readable, so it must not be left
         pointing at whatever query string it was reached with. */
      alternates: { canonical: productPath(sku) },
    };
  }

  /* The listing assistant's search title and description win when the shop
     has written them; the assembled sentence is the fallback, as before. */
  const rawTitle =
    product.seoTitle?.trim() || `${product.name} — ${product.unit}`;
  /* Listing SEO titles sometimes already end with the shop name; the root
     metadata template appends " | Adhel Mart" again, so strip a trailing shop
     suffix here to avoid "… | Adhel Mart | Adhel Mart". */
  const title = rawTitle
    .replace(/\s*[|–—-]\s*Adhel Mart\s*$/i, "")
    .trim() || rawTitle;
  /* Not every row has a brand, and interpolating an empty one printed
     "… by  at ৳74" straight into the search result. The clause is dropped
     rather than filled with a placeholder. */
  const brand = product.brand?.trim();
  const description =
    product.seoDescription?.trim() ||
    (brand
    ? `${product.name} (${product.unit}) by ${brand} at ${formatBdt(product.price)}. Delivered across Dhaka by Adhel Mart.`
    : `${product.name} (${product.unit}) at ${formatBdt(product.price)}. Delivered across Dhaka by Adhel Mart.`);

  return {
    title,
    description,
    keywords: product.tags?.length ? product.tags : undefined,
    /* The catalog's own SKU rather than the one in the address, so the casing a
       shopper or a link happened to use resolves to one indexable page. */
    alternates: { canonical: productPath(product.sku) },
    openGraph: {
      title,
      description,
      type: "website",
      url: productPath(product.sku),
      images: product.image
        ? [{ url: product.image, alt: product.name }]
        : undefined,
    },
  };
}

export default async function ProductPage({ params }: ProductRoute) {
  const { sku } = await params;
  const [catalog, deliverySettings] = await Promise.all([
    loadInitialCatalog(),
    loadInitialDeliverySettings(),
  ]);
  const product = findProductBySku(catalog, sku);
  /* A SKU that is not in the catalog has to answer 404, or an archived product
     keeps returning 200 with a "no longer listed" body and stays indexed as a
     live page. Only once the catalog has actually loaded, though — it comes
     back empty when Supabase is unreachable, and 404ing every product over a
     transient outage would be far worse than one stale page. */
  if (!product && catalog.length) notFound();

  return (
    <>
      {/* Emitted from the server-resolved row, so the price and stock state a
          search result quotes are the ones the page itself is rendering. A
          product that could not be read gets no block at all rather than an
          empty one. */}
      {product ? (
        <JsonLd
          data={graph(
            storeSchema(),
            productSchema(product),
            breadcrumbSchema([
              { name: "Home", path: "/" },
              ...(product.category
                ? [
                    {
                      name: product.category,
                      path: categoryPath(product.category),
                    },
                  ]
                : []),
              { name: product.name, path: productPath(product.sku) },
            ]),
          )}
        />
      ) : null}
      <ProductDetail
        sku={sku}
        catalog={catalog}
        deliverySettings={deliverySettings}
      />
    </>
  );
}

/* Every product is prerendered at build time, so the first visit after a
   deploy is already a cache hit rather than a render. A SKU added after the
   build still resolves: dynamic params stay on, it renders on its first visit
   and is cached on the same one-minute timer as the rest. */
export async function generateStaticParams() {
  const catalog = await loadInitialCatalog();
  return catalog.map((product) => ({ sku: product.sku }));
}
