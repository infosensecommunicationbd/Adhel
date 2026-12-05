import type { Metadata } from "next";
import CategoriesClient from "./categories-client";
import {
  loadInitialCatalog,
  loadInitialDeliverySettings,
} from "../storefront-data";
import { deriveCategories } from "../data";
import { JsonLd } from "../json-ld";
import {
  breadcrumbSchema,
  categoryListSchema,
  collectionPageSchema,
  graph,
  storeSchema,
  websiteSchema,
} from "../../lib/seo/structured-data";

const TITLE = "Categories";
const PATH = "/categories";
const DESCRIPTION =
  "Shop Adhel Mart by category — every aisle stocked in the live catalog, with prices and availability updated by the store team.";

export const metadata: Metadata = {
  alternates: { canonical: PATH },
  title: TITLE,
  description: DESCRIPTION,
};

export default async function CategoriesPage() {
  /* The announcement bar prints the free-delivery threshold on every
     page, so every page has to render it from the shop's own setting
     rather than the compiled-in default. */
  const [catalog, deliverySettings] = await Promise.all([
    loadInitialCatalog(),
    loadInitialDeliverySettings(),
  ]);
  return (
    <>
      {/* The aisle list is derived from the same catalog the cards render,
          so every category named here is a page that answers. */}
      <JsonLd
        data={graph(
          storeSchema(),
          websiteSchema(),
          collectionPageSchema({ name: TITLE, description: DESCRIPTION, path: PATH }),
          breadcrumbSchema([
            { name: "Home", path: "/" },
            { name: TITLE, path: PATH },
          ]),
          categoryListSchema(deriveCategories(catalog)),
        )}
      />
      <CategoriesClient catalog={catalog} deliverySettings={deliverySettings} />
    </>
  );
}
