import type { Metadata } from "next";
import DeliveryClient from "./delivery-client";
import {
  loadInitialCatalog,
  loadInitialDeliverySettings,
} from "../storefront-data";
import { JsonLd } from "../json-ld";
import {
  breadcrumbSchema,
  graph,
  storeSchema,
  webPageSchema,
  websiteSchema,
} from "../../lib/seo/structured-data";

const TITLE = "Delivery";
const PATH = "/delivery";
const DESCRIPTION =
  "How Adhel Mart delivery works: Dhaka coverage, delivery charges, when delivery is free, and cash on delivery when your order arrives.";

/* No figure in the description: the shop can change the charge from the staff
   portal, and a number frozen into page metadata is one search engines would
   keep quoting long after it stopped being true. */
export const metadata: Metadata = {
  alternates: { canonical: PATH },
  title: TITLE,
  description: DESCRIPTION,
};

export default async function DeliveryClientPage() {
  /* The delivery figures on the page come from the shop's own setting. */
  const [catalog, deliverySettings] = await Promise.all([
    loadInitialCatalog(),
    loadInitialDeliverySettings(),
  ]);
  return (
    <>
      <JsonLd
        data={graph(
          storeSchema(),
          websiteSchema(),
          webPageSchema({ name: TITLE, description: DESCRIPTION, path: PATH }),
          breadcrumbSchema([
            { name: "Home", path: "/" },
            { name: TITLE, path: PATH },
          ]),
        )}
      />
      <DeliveryClient catalog={catalog} deliverySettings={deliverySettings} />
    </>
  );
}
