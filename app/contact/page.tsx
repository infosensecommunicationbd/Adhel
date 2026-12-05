import type { Metadata } from "next";
import ContactClient from "./contact-client";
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

const TITLE = "Contact";
const PATH = "/contact";
const DESCRIPTION =
  "Reach the Adhel Mart team on WhatsApp or by email about an order, a product, or a bulk purchase. Delivery inside Dhaka, in Bangla or English.";

export const metadata: Metadata = {
  alternates: { canonical: PATH },
  title: TITLE,
  description: DESCRIPTION,
};

export default async function ContactClientPage() {
  /* The catalog is not needed for the page itself; the announcement bar and
     the quick answers print the live delivery figures, so both are loaded the
     same way every other page loads them. */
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
          webPageSchema({ name: TITLE, description: DESCRIPTION, path: PATH, type: "ContactPage" }),
          breadcrumbSchema([
            { name: "Home", path: "/" },
            { name: TITLE, path: PATH },
          ]),
        )}
      />
      <ContactClient catalog={catalog} deliverySettings={deliverySettings} />
    </>
  );
}
