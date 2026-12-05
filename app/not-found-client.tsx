"use client";

import Link from "next/link";
import { LayoutGrid, PackageSearch, ShoppingBag, Tag, Truck } from "lucide-react";
import { StorePage } from "./store-page";
import type { Product } from "./data";

/* A mistyped address, a stale link, or a product page that was taken down all
   land here. Without this file Next serves its own bare "Not Found" body: no
   header, no way back into the shop, and nothing that looks like Adhel Mart.
   requiresCatalog is false for the same reason the delivery page sets it — the
   shopper needs the way out even when the live catalog cannot be read. */
export default function NotFoundClient({ catalog }: { catalog: Product[] }) {
  return (
    <StorePage catalog={catalog} requiresCatalog={false} ownsSearch={false}>
      {() => (
        <main id="main-content" tabIndex={-1} className="pdp-missing">
          <span>
            <PackageSearch size={30} />
          </span>
          <h1>This page is not part of the shop</h1>
          <p>
            The address you followed does not match anything at Adhel Mart. It
            may have been renamed, or the item may no longer be listed.
          </p>
          <Link className="button button-primary" href="/">
            Back to the shop
          </Link>
          <nav className="not-found-links" aria-label="Popular pages">
            <Link href="/products">
              <ShoppingBag size={14} aria-hidden="true" /> All products
            </Link>
            <Link href="/categories">
              <LayoutGrid size={14} aria-hidden="true" /> Categories
            </Link>
            <Link href="/deals">
              <Tag size={14} aria-hidden="true" /> Deals
            </Link>
            <Link href="/delivery">
              <Truck size={14} aria-hidden="true" /> Delivery
            </Link>
          </nav>
        </main>
      )}
    </StorePage>
  );
}
