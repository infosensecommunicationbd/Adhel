import type { Metadata, Viewport } from "next";
import { Geist } from "next/font/google";
import "./globals.css";
import { SITE_NAME, SITE_ORIGIN } from "../lib/seo/site";
import { SiteLinksProvider } from "./site-links-context";
import { loadInitialSiteLinks } from "./storefront-data";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const SITE_TAGLINE = `${SITE_NAME} — Food & Daily Needs`;
const SITE_DESCRIPTION =
  "Fresh groceries, household essentials, and everyday value from Adhel Mart, delivered across Dhaka.";

/* Static rather than resolved per request. The origin used to be read from the
   request headers, which forced every route in the app to render dynamically
   and, worse, made each hostname serving this build canonicalise to itself —
   the Vercel site and the Cloudflare Worker were competing as duplicates of one
   another. metadataBase fixes both: one canonical origin, no header read. */
/* Storefront pages are cached and rebuilt in the background once a minute.
   They read nothing per visitor on the server (see storefront-data.ts), so
   Vercel can answer most visits from its edge cache instead of rendering and
   querying the database each time. A price, stock or banner change made in
   the portal reaches the first paint within a minute; the browser's own
   refresh, which every page already runs, corrects it sooner. The cart,
   checkout and order placement stay live in the browser and the database. */
export const revalidate = 60;

export const metadata: Metadata = {
  metadataBase: new URL(SITE_ORIGIN),
  title: {
    default: SITE_TAGLINE,
    template: `%s | ${SITE_NAME}`,
  },
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME,
  /* The touch icon is square on a white ground: iOS crops whatever it is
     given to a square, and the bare mark is not. The storefront carries no
     install manifest on purpose; see app/staff-portal/layout.tsx. */
  icons: {
    icon: "/favicon.png",
    shortcut: "/favicon.png",
    apple: "/apple-touch-icon.png",
  },
  /* Large image previews are what put a product's own photograph next to it in
     a search result, which for a grocery listing is most of the click. */
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
      "max-snippet": -1,
      "max-video-preview": -1,
    },
  },
  /* Deliberately carries no title, description or url. Next replaces the
     openGraph block wholesale per level rather than merging it, so a title
     here is inherited verbatim by every page that does not declare its own
     - which meant /products, /deals, /delivery and every category page
     shared as the homepage, under the homepage's name, claiming the
     homepage's URL. Left absent, Next fills og:title and og:description
     from each page's own metadata and omits og:url, so canonical governs. */
  openGraph: {
    siteName: SITE_NAME,
    type: "website",
    locale: "en_US",
    images: [
      {
        url: "/og.jpg",
        width: 1200,
        height: 630,
        alt: "Adhel Mart — Everyday essentials, always ready",
      },
    ],
  },
  /* Same reasoning: with only the card style set, Next derives each card's
     title, description and image from that page's resolved openGraph. */
  twitter: {
    card: "summary_large_image",
  },
};

export const viewport: Viewport = {
  themeColor: "#d41520",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  /* The footer's social links and payment methods, read once per request so
     they are in the first HTML rather than appearing after hydration. */
  const siteLinks = await loadInitialSiteLinks();
  return (
    <html lang="en">
      <body className={`${geistSans.variable} antialiased`}>
        {/* The target is each page's own <main>. An id on a wrapper around the
            whole tree puts focus *above* the header, so the next Tab walks
            straight back into the announcement bar, the brand, the search field
            and the cart — the exact controls the link promises to skip. */}
        <a className="skip-link" href="#main-content">
          Skip to content
        </a>
        <SiteLinksProvider value={siteLinks}>{children}</SiteLinksProvider>
      </body>
    </html>
  );
}
