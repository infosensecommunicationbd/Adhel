import type { MetadataRoute } from "next";
import { SITE_ORIGIN, absoluteUrl } from "../lib/seo/site";

/* What a crawler is kept out of entirely, as opposed to what it may fetch and
   find a noindex on. Everything here either needs a session, is not HTML, or is
   the staff workspace — none of it is a page a shopper could land on from a
   search result, so there is nothing to lose by refusing the fetch. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: [
        "/staff-portal",
        "/api/",
        "/auth/",
        "/oauth/",
        "/.well-known/",
      ],
    },
    sitemap: absoluteUrl("/sitemap.xml"),
    host: SITE_ORIGIN,
  };
}
