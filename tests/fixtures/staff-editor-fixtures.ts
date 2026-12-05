import type { HeroBannerConfig } from "../../lib/supabase/hero-banner.ts";
import type { HomepageSection } from "../../lib/supabase/homepage-sections.ts";

export const heroBannerFixture: HeroBannerConfig = {
  settings: {
    buttonText: "Shop essentials",
    buttonUrl: "#shop",
    heightDesktop: 560,
    heightTablet: 460,
    heightMobile: 380,
    overlayEnabled: false,
    overlayColor: "#0f0f0f",
    overlayOpacity: 0,
    autoplayEnabled: true,
    autoplayInterval: 6000,
    transitionDuration: 600,
    infiniteLoop: true,
    pauseOnHover: true,
  },
  slides: [
    {
      id: "90000000-0000-0000-0000-000000000002",
      imageUrl: "/banners/aci-pure-promo.png?v=20260730",
      imagePath: null,
      heading: "Good choices for your everyday home",
      description:
        "Trusted food, household, and family essentials, carefully stocked and ready when you need them.",
      textPosition: "left",
      textColor: "dark",
      isActive: true,
    },
    {
      id: "90000000-0000-0000-0000-000000000003",
      imageUrl:
        "https://images.unsplash.com/photo-1542838132-92c53300491e?w=1600&q=80",
      imagePath: null,
      heading: "Fresh picks, delivered across Dhaka",
      description: "Order before 6pm and get it the same evening.",
      textPosition: "center",
      textColor: "light",
      isActive: true,
    },
  ],
};

export const homepageSectionsFixture: HomepageSection[] = [
  {
    id: "a0000000-0000-0000-0000-000000000001",
    title: "Trending this week",
    titleAlignment: "center",
    maxProducts: 8,
    isActive: true,
    products: [
      { variantId: "20000000-0000-4000-8000-00000000000a", sku: "ADM-VEG-ONI" },
      { variantId: "20000000-0000-4000-8000-000000000006", sku: "ADM-SUG-001" },
      { variantId: "20000000-0000-4000-8000-000000000001", sku: "ADM-RIC-M25" },
      { variantId: "20000000-0000-4000-8000-000000000004", sku: "ADM-OIL-S05" },
      { variantId: "20000000-0000-4000-8000-000000000008", sku: "ADM-TEA-P40" },
      { variantId: "20000000-0000-4000-8000-00000000000c", sku: "ADM-ATA-002" },
    ],
  },
];
