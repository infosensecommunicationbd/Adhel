"use client";

/* Public brand assets are served directly because the deployed image optimizer is unavailable. */
/* eslint-disable @next/next/no-img-element */

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Banknote,
  Check,
  ChevronRight,
  Copy,
  MapPin,
  MessageCircle,
  Package,
  PackageCheck,
  Share2,
  ShieldCheck,
  Loader2,
  ShoppingBag,
  Store,
  Truck,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { CommerceProvider, useCommerce } from "../../commerce-context";
import { ProductCard } from "../../product-card";
import { ProductReviews } from "./product-reviews";
import tagStyles from "./product-tags.module.css";
import { QuantityUnitControl } from "../../quantity-unit-control";
import { StoreShell, useStoreChrome } from "../../site-chrome";
import { categoryPath, findProductBySku, type Product } from "../../data";
import {
  clampStoredQuantity,
  compatibleQuantityUnits,
  formatQuantity,
  quantityUnitLabel,
} from "../../../lib/quantity-units";
import {
  formatBdt,
  type DeliverySettings,
} from "../../../lib/commerce-totals";

export default function ProductDetail({
  sku,
  catalog,
  deliverySettings,
}: {
  sku: string;
  catalog: Product[];
  deliverySettings: DeliverySettings;
}) {
  return (
    <CommerceProvider
      initialCatalog={catalog}
      initialDeliverySettings={deliverySettings}
    >
      <StoreShell>
        {/* Keying on the SKU resets quantity and tab when the shopper moves
            from one product to the next. */}
        <ProductMain key={sku} sku={sku} />
      </StoreShell>
    </CommerceProvider>
  );
}

/* "25 KG" priced at ৳1,850 is easier to compare as ৳74 per kg. Packs that are
   already a single unit say nothing useful, so they return null. */
const unitLabels: Record<string, string> = {
  kg: "kg",
  g: "g",
  gm: "g",
  gram: "g",
  grams: "g",
  l: "litre",
  ltr: "litre",
  liter: "litre",
  litre: "litre",
  ml: "ml",
  pc: "piece",
  pcs: "piece",
  piece: "piece",
  pieces: "piece",
  pack: "pack",
};

function unitPrice(price: number, unit: string): string | null {
  const match = /^\s*([\d.]+)\s*([a-zA-Z]+)/.exec(unit);
  if (!match) return null;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount) || amount <= 1) return null;
  const label = unitLabels[match[2].toLowerCase()] ?? match[2].toLowerCase();
  const each = price / amount;
  const formatted = each.toLocaleString(undefined, {
    maximumFractionDigits: each < 10 ? 2 : 0,
  });
  return `৳${formatted} per ${label}`;
}

/* Shop copy is optional in the catalog, so an item without it still gets an
   accurate summary built from what the record actually states. */
function describe(product: Product): string {
  return product.description?.trim() ?? "";
}

