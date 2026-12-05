import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";

/* The portal is one big "use client" component and so cannot declare metadata
   itself. This server layout exists to attach the install manifest to the
   /staff-portal subtree only: the storefront stays an ordinary website, while
   staff get an installable, offline-capable app. */
export const metadata: Metadata = {
  /* Nothing here means anything without a session, so it is kept out of
     the index rather than the crawl: the page stays fetchable so this
     directive is actually read. */
  robots: { index: false, follow: true },
  title: "Staff portal",
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    title: "Adhel Staff",
    statusBarStyle: "black-translucent",
  },
};

export const viewport: Viewport = {
  themeColor: "#d41520",
};

export default function StaffPortalLayout({
  children,
}: {
  children: ReactNode;
}) {
  return children;
}
