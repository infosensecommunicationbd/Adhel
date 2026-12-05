import type { Metadata } from "next";
import DealsClient from "./deals-client";
import {
  loadInitialCatalog,
  loadInitialDeliverySettings,
} from "../storefront-data";
import { selectDeals } from "../data";
import { JsonLd } from "../json-ld";
import {
  breadcrumbSchema,
  collectionPageSchema,
  graph,
  itemListSchema,
  storeSchema,
  websiteSchema,
} from "../../lib/seo/structured-data";

const TITLE = "Deals";
const PATH = "/deals";
const DESCRIPTION =
  "Every price cut in the Adhel Mart catalog, biggest saving first. Live prices, real stock, and cash on delivery or bKash across Dhaka.";

export const metadata: Metadata = {
  alternates: { canonical: PATH },
  title: TITLE,
  description: DESCRIPTION,
};

export default async function DealsClientPage() {
  /* The announcement bar prints the free-delivery threshold on every
     page, so every page has to render it from the shop's own setting
     rather than the compiled-in default. */
  const [catalog, deliverySettings] = await Promise.all([
    loadInitialCatalog(),
    loadInitialDeliverySettings(),
  ]);
  return (
    <>
      {/* Deals are live price cuts, biggest saving first. The list is the same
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
          itemListSchema(selectDeals(catalog)),
        )}
      />
      <DealsClient catalog={catalog} deliverySettings={deliverySettings} />
    </>
  );
}
