/* Structured data for the storefront.

   Every value below is lifted from the live catalog row or from the shop rules
   the assistant already answers from, never authored here. That matters more
   in JSON-LD than anywhere else on the site: a price or a stock state in this
   block is what Google prints in the search result, so an invented one is a lie
   told at the widest possible reach, and a wrong one earns a manual penalty.

   Anything the database cannot answer is left out of the object entirely — an
   omitted field costs a rich-result feature, a guessed one costs trust. */

import { STORE_CONTACT } from "../chat/store-knowledge";
import { categoryPath, productPath, type Product } from "../../app/data";
import { SITE_NAME, SITE_ORIGIN, absoluteUrl } from "./site";

export type JsonLdNode = Record<string, unknown>;

const STORE_ID = `${SITE_ORIGIN}/#store`;
const WEBSITE_ID = `${SITE_ORIGIN}/#website`;

const STORE_DESCRIPTION =
  "Adhel Mart is an online grocery shop delivering food, fresh items, and daily household needs across Dhaka.";

/* The shop itself. OnlineStore rather than GroceryStore or LocalBusiness
   because there is no counter to walk into: those types are read as a place and
   want a street address, which this shop does not have to give. */
export function storeSchema(): JsonLdNode {
  return {
    "@type": "OnlineStore",
    "@id": STORE_ID,
    name: SITE_NAME,
    url: SITE_ORIGIN,
    description: STORE_DESCRIPTION,
    logo: absoluteUrl("/adhel-logo.png"),
    image: absoluteUrl("/og.jpg"),
    email: STORE_CONTACT.email,
    telephone: STORE_CONTACT.whatsapp,
    currenciesAccepted: "BDT",
    areaServed: {
      "@type": "City",
      name: "Dhaka",
      /* containedInPlace, not addressCountry: the latter belongs to
         PostalAddress and is discarded on a Place, which quietly threw away
         the only country signal in the graph. */
      containedInPlace: { "@type": "Country", name: "Bangladesh" },
    },
    contactPoint: {
      "@type": "ContactPoint",
      contactType: "customer support",
      email: STORE_CONTACT.email,
      telephone: STORE_CONTACT.whatsapp,
      areaServed: "BD",
      availableLanguage: ["en", "bn"],
    },
    sameAs: [STORE_CONTACT.whatsappLink],
  };
}

/* The site search box in a search result. /products is the page that reads ?q=,
   so that is the address the action has to name. */
export function websiteSchema(): JsonLdNode {
  return {
    "@type": "WebSite",
    "@id": WEBSITE_ID,
    url: SITE_ORIGIN,
    name: SITE_NAME,
    description: STORE_DESCRIPTION,
    inLanguage: "en",
    publisher: { "@id": STORE_ID },
    potentialAction: {
      "@type": "SearchAction",
      target: {
        "@type": "EntryPoint",
        urlTemplate: `${SITE_ORIGIN}/products?q={search_term_string}`,
      },
      "query-input": "required name=search_term_string",
    },
  };
}

export type Crumb = { name: string; path: string };

export function breadcrumbSchema(crumbs: readonly Crumb[]): JsonLdNode {
  return {
    "@type": "BreadcrumbList",
    itemListElement: crumbs.map((crumb, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: crumb.name,
      item: absoluteUrl(crumb.path),
    })),
  };
}

/* A shopper rates the product, not the pack, so a rating only belongs here when
   at least one review exists — an aggregateRating with a count of zero is a
   structured-data error, and inventing "5" from no reviews is worse. */
function ratingOf(product: Product): JsonLdNode | undefined {
  if (product.rating === undefined || product.ratingCount <= 0) return undefined;
  return {
    "@type": "AggregateRating",
    ratingValue: product.rating,
    ratingCount: product.ratingCount,
    bestRating: 5,
    worstRating: 1,
  };
}

/* The description falls back to a sentence assembled from the row's own fields
   rather than to marketing copy, so it stays as true as the record it came
   from even before the shop writes an overview. */
