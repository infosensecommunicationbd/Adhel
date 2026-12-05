import type { MetadataRoute } from "next";
import { loadInitialCatalog } from "./storefront-data";
import { categoryPath, deriveCategories, productPath } from "./data";
import { absoluteUrl } from "../lib/seo/site";

/* The catalog changes whenever staff touch stock, so the sitemap is built per
   request rather than frozen at build time. */
export const dynamic = "force-dynamic";

/* Only the pages a stranger should be able to arrive on. Checkout, the account
   portal, the order confirmation, and the staff portal are deliberately absent:
   they are either private or meaningless without a session, and listing them
   would spend crawl budget on pages that can only answer "sign in".

   Sign-in and sign-up are absent for the same reason, but they stay crawlable
   and carry a noindex instead — a page blocked in robots.txt is a page whose
   noindex Google never gets to read. */
const publicPaths: { path: string; priority: number }[] = [
  { path: "/", priority: 1 },
  { path: "/products", priority: 0.9 },
  { path: "/categories", priority: 0.8 },
  { path: "/deals", priority: 0.8 },
  { path: "/hot-products", priority: 0.7 },
  { path: "/delivery", priority: 0.6 },
  { path: "/about", priority: 0.5 },
  { path: "/contact", priority: 0.5 },
  { path: "/terms", priority: 0.3 },
];

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const entries: MetadataRoute.Sitemap = publicPaths.map((entry) => ({
    url: absoluteUrl(entry.path),
    changeFrequency: "daily",
    priority: entry.priority,
  }));

  /* A catalog read that fails leaves the shop's fixed pages listed and nothing
     invented around them. An empty sitemap would be a worse answer than a short
     one, and a guessed product URL is a 404 handed to a crawler. */
  const catalog = await loadInitialCatalog();
  if (!catalog.length) return entries;

  for (const category of deriveCategories(catalog)) {
    entries.push({
      url: absoluteUrl(categoryPath(category.name)),
      changeFrequency: "daily",
      priority: 0.7,
    });
  }

  for (const product of catalog) {
    entries.push({
      url: absoluteUrl(productPath(product.sku)),
      changeFrequency: "daily",
      priority: 0.6,
    });
  }

  return entries;
}
