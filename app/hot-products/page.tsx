import type { Metadata } from "next";
import HotProductsClient from "./hot-products-client";
import {
  loadInitialCatalog,
  loadInitialDeliverySettings,
} from "../storefront-data";
import { selectHotProducts } from "../data";
import { JsonLd } from "../json-ld";
import {
  breadcrumbSchema,
  collectionPageSchema,
  graph,
  itemListSchema,
  storeSchema,
  websiteSchema,
} from "../../lib/seo/structured-data";

const TITLE = "Hot products";
const PATH = "/hot-products";
const DESCRIPTION =
  "The products the Adhel Mart team is featuring right now — in stock, priced live, and delivered across Dhaka.";

export const metadata: Metadata = {
  alternates: { canonical: PATH },
  title: TITLE,
  description: DESCRIPTION,
};

export default async function HotProductsClientPage() {
  /* The announcement bar prints the free-delivery threshold on every
     page, so every page has to render it from the shop's own setting
     rather than the compiled-in default. */
  const [catalog, deliverySettings] = await Promise.all([
    loadInitialCatalog(),
    loadInitialDeliverySettings(),
  ]);
  return (
    <>
      {/* Hot products are the team's featured picks. The list is the same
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
          itemListSchema(selectHotProducts(catalog)),
        )}
      />
      <HotProductsClient catalog={catalog} deliverySettings={deliverySettings} />
    </>
  );
}