function ProductMain({ sku }: { sku: string }) {
  const router = useRouter();
  const { openCart } = useStoreChrome();
  const {
    catalog,
    cart,
    mode,
    error,
    retryConnection,
    setCartQuantity,
    deliverySettings,
  } = useCommerce();

  const [quantity, setQuantity] = useState(1);
  const [tab, setTab] = useState<"overview" | "specs">("overview");
  const [added, setAdded] = useState(false);
  const [copied, setCopied] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const [origin, setOrigin] = useState("50% 50%");

  const product = useMemo(
    () => findProductBySku(catalog, sku),
    [catalog, sku],
  );
  const showPhoto = Boolean(product?.image) && !imageFailed;

  const line = cart.find((item) => item.sku === product?.sku);
  const inCart = line?.quantity ?? 0;
  const remaining = product ? Math.max(0, product.stock - inCart) : 0;

  const related = useMemo(() => {
    if (!product) return [];
    if (!product.category) return [];
    return catalog
      .filter(
        (item) => item.category === product.category && item.sku !== product.sku,
      )
      .slice(0, 4);
  }, [catalog, product]);

  useEffect(() => {
    if (!added) return;
    const timer = window.setTimeout(() => setAdded(false), 2400);
    return () => window.clearTimeout(timer);
  }, [added]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  if (!product) {
    if (mode === "checking") return (
      <main id="main-content" tabIndex={-1} className="pdp-loading">
        <img src="/adhel-mark.png" width={64} height={64} alt="" />
        <p>Loading this product…</p>
      </main>
    );
    if (mode === "unavailable") return (
      <main id="main-content" tabIndex={-1} className="pdp-missing" role="alert">
        <span><Package size={30} /></span>
        <h1>This product cannot be checked right now</h1>
        <p>{error ?? "Live product data is unavailable."}</p>
        <button className="button button-primary" type="button" onClick={() => void retryConnection()}>
          Try again
        </button>
      </main>
    );
    return (
      <main id="main-content" tabIndex={-1} className="pdp-missing">
        <span>
          <Package size={30} />
        </span>
        <h1>This product is no longer listed</h1>
        <p>
          The item with SKU <code>{sku}</code> is not in the catalog right now.
        </p>
        <Link className="button button-primary" href="/#shop">
          Browse the shop
        </Link>
      </main>
    );
  }

  const saving =
    product.compareAt && product.compareAt > product.price
      ? product.compareAt - product.price
      : 0;
  const savingPercent = saving
    ? Math.round((saving / (product.compareAt as number)) * 100)
    : 0;
  const baseUnitLabel = quantityUnitLabel(product.baseUnit);
  const supportsUnitConversion = compatibleQuantityUnits(product.baseUnit).length > 1;
  const perUnit = supportsUnitConversion
    ? null
    : unitPrice(product.price, product.unit);
  const soldOut = product.stock <= 0;
  const purchaseQuantity = remaining > 0
    ? clampStoredQuantity(quantity, remaining)
    : 0;

  const addToBasket = async () => {
    if (soldOut || remaining <= 0) return false;
    await setCartQuantity(product, inCart + purchaseQuantity);
    setAdded(true);
    return true;
  };

  const buyNow = async () => {
    if (inCart <= 0 && !(await addToBasket())) return;
    if (inCart > 0 && remaining > 0) {
      await setCartQuantity(product, inCart + purchaseQuantity);
    }
    router.push("/checkout");
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  /* The share target is built on click: the page is server-rendered, so the
     address is only known in the browser. */
  const share = (target: "facebook" | "whatsapp") => {
    const url = encodeURIComponent(window.location.href);
    const text = encodeURIComponent(
      `${product.name} — ${formatBdt(product.price)} at Adhel Mart`,
    );
    const destination =
      target === "facebook"
        ? `https://www.facebook.com/sharer/sharer.php?u=${url}`
        : `https://wa.me/?text=${text}%20${url}`;
    window.open(destination, "_blank", "noopener,noreferrer");
  };

  const specs: Array<[string, string]> = [
    ["Product", product.name],
    ["Brand", product.brand],
    ["Category", product.category],
    ["Pack size", product.unit],
    ["SKU", product.sku],
    ["Price", formatBdt(product.price)],
    ...(perUnit ? ([["Unit price", perUnit]] as Array<[string, string]>) : []),
    [
      "Availability",
      soldOut
        ? "Out of stock"
        : product.stock <= 9
          ? `Low stock — ${formatQuantity(product.stock)} ${baseUnitLabel} left`
          : "In stock",
    ],
  ];

  /* The first word of the name doubles as a search chip, but not when the
     brand or category beside it already carries that word: "Lay's" next to
     the brand Lay's, "Kazi" next to Kazi Farms Kitchen. */
  const firstWord = product.name.split(" ")[0];
  const firstWordKey = firstWord.toLowerCase();
  const firstWordTag = [product.brand, product.category].some((value) =>
    value
      ?.toLowerCase()
      .split(" ")
      .includes(firstWordKey),
  )
    ? null
    : firstWord;

  return (
    <main id="main-content" tabIndex={-1} className="pdp">
      <div className="container">
        <nav className="pdp-breadcrumb" aria-label="Breadcrumb">
          <Link href="/">Home</Link>
          <ChevronRight size={14} aria-hidden="true" />
          {product.category ? (
            <>
              {/* The same destination the category tiles use: the full catalogue
                  filtered to this category, not the homepage's shorter grid. */}
              <Link href={categoryPath(product.category)}>
                {product.category}
              </Link>
              <ChevronRight size={14} aria-hidden="true" />
            </>
          ) : null}
          <span aria-current="page">{product.name}</span>
        </nav>

        <div className="pdp-layout">
          <section className="pdp-gallery" aria-label="Product image">
            <div
              className={`pdp-stage ${showPhoto && zoomed ? "pdp-stage-zoomed" : ""}`}
              onMouseMove={(event) => {
                if (!showPhoto) return;
                const box = event.currentTarget.getBoundingClientRect();
                const x = ((event.clientX - box.left) / box.width) * 100;
                const y = ((event.clientY - box.top) / box.height) * 100;
                setOrigin(`${x}% ${y}%`);
              }}
              onMouseEnter={() => {
                if (showPhoto) setZoomed(true);
              }}
              onMouseLeave={() => setZoomed(false)}
            >
              {saving > 0 && (
                <span className="pdp-save-flag">
                  <strong>{formatBdt(saving)}</strong>
                  <small>OFF</small>
                </span>
              )}
              {showPhoto ? (
                <img
                  src={product.image}
                  alt={product.name}
                  style={{ transformOrigin: origin }}
                  onError={() => setImageFailed(true)}
                />
              ) : (
                <span className="product-photo-coming product-photo-coming-lg">
                  Photo coming
                </span>
              )}
            </div>
            {/* One image per catalog record today; the strip is here so extra
                shots slot in without a layout change. */}
            {showPhoto ? (
              <div className="pdp-thumbs">
                <span className="pdp-thumb pdp-thumb-active">
                  <img src={product.image} alt="" loading="lazy" />
                </span>
                <span className="pdp-thumb-hint">Hover the image to zoom</span>
              </div>
            ) : null}
          </section>

          <section className="pdp-info">
            <div className="pdp-title-row">
              {product.category ? <span className="product-category">{product.category}</span> : null}
              {product.badge && <span className="pdp-badge">{product.badge}</span>}
            </div>
            <h1>{product.name}</h1>

            <div className="pdp-subline">
              {product.brand ? (
                <span><Store size={15} aria-hidden="true" /> {product.brand}</span>
              ) : null}
              <span>
                <Package size={15} aria-hidden="true" /> {product.unit}
              </span>
            </div>

            <div className="pdp-price-block">
              <strong>{formatBdt(product.price)}</strong>
              {product.compareAt && product.compareAt > product.price && (
                <del>{formatBdt(product.compareAt)}</del>
              )}
              {saving > 0 && (
                <span className="pdp-save-pill">
                  Save {formatBdt(saving)} ({savingPercent}%)
                </span>
              )}
            </div>
            <p className="pdp-unit-price">
              {perUnit ? `${perUnit} · ` : ""}
              Price per {supportsUnitConversion
                ? baseUnitLabel
                : product.unit.toLowerCase()}
            </p>

            {describe(product) ? <p className="pdp-summary">{describe(product)}</p> : null}

            <div className="pdp-buy">
              <QuantityUnitControl
                className="pdp-quantity"
                value={purchaseQuantity}
                stock={remaining}
                baseUnit={product.baseUnit}
                label={product.name}
                allowZero={false}
                disabled={mode !== "live" || soldOut || remaining <= 0}
                onChange={setQuantity}
              />

              <button
                type="button"
                className={`pdp-add${mode === "checking" ? " is-checking" : ""}`}
                aria-busy={mode === "checking" || undefined}
                aria-label={
                  mode === "checking"
                    ? "Connecting to basket"
                    : mode === "unavailable"
                      ? "Live cart unavailable"
                      : undefined
                }
                onClick={() => void addToBasket().catch(() => {})}
                /* updateCart refuses every write while the basket is not
                   live, and the rejection is swallowed — without this the
                   button looks ready and simply does nothing. ProductCard
                   already guards on mode; this page is the one that did not. */
                disabled={mode !== "live" || soldOut || remaining <= 0}
              >
                {mode === "checking" ? (
                  <>
                    <Loader2 size={18} aria-hidden="true" /> Connecting…
                  </>
                ) : added ? (
                  <>
                    <Check size={18} /> Added to bag
                  </>
                ) : (
                  <>
                    <ShoppingBag size={18} />
                    {soldOut
                      ? "Out of stock"
                      : remaining <= 0
                        ? "All stock in your cart"
                        : `Add to bag · ${formatBdt(product.price * purchaseQuantity)}`}
                  </>
                )}
              </button>

              <button
                type="button"
                className="pdp-buy-now"
                onClick={() => void buyNow().catch(() => {})}
                disabled={mode !== "live" || (soldOut && inCart <= 0)}
              >
                Buy now
              </button>
            </div>

            {/* Checking shows on the Add button itself. Only keep a note when
                the basket truly cannot connect. */}
            {mode === "unavailable" ? (
              <p className="pdp-mode-note" role="status">
                {error ?? "The live cart is unavailable right now."}
              </p>
            ) : null}

            {inCart > 0 && (
              <p className="pdp-in-cart">
                <PackageCheck size={16} aria-hidden="true" />
                {formatQuantity(inCart)} {baseUnitLabel} in your basket ·{" "}
                <button type="button" onClick={openCart}>
                  View basket
                </button>
              </p>
            )}

            <div className="pdp-tags">
              <span>Tags</span>
              {product.category ? (
                <Link href={categoryPath(product.category)}>
                  {product.category}
                </Link>
              ) : null}
              {product.brand ? (
                <Link href={`/?q=${encodeURIComponent(product.brand)}#shop`}>
                  {product.brand}
                </Link>
              ) : null}
              {firstWordTag ? (
                <Link href={`/?q=${encodeURIComponent(firstWordTag)}#shop`}>
                  {firstWordTag}
                </Link>
              ) : null}
            </div>
          </section>

          <aside className="pdp-rail" aria-label="Purchase details">
            <div className="pdp-rail-card">
              <div className="pdp-rail-head">
                <code>SKU: {product.sku}</code>
                <span
                  className={`pdp-stock ${
                    soldOut
                      ? "pdp-stock-out"
                      : product.stock <= 9
                        ? "pdp-stock-low"
                        : ""
                  }`}
                >
                  <Check size={13} aria-hidden="true" />
                  {soldOut
                    ? "Out of stock"
                    : product.stock <= 9
                      ? `Only ${formatQuantity(product.stock)} ${baseUnitLabel} left`
                      : "In stock"}
                </span>
              </div>

              <div className="pdp-share">
                <button
                  type="button"
                  onClick={() => share("facebook")}
                  aria-label="Share on Facebook"
                >
                  <Share2 size={15} />
                </button>
                <button
                  type="button"
                  onClick={() => share("whatsapp")}
                  aria-label="Share on WhatsApp"
                >
                  <MessageCircle size={15} />
                </button>
                <button
                  type="button"
                  onClick={copyLink}
                  aria-label="Copy product link"
                >
                  {copied ? <Check size={15} /> : <Copy size={15} />}
                </button>
                {copied && <small>Link copied</small>}
              </div>

              <ul className="pdp-facts">
                <li>
                  <Truck size={16} aria-hidden="true" />
                  <span>
                    <strong>Delivery within Dhaka</strong>
                    Dhaka is confirmed during checkout
                  </span>
                </li>
                <li>
                  <MapPin size={16} aria-hidden="true" />
                  <span>
                    {soldOut ? (
                      <>
                        <strong>Delivery within Dhaka</strong>
                        Available again when this item is back in stock
                      </>
                    ) : deliverySettings.freeDeliveryEnabled ? (
                      <>
                        <strong>
                          Free delivery on{" "}
                          {formatBdt(deliverySettings.freeDeliveryThreshold)} or more
                        </strong>
                        Otherwise the delivery fee is{" "}
                        {formatBdt(deliverySettings.deliveryFee)}
                      </>
                    ) : (
                      <>
                        <strong>
                          Delivery {formatBdt(deliverySettings.deliveryFee)} per order
                        </strong>
                        Shown before you place the order
                      </>
                    )}
                  </span>
                </li>
                <li>
                  <ShieldCheck size={16} aria-hidden="true" />
                  <span>
                    <strong>Live price and availability</strong>
                    Refreshed before your order is placed
                  </span>
                </li>
                {!soldOut ? (
                  <li>
                    <ShieldCheck size={16} aria-hidden="true" />
                    <span>
                      <strong>Stock reserved at checkout</strong>
                      No overselling on confirmed orders
                    </span>
                  </li>
                ) : null}
              </ul>

              <div className="pdp-payments">
                <span>Payment on this order</span>
                <div>
                  <em>
                    <Banknote size={15} aria-hidden="true" /> Cash on delivery
                  </em>
                  <em>bKash</em>
                </div>
              </div>
            </div>
          </aside>
        </div>

        <section className="pdp-tabs" aria-label="Product information">
          <div className="pdp-tab-row" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "overview"}
              className={tab === "overview" ? "pdp-tab-active" : ""}
              onClick={() => setTab("overview")}
            >
              Overview
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "specs"}
              className={tab === "specs" ? "pdp-tab-active" : ""}
              onClick={() => setTab("specs")}
            >
              Specifications
            </button>
          </div>

          {tab === "overview" && (
            <div className="pdp-panel">
              <h2>{product.name}</h2>
              {describe(product) ? <p>{describe(product)}</p> : null}
              <ul className="pdp-highlights">
                <li>
                  <Check size={15} /> {product.unit} pack
                </li>
                {product.brand ? (
                  <li><Check size={15} /> Brand: {product.brand}</li>
                ) : null}
                {perUnit && (
                  <li>
                    <Check size={15} /> Works out to {perUnit}
                  </li>
                )}
                {!soldOut ? (
                  <li>
                    <Check size={15} />{" "}
                    {deliverySettings.freeDeliveryEnabled ? (
                      <>
                        Free delivery on orders of{" "}
                        {formatBdt(deliverySettings.freeDeliveryThreshold)} or more
                      </>
                    ) : (
                      <>
                        Delivered inside Dhaka for{" "}
                        {formatBdt(deliverySettings.deliveryFee)} per order
                      </>
                    )}
                  </li>
                ) : null}
              </ul>
              {/* Each tag links into the shop's own search, so the words the
                  listing was written to be found by are real anchors on the
                  page rather than hidden metadata. */}
              {product.tags?.length ? (
                <div className={tagStyles.tags}>
                  <span className={tagStyles.label}>Also searched as</span>
                  <ul>
                    {product.tags.map((tag) => (
                      <li key={tag}>
                        <Link href={"/products?q=" + encodeURIComponent(tag)}>
                          {tag}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          )}

          {tab === "specs" && (
            <div className="pdp-panel">
              <h2>Specifications</h2>
              <dl className="pdp-specs">
                {specs.map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
        </section>

        {/* Reviews belong to the product, not the pack the shopper is looking
            at, so every variant page shows the same ratings. */}
        <ProductReviews productId={product.productId} />

        {related.length > 0 && (
          <section className="pdp-related">
            <div className="section-heading">
              <div>
                <span className="section-kicker">You may also need</span>
                <h2>More in {product.category}</h2>
              </div>
              <Link href={categoryPath(product.category)}>
                View all <ChevronRight size={16} />
              </Link>
            </div>
            <div className="product-grid">
              {related.map((item) => (
                <ProductCard product={item} key={item.id} />
              ))}
            </div>
          </section>
        )}

        <Link className="pdp-back" href="/#shop">
          <ArrowLeft size={15} /> Continue shopping
        </Link>
      </div>

      <div className="pdp-sticky-buy">
        <div>
          <strong>{formatBdt(product.price * purchaseQuantity)}</strong>
          <small>
            {formatQuantity(purchaseQuantity)} × {baseUnitLabel}
          </small>
        </div>
        <button
          type="button"
          className={mode === "checking" ? "is-checking" : undefined}
          aria-busy={mode === "checking" || undefined}
          aria-label={
            mode === "checking"
              ? "Connecting to basket"
              : mode === "unavailable"
                ? "Live cart unavailable"
                : undefined
          }
          onClick={() => void addToBasket().catch(() => {})}
          disabled={mode !== "live" || soldOut || remaining <= 0}
        >
          {mode === "checking" ? (
            <Loader2 size={17} aria-hidden="true" />
          ) : added ? (
            <Check size={17} />
          ) : (
            <ShoppingBag size={17} />
          )}
          {mode === "checking"
            ? "…"
            : soldOut
              ? "Out of stock"
              : added
                ? "Added"
                : "Add to bag"}
        </button>
      </div>

    </main>
  );
}
