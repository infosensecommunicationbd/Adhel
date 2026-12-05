import type { Metadata } from "next";
import Storefront from "./storefront";
import { JsonLd } from "./json-ld";
import {
  graph,
  storeSchema,
  websiteSchema,
} from "../lib/seo/structured-data";
import {
  loadInitialCatalog,
  loadInitialDeliverySettings,
  loadInitialHeroBanner,
  loadInitialHomepageContent,
  loadInitialHomepageSections,
  loadInitialPromoPopup,
} from "./storefront-data";

export const metadata: Metadata = {
  alternates: { canonical: "/" },
  title: "Groceries & Daily Essentials",
  description:
    "Order fresh groceries and daily essentials online from Adhel Mart. Hot deals, clear prices, and delivery across Dhaka.",
};

export default async function Home() {
  /* Independent reads overlap so the first response can include the complete
     live storefront instead of waiting for a second browser round trip. */
  const [
    heroBanner,
    homepageSections,
    homepageContent,
    catalog,
    deliverySettings,
    promo,
  ] = await Promise.all([
    loadInitialHeroBanner(),
    loadInitialHomepageSections(),
    loadInitialHomepageContent(),
    loadInitialCatalog(),
    loadInitialDeliverySettings(),
    loadInitialPromoPopup(),
  ]);
  const { popup: promoPopup, couponOffer } = promo;
  return (
    <>
      {/* Declared on the homepage only. Every other page references these
          two by @id rather than repeating them. */}
      <JsonLd data={graph(storeSchema(), websiteSchema())} />
      <Storefront
        heroBanner={heroBanner}
        homepageSections={homepageSections}
        homepageContent={homepageContent}
        catalog={catalog}
        deliverySettings={deliverySettings}
        promoPopup={promoPopup}
        couponOffer={couponOffer}
      />
    </>
  );
}
