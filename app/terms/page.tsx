import type { Metadata } from "next";
import TermsClient from "./terms-client";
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

const TITLE = "Terms & Conditions";
const PATH = "/terms";
const DESCRIPTION =
  "The plain-language terms for shopping at Adhel Mart online: orders, prices, delivery inside Dhaka, payment, returns, and how your details are used.";

export const metadata: Metadata = {
  alternates: { canonical: PATH },
  title: TITLE,
  description: DESCRIPTION,
};

export default async function TermsClientPage() {
  /* The delivery section quotes the live charge and threshold, so the page
     loads the same settings checkout bills from rather than a written figure. */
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
      <TermsClient catalog={catalog} deliverySettings={deliverySettings} />
    </>
  );
}