function descriptionOf(product: Product): string {
  const written = product.description?.trim();
  if (written) return written;
  const brand = product.brand?.trim();
  return brand
    ? `${product.name} (${product.unit}) by ${brand}, delivered across Dhaka by ${SITE_NAME}.`
    : `${product.name} (${product.unit}), delivered across Dhaka by ${SITE_NAME}.`;
}

export function productSchema(product: Product): JsonLdNode {
  const url = absoluteUrl(productPath(product.sku));
  const rating = ratingOf(product);
  const brand = product.brand?.trim();

  const node: JsonLdNode = {
    "@type": "Product",
    "@id": `${url}#product`,
    name: product.name,
    sku: product.sku,
    url,
    description: descriptionOf(product),
    offers: {
      "@type": "Offer",
      url,
      price: product.price,
      priceCurrency: "BDT",
      /* Stock is read live from the shop's own inventory, so this is the same
         number the Add button is enforcing on the page. */
      availability:
        product.stock > 0
          ? "https://schema.org/InStock"
          : "https://schema.org/OutOfStock",
      itemCondition: "https://schema.org/NewCondition",
      seller: { "@id": STORE_ID },
    },
  };

  if (product.image) node.image = absoluteUrl(product.image);
  if (brand) node.brand = { "@type": "Brand", name: brand };
  if (product.category) node.category = product.category;
  if (product.tags?.length) node.keywords = product.tags.join(", ");
  if (rating) node.aggregateRating = rating;
  return node;
}

/* A category or listing page: what it is, and the products on it in the order a
   shopper sees them. The list carries names and addresses only — a price
   repeated here could fall out of step with the product page's own offer. */
export function itemListSchema(
  products: readonly Product[],
  limit = 30,
): JsonLdNode {
  /* The count has to describe the list that is actually here. Reporting the
     full category size beside a truncated itemListElement is a contradiction
     inside one node, and the shorter list is the honest half. */
  const listed = products.slice(0, limit);
  return {
    "@type": "ItemList",
    numberOfItems: listed.length,
    itemListElement: listed.map((product, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: product.name,
      url: absoluteUrl(productPath(product.sku)),
    })),
  };
}

export function collectionPageSchema({
  name,
  description,
  path,
}: {
  name: string;
  description: string;
  path: string;
}): JsonLdNode {
  return {
    "@type": "CollectionPage",
    "@id": `${absoluteUrl(path)}#page`,
    name,
    description,
    url: absoluteUrl(path),
    isPartOf: { "@id": WEBSITE_ID },
  };
}

/* A fixed page of the shop — about, contact, delivery, terms. The type lets
   a search engine file the contact page as one and the about page as one;
   anything else is a plain WebPage. */
export function webPageSchema({
  name,
  description,
  path,
  type = "WebPage",
}: {
  name: string;
  description: string;
  path: string;
  type?: "WebPage" | "AboutPage" | "ContactPage";
}): JsonLdNode {
  return {
    "@type": type,
    "@id": `${absoluteUrl(path)}#page`,
    name,
    description,
    url: absoluteUrl(path),
    inLanguage: "en",
    isPartOf: { "@id": WEBSITE_ID },
    about: { "@id": STORE_ID },
  };
}

/* The category index: every aisle the catalog derives, as links, so the
   category pages are reachable from one indexed list as well as the menu. */
export function categoryListSchema(
  categories: readonly { name: string }[],
): JsonLdNode {
  return {
    "@type": "ItemList",
    numberOfItems: categories.length,
    itemListElement: categories.map((category, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: category.name,
      url: absoluteUrl(categoryPath(category.name)),
    })),
  };
}

export function categoryCrumbs(categoryName: string): Crumb[] {
  return [
    { name: "Home", path: "/" },
    { name: "Categories", path: "/categories" },
    { name: categoryName, path: categoryPath(categoryName) },
  ];
}

/* One @graph per page rather than a script per node, so the store, the site,
   and the page's own entity can reference each other by @id instead of being
   repeated in full. */
export function graph(...nodes: (JsonLdNode | undefined)[]): JsonLdNode {
  return {
    "@context": "https://schema.org",
    "@graph": nodes.filter((node): node is JsonLdNode => Boolean(node)),
  };
}
