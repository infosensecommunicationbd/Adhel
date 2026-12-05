import type { Metadata } from "next";
import ProductsClient from "./products-client";
import {
  loadInitialCatalog,
  loadInitialDeliverySettings,
} from "../storefront-data";
import { JsonLd } from "../json-ld";
import {
  breadcrumbSchema,
  collectionPageSchema,
  graph,
  itemListSchema,
  storeSchema,
  websiteSchema,
} from "../../lib/seo/structured-data";

const TITLE = "All products";
const PATH = "/products";
const DESCRIPTION =
  "Browse every product in stock at Adhel Mart — groceries, household needs, and daily essentials with live prices and delivery across Dhaka.";

export const metadata: Metadata = {
  alternates: { canonical: PATH },
  title: TITLE,
  description: DESCRIPTION,
};

export default async function ProductsClientPage() {
  /* The announcement bar prints the free-delivery threshold on every
     page, so every page has to render it from the shop's own setting
     rather than the compiled-in default. */
  const [catalog, deliverySettings] = await Promise.all([
    loadInitialCatalog(),
    loadInitialDeliverySettings(),
  ]);
  return (
    <>
      {/* Everything in stock, in catalog order. The list is the same
          selection the page renders, from the server-resolved catalog, so a
          search result never names a product the page does not show. */}
      <JsonLd
        data={graph(
          storeSchema(),
          websiteSchema(),
          collectionPageSchema({ name: TITLE, description: DESCRIPTION, path: PATH }),
          breadcrumbSchema([
            { name: "Home", path: "/" },
            { name: TITLE, path: PATH },
          ]),
          itemListSchema(catalog),
        )}
      />
      <ProductsClient catalog={catalog} deliverySettings={deliverySettings} />
    </>
  );
}
