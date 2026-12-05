"use client";

/* Public brand assets are served directly because the deployed image optimizer is unavailable. */
/* eslint-disable @next/next/no-img-element */

import Link from "next/link";
import { useState } from "react";
import { Check, Loader2, Plus, Truck } from "lucide-react";
import { productPath, type Product } from "./data";
import { StarRating } from "./star-rating";
import { useCommerce } from "./commerce-context";
import { formatQuantity, quantityUnitLabel } from "../lib/quantity-units";
import { formatBdt } from "../lib/commerce-totals";

/* The whole card opens the product, but "Add" has to stay a real button, so the
   link is stretched across the card instead of wrapping it. */
export function ProductCard({
  product,
  /* Set on the handful of cards that open above the fold. The rest stay
     lazy: a listing page loads dozens of photographs, and letting the first
     row compete with them for bandwidth is what delays the largest paint. */
  priority = false,
}: {
  product: Product;
  priority?: boolean;
}) {
  const { addToCart, mode } = useCommerce();
  /* A quick swap to a checkmark for a beat after the add succeeds, so a click
     that finished in a blink still reads as having done something. */
  const [justAdded, setJustAdded] = useState(false);
  /* A missing URL or a broken hotlink both land on the same placeholder, so the
     card never shows a cracked icon or an empty box. */
  const [imageFailed, setImageFailed] = useState(false);
  const showPhoto = Boolean(product.image) && !imageFailed;
  const saveAmount =
    product.compareAt && product.compareAt > product.price
      ? product.compareAt - product.price
      : 0;
  const savePercent =
    saveAmount > 0 && product.compareAt
      ? Math.round((saveAmount / product.compareAt) * 100)
      : 0;

  return (
    <article className="product-card">
      <Link className="product-open" href={productPath(product.sku)}>
        <span className="sr-only">View {product.name}</span>
      </Link>
      <div className="product-visual">
        {saveAmount > 0 ? (
          <span
            className="product-discount"
            aria-label={`Save ${formatBdt(saveAmount)}`}
          >
            <strong>
              {savePercent > 0 ? `${savePercent}%` : formatBdt(saveAmount)}
            </strong>
            <small>OFF</small>
          </span>
        ) : product.badge ? (
          <span className="product-badge">{product.badge}</span>
        ) : null}
        {showPhoto ? (
          <img
            className="product-photo"
            src={product.image}
            alt={product.name}
            loading={priority ? "eager" : "lazy"}
            fetchPriority={priority ? "high" : undefined}
            onError={() => setImageFailed(true)}
          />
        ) : (
          <span className="product-photo-coming">Photo coming</span>
        )}
        {product.stock <= 9 && (
          <span
            className={`product-stock ${
              product.stock <= 0 ? "product-stock-out" : ""
            }`}
          >
            {product.stock <= 0
              ? "Out of stock"
              : `Only ${formatQuantity(product.stock)} ${quantityUnitLabel(product.baseUnit)} left`}
          </span>
        )}
      </div>
      <div className="product-body">
        <div className="product-meta">
          {product.category ? (
            <span className="product-category">{product.category}</span>
          ) : null}
          {product.brand ? (
            <span className="product-brand">{product.brand}</span>
          ) : null}
        </div>
        {/* Nothing at all until someone has actually rated it: an empty row of
            stars reads as a bad score rather than as no score. */}
        {product.rating !== undefined ? (
          <div className="product-rating">
            <StarRating
              value={product.rating}
              count={product.ratingCount}
              size={12}
            />
          </div>
        ) : null}
        <h3>{product.name}</h3>
        <p>{product.unit}</p>
        <div className="product-delivery">
          <Truck size={12} aria-hidden="true" />
          <span>Fast delivery</span>
        </div>
        <div className="product-footer">
          <div className="price">
            <strong>{formatBdt(product.price)}</strong>
            {product.compareAt && product.compareAt > product.price ? (
              <del>{formatBdt(product.compareAt)}</del>
            ) : null}
          </div>
          <button
            type="button"
            className={`product-add-button${justAdded ? " is-added" : ""}${
              mode === "checking" ? " is-checking" : ""
            }`}
            onClick={() => {
              void addToCart(product)
                .then(() => {
                  setJustAdded(true);
                  window.setTimeout(() => setJustAdded(false), 900);
                })
                .catch(() => {});
            }}
            disabled={mode !== "live" || product.stock <= 0}
            aria-busy={mode === "checking" || undefined}
            aria-label={
              mode === "checking"
                ? "Connecting to cart"
                : mode === "unavailable"
                ? "Live cart unavailable"
                : product.stock <= 0
                ? `${product.name} is out of stock`
                : `Add ${product.name} to cart`
            }
          >
            {mode === "checking" ? (
              <Loader2 size={18} aria-hidden="true" />
            ) : justAdded ? (
              <Check size={18} />
            ) : (
              <Plus size={18} />
            )}
            {mode === "checking" ? "…" : justAdded ? "Added" : "Add"}
          </button>
        </div>
      </div>
    </article>
  );
}
