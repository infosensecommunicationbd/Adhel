import type { Metadata } from "next";
import AboutClient from "./about-client";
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

const TITLE = "About";
const PATH = "/about";
const DESCRIPTION =
  "Adhel Mart is an online grocery shop for Dhaka homes: food, fresh items, and daily household needs with live prices, real stock, and delivery to your door.";

export const metadata: Metadata = {
  alternates: { canonical: PATH },
  title: TITLE,
  description: DESCRIPTION,
};

export default async function AboutClientPage() {
  /* The catalog is only used for the live product and category counts on the
     crest; the page itself stands without it, like delivery does. */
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
          webPageSchema({ name: TITLE, description: DESCRIPTION, path: PATH, type: "AboutPage" }),
          breadcrumbSchema([
            { name: "Home", path: "/" },
            { name: TITLE, path: PATH },
          ]),
        )}
      />
      <AboutClient catalog={catalog} deliverySettings={deliverySettings} />
    </>
  );
}
