"use client";

/* Public brand assets are served directly because the deployed image optimizer is unavailable. */
/* eslint-disable @next/next/no-img-element */

import {
  ArrowRight,
  Banknote,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Mail,
  MapPin,
  MessageCircle,
  Percent,
  Search,
  ShieldCheck,
  Sparkles,
  Truck,
} from "lucide-react";
import Link from "next/link";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { CommerceProvider, useCommerce } from "./commerce-context";
import { HeroSlider } from "./hero-slider";
import { HomeSection } from "./home-section";
import { ProductCard } from "./product-card";
import { StoreShell } from "./site-chrome";
import { StoreAssistant } from "./store-assistant";
import { PromoPopup } from "./promo-popup";
import type { PromoPopup as PromoPopupConfig } from "../lib/supabase/promo-popup";
import type { PromoCouponOffer } from "../lib/supabase/coupons";
import { filterCatalog, useLocationQuery } from "./store-page";
import type { HeroBannerConfig } from "../lib/supabase/hero-banner";
import type { HomepageSection } from "../lib/supabase/homepage-sections";
import {
  fillHomepageText,
  safeLinkUrl,
  type HomepageContent,
} from "../lib/supabase/homepage-content";
import { STORE_CONTACT } from "../lib/store-contact";
import { formatBdt, type DeliverySettings } from "../lib/commerce-totals";
import { categoryPath, planHomepageRails, type Product } from "./data";

export default function Storefront({
  heroBanner,
  homepageSections,
  homepageContent,
  catalog,
  deliverySettings,
  promoPopup,
  couponOffer,
}: {
  heroBanner: HeroBannerConfig;
  homepageSections: HomepageSection[];
  homepageContent: HomepageContent;
  catalog: Product[];
  deliverySettings: DeliverySettings;
  promoPopup: PromoPopupConfig;
  couponOffer: PromoCouponOffer | null;
}) {
  return (
    <CommerceProvider
      initialHeroBanner={heroBanner}
      initialHomepageSections={homepageSections}
      initialHomepageContent={homepageContent}
      initialCatalog={catalog}
      initialDeliverySettings={deliverySettings}
    >
      {/* The code is only ever the one the server already validated for the
          pop-up, so the deals band never prints a coupon checkout would refuse. */}
      <StorefrontContent couponOffer={couponOffer} />
      {/* Outside the content so the assistant is still reachable on the
          loading and store-unavailable screens — the moments when a shopper
          most needs the shop's phone number. */}
      <StoreAssistant />
      {/* The offer pop-up decides for itself, in the browser, whether this
          visit should see it. */}
      <PromoPopup popup={promoPopup} couponOffer={couponOffer} />
    </CommerceProvider>
  );
}

function StorefrontContent({ couponOffer }: { couponOffer: PromoCouponOffer | null }) {
  const [searchOverride, setSearchOverride] = useState<string | null>(null);
  const [categoryOverride, setCategoryOverride] = useState<string | null>(null);
  const categoryTrack = useRef<HTMLDivElement>(null);
  const dealsTrack = useRef<HTMLDivElement>(null);
  const {
    catalog: products,
    catalogCategories: categories,
    heroBanner,
    homepageSections,
    homepageContent,
    deliverySettings,
    mode,
    error,
    retryConnection,
  } = useCommerce();

  /* The editable blocks. Their copy may quote the delivery figures through
     tokens, filled here from the same settings checkout charges from. */
  const { steps, promise, offer, faq, contact } = homepageContent;
  const figures = {
    deliveryFee: formatBdt(deliverySettings.deliveryFee),
    freeDeliveryThreshold: formatBdt(deliverySettings.freeDeliveryThreshold),
  };
  const fill = (text: string) => fillHomepageText(text, figures);

  /* A search from another page arrives as ?q= and a breadcrumb as ?category=. */
  const requested = useLocationQuery();

  /* The shopper's own filtering wins once they touch the controls. */
  const search = searchOverride ?? requested.get("q") ?? "";
  const category = categoryOverride ?? requested.get("category") ?? "All";
  const setSearch = (value: string) => setSearchOverride(value);
  const setCategory = (value: string) => setCategoryOverride(value);

  /* A live catalog can drop a category while it is selected. Falling back to
     "All" during render keeps the shopper off an empty grid without an extra
     state round-trip. */
  const activeCategory =
    category === "All" || categories.some((item) => item.name === category)
      ? category
      : "All";

  /* The "All items" tile has no artwork of its own, so it borrows the first
     pictured category cover — one image, same as every other chip. */
  const allCover =
    categories.map((item) => item.image).find((src): src is string => Boolean(src)) ??
    null;

  function slideTrack(
    track: { current: HTMLDivElement | null },
    direction: 1 | -1,
    gap = 12,
  ) {
    const element = track.current;
    if (!element) return;
    const card = element.firstElementChild as HTMLElement | null;
    const step = card ? card.offsetWidth + gap : element.clientWidth;
    element.scrollBy({ left: step * direction, behavior: "smooth" });
  }

  /* One product, one rail. The staff sections, Hot deals, and Featured are
     planned together so a product the catalog flags three ways is shown once
     above the grid, not once per flag. Resolved against the live catalog so
     price, stock, and status stay authoritative; archived references drop. */
  const {
    sections: merchandisedSections,
    deals: hotDeals,
    featured: featuredProducts,
  } = useMemo(
    () => planHomepageRails(products, homepageSections),
    [homepageSections, products],
  );

  /* Headline stays claim-free: the rail is sorted by taka saved, so the
     largest percent can sit off-screen while the first cards show smaller
     cuts. Card chips still print each product's real percent. */
  const [spotlightDeal, ...railDeals] = hotDeals;

  /* Photos for the promise banner, borrowed from the shop's own products so the
     picture follows the catalog. Highlights first, then the rest, one tile per
     distinct image so two packs of the same product do not tile twice. */
  const bannerPhotos = useMemo(() => {
    const seen = new Set<string>();
    const photos: string[] = [];
    for (const product of [
      ...hotDeals,
      ...featuredProducts,
      ...merchandisedSections.flatMap((entry) => entry.items),
      ...products,
    ]) {
      if (!product.image || seen.has(product.image)) continue;
      seen.add(product.image);
      photos.push(product.image);
      if (photos.length === 4) break;
    }
    return photos;
  }, [featuredProducts, hotDeals, merchandisedSections, products]);

  /* Staff-chosen pictures win; with none chosen the banner shows the shelf. */
  const promisePhotos = promise.images.length
    ? promise.images.map((image) => image.url)
    : bannerPhotos;

  const filteredProducts = useMemo(
    () => filterCatalog(products, { query: search, category: activeCategory }),
    [activeCategory, products, search],
  );

  const isSearching = search.trim().length > 0 || activeCategory !== "All";

  if (mode === "checking" && !products.length) {
    return (
      <StoreShell search={search} onSearchChange={setSearch}>
        <main id="main-content" tabIndex={-1} className="storefront-status" aria-live="polite">
          <img src="/adhel-mark.png" width={64} height={64} alt="" />
          <h1>Loading the live store</h1>
          <p>Checking current products, prices, and availability…</p>
        </main>
      </StoreShell>
    );
  }

  if (mode === "unavailable") {
    return (
      <StoreShell search={search} onSearchChange={setSearch}>
        <main id="main-content" tabIndex={-1} className="storefront-status" role="alert">
          <h1>The store is temporarily unavailable</h1>
          <p>{error ?? "Live products could not be loaded."}</p>
          <button className="button button-primary" type="button" onClick={() => void retryConnection()}>
            Try again
          </button>
        </main>
      </StoreShell>
    );
  }

  if (!products.length) {
    return (
      <StoreShell search={search} onSearchChange={setSearch}>
        <main id="main-content" tabIndex={-1}>
          <section className="storefront-status">
            <h1>No products are available right now</h1>
            <p>The live catalog is connected, but it does not contain any active products.</p>
          </section>
        </main>
      </StoreShell>
    );
  }

  return (
    <StoreShell search={search} onSearchChange={setSearch}>
      <main id="main-content" tabIndex={-1}>
        {/* The banner's headline is merchandising and rotates, and every slide
            used to emit its own <h1> — two slides shipped two, an unconfigured
            banner shipped none. The page's one heading lives here instead. */}
        <h1 className="sr-only">
          Adhel Mart — groceries and daily essentials delivered across Dhaka
        </h1>
        <HeroSlider config={heroBanner} />

        <section className="trust-strip" id="service" aria-label="Why shop with us">
          <div className="container trust-grid">
            <article>
              <Truck size={22} aria-hidden="true" />
              <div>
                <strong>Dhaka delivery</strong>
                <span>Delivery address confirmed at checkout</span>
              </div>
            </article>
            <article>
              <ShieldCheck size={22} aria-hidden="true" />
              <div>
                <strong>Live availability</strong>
                <span>Stock checked against current inventory</span>
              </div>
            </article>
            <article>
              <Percent size={22} aria-hidden="true" />
              <div>
                <strong>Clear prices</strong>
                <span>Deals you can actually use</span>
              </div>
            </article>
            <article>
              <Banknote size={22} aria-hidden="true" />
              <div>
                <strong>Cash on delivery</strong>
                <span>Cash on delivery or bKash</span>
              </div>
            </article>
          </div>
        </section>

        <section className="section container category-section" id="categories">
          <div className="section-heading">
            <div>
              <span className="section-kicker">Browse easily</span>
              <h2>Shop by category</h2>
            </div>
            <Link href="/categories">
              All categories <ArrowRight size={16} />
            </Link>
          </div>
          <div className="category-slider">
            <button
              type="button"
              className="category-nav"
              onClick={() => slideTrack(categoryTrack, -1)}
              aria-label="Show previous categories"
            >
              <ChevronLeft size={18} />
            </button>
            <div className="category-track" ref={categoryTrack}>
              {/* The slider is navigation, not a filter: each tile hands the
                  shopper to /products with the category already applied, rather
                  than scrolling them to the homepage's shorter grid. */}
              <Link
                className="category-card"
                href="/products"
                aria-label="All categories"
              >
                <span className="category-cover">
                  {allCover ? (
                    <img src={allCover} alt="" loading="lazy" />
                  ) : (
                    <span className="category-cover-fallback category-cover-all">
                      All
                    </span>
                  )}
                </span>
                <span className="category-label">All items</span>
              </Link>
              {categories.map((item) => (
                <Link
                  className="category-card"
                  key={item.name}
                  href={categoryPath(item.name)}
                  aria-label={`${item.name} — ${item.detail}`}
                >
                  <span className="category-cover">
                    {item.image ? (
                      <img src={item.image} alt="" loading="lazy" />
                    ) : (
                      <span className="category-cover-fallback">
                        {item.name.slice(0, 1)}
                      </span>
                    )}
                  </span>
                  <span className="category-label">{item.name}</span>
                </Link>
              ))}
            </div>
            <button
              type="button"
              className="category-nav"
              onClick={() => slideTrack(categoryTrack, 1)}
              aria-label="Show more categories"
            >
              <ChevronRight size={18} />
            </button>
          </div>
        </section>

        {spotlightDeal ? (
          <section className="section deals-section" id="deals">
            <div className="container">
              <div className="deals-head">
                <div className="deals-head-copy">
                  <span className="section-kicker">Today&apos;s price cuts</span>
                  <h2>Hot deals</h2>
                  <p>
                    Real price cuts on everyday essentials, read live from the
                    shop&apos;s own catalog. The old price is crossed out on
                    every card.
                  </p>
                </div>
                <div className="deals-head-actions">
                  {couponOffer ? (
                    <p className="deals-coupon">
                      <Sparkles size={16} aria-hidden="true" />
                      <span className="deals-coupon-copy">
                        <span className="deals-coupon-line">
                          <strong>{couponOffer.code}</strong>
                          {" — "}
                          {couponOffer.benefit}
                        </span>
                        {couponOffer.rules ? (
                          <span className="deals-coupon-rules">{couponOffer.rules}</span>
                        ) : (
                          <span className="deals-coupon-rules">Use at checkout</span>
                        )}
                      </span>
                    </p>
                  ) : null}
                  <Link className="button button-secondary deals-all" href="/deals">
                    View all deals <ArrowRight size={16} />
                  </Link>
                </div>
              </div>
              <div className="deals-layout">
                {/* The biggest cut gets the stage: the same card as the rail,
                    laid out sideways by CSS, so its price, tag, and Add
                    button are the ones every other card has. */}
                <div className="deals-spotlight">
                  <span className="deals-spotlight-label">Biggest saving</span>
                  <ProductCard product={spotlightDeal} priority />
                </div>
                {railDeals.length > 0 ? (
                  <div className="category-slider deals-slider">
                    <button
                      type="button"
                      className="category-nav"
                      onClick={() => slideTrack(dealsTrack, -1, 16)}
                      aria-label="Show previous deals"
                    >
                      <ChevronLeft size={18} />
                    </button>
                    <div className="home-section-track deals-track" ref={dealsTrack}>
                      {railDeals.map((product) => (
                        <ProductCard product={product} key={product.id} />
                      ))}
                    </div>
                    <button
                      type="button"
                      className="category-nav"
                      onClick={() => slideTrack(dealsTrack, 1, 16)}
                      aria-label="Show more deals"
                    >
                      <ChevronRight size={18} />
                    </button>
                  </div>
                ) : null}
              </div>
            </div>
          </section>
        ) : null}

        {!isSearching && featuredProducts.length > 0 ? (
          <section className="section container" id="featured">
            <div className="section-heading">
              <div>
                <span className="section-kicker">Selected by the Adhel team</span>
                <h2>Featured products</h2>
              </div>
              <Link href="/hot-products">
                See all hot products <ArrowRight size={16} />
              </Link>
            </div>
            <div className="product-grid product-grid-compact">
              {featuredProducts.map((product) => (
                <ProductCard product={product} key={product.id} />
              ))}
            </div>
          </section>
        ) : null}

        {merchandisedSections.map(({ section, items }) => (
          <HomeSection section={section} products={items} key={section.id} />
        ))}

        <section className="section shop-section" id="shop">
          <div className="container">
            <div className="section-heading">
              <div>
                <span className="section-kicker">
                  {isSearching ? "Your results" : "Freshly stocked"}
                </span>
                <h2>{isSearching ? "Matching products" : "All products"}</h2>
              </div>
              <span className="result-count">
                {filteredProducts.length} product
                {filteredProducts.length === 1 ? "" : "s"}
              </span>
            </div>

            <div className="filter-row" aria-label="Filter products">
              {["All", ...categories.map((item) => item.name)].map((item) => (
                <button
                  type="button"
                  className={activeCategory === item ? "filter-active" : ""}
                  onClick={() => setCategory(item)}
                  key={item}
                >
                  {item}
                </button>
              ))}
            </div>

            {filteredProducts.length ? (
              <div className="product-grid">
                {filteredProducts.map((product) => (
                  <ProductCard product={product} key={product.id} />
                ))}
              </div>
            ) : (
              <div className="empty-state">
                <Search size={28} />
                <h3>No products found</h3>
                <p>Try another product name, category, brand, or SKU.</p>
                <button
                  type="button"
                  onClick={() => {
                    setSearch("");
                    setCategory("All");
                  }}
                >
                  Clear filters
                </button>
              </div>
            )}
          </div>
        </section>

        {/* Everything from here down to the footer is staff-written copy from
            Settings > Page content; the figures in it are filled live. */}
        {steps.enabled && steps.items.length > 0 ? (
          <section className="section container" id="how-it-works">
            <div className="section-heading">
              <div>
                {steps.kicker ? (
                  <span className="section-kicker">{fill(steps.kicker)}</span>
                ) : null}
                <h2>{fill(steps.title)}</h2>
              </div>
              <ContentLink text={steps.linkText} url={steps.linkUrl}>
                {steps.linkText} <ArrowRight size={16} />
              </ContentLink>
            </div>
            <ol className="delivery-steps">
              {steps.items.map((item, index) => (
                <li key={index}>
                  <span className="delivery-step-mark">{index + 1}</span>
                  <div>
                    <strong>{fill(item.title)}</strong>
                    {item.text ? <p>{fill(item.text)}</p> : null}
                  </div>
                </li>
              ))}
            </ol>
          </section>
        ) : null}

        <section className="payment-strip" aria-label="Payment and service">
          <div className="container payment-strip-inner">
            <div className="payment-copy">
              <strong>Easy checkout</strong>
              <span>Cash on delivery or bKash</span>
            </div>
            <div className="payment-badges">
              <span>COD</span>
              <span>bKash</span>
            </div>
            <div className="payment-help">
              <MapPin size={16} aria-hidden="true" />
              <span>Dhaka delivery addresses only</span>
            </div>
          </div>
        </section>

        {promise.enabled ? (
          <section className="container value-banner">
            <div className="value-banner-copy">
              {promise.kicker ? (
                <span className="section-kicker">{fill(promise.kicker)}</span>
              ) : null}
              <h2>{fill(promise.title)}</h2>
              {promise.text ? <p>{fill(promise.text)}</p> : null}
              <div className="value-banner-actions">
                <ContentLink
                  className="button button-primary"
                  text={promise.primaryText}
                  url={promise.primaryUrl}
                >
                  {promise.primaryText} <ArrowRight size={17} />
                </ContentLink>
                <ContentLink
                  className="button button-secondary"
                  text={promise.secondaryText}
                  url={promise.secondaryUrl}
                >
                  {promise.secondaryText}
                </ContentLink>
              </div>
            </div>
            {promisePhotos.length ? (
              <div
                className={`value-banner-photos value-banner-photos-${promisePhotos.length}`}
                aria-hidden="true"
              >
                {promisePhotos.map((src) => (
                  <img key={src} src={src} alt="" loading="lazy" />
                ))}
              </div>
            ) : null}
          </section>
        ) : null}

        <section className="service-panel container" aria-label="Delivery and payment information">
          <article>
            <MapPin size={20} aria-hidden="true" />
            <div>
              <strong>Delivery within Dhaka</strong>
              <span>Enter your Dhaka address during checkout</span>
            </div>
          </article>
          <article>
            <Truck size={20} aria-hidden="true" />
            <div>
              {deliverySettings.freeDeliveryEnabled ? (
                <>
                  <strong>
                    Free delivery on{" "}
                    {formatBdt(deliverySettings.freeDeliveryThreshold)} or more
                  </strong>
                  <span>
                    Otherwise the delivery fee is{" "}
                    {formatBdt(deliverySettings.deliveryFee)}
                  </span>
                </>
              ) : (
                <>
                  <strong>
                    Delivery {formatBdt(deliverySettings.deliveryFee)} per order
                  </strong>
                  <span>One flat charge, shown before you place the order</span>
                </>
              )}
            </div>
          </article>
          <article>
            <Banknote size={20} aria-hidden="true" />
            <div>
              <strong>Cash on delivery</strong>
              <span>Cash on delivery or bKash</span>
            </div>
          </article>
        </section>

        {offer.enabled ? (
          <section
            className={`container promo-banner${offer.image ? "" : " promo-banner-no-art"}`}
            aria-label={fill(offer.title)}
          >
            <div className="promo-banner-copy">
              {offer.kicker ? (
                <span className="section-kicker">{fill(offer.kicker)}</span>
              ) : null}
              <h2>{fill(offer.title)}</h2>
              {offer.text ? <p>{fill(offer.text)}</p> : null}
              <ContentLink
                className="button button-primary"
                text={offer.buttonText}
                url={offer.buttonUrl}
              >
                {offer.buttonText} <ArrowRight size={17} />
              </ContentLink>
            </div>
            {offer.image ? (
              <img
                className="promo-banner-art"
                src={offer.image.url}
                alt=""
                loading="lazy"
              />
            ) : null}
          </section>
        ) : null}

        {/* Native <details> so the answers work without JavaScript and read
            in order to a screen reader. */}
        {faq.enabled && faq.items.length > 0 ? (
          <section className="section container faq-section" id="faq">
            <div className="section-heading">
              <div>
                {faq.kicker ? (
                  <span className="section-kicker">{fill(faq.kicker)}</span>
                ) : null}
                <h2>{fill(faq.title)}</h2>
              </div>
            </div>
            <div className="faq-list">
              {faq.items.map((item, index) => (
                <details className="faq-item" key={index}>
                  <summary>
                    {fill(item.question)}
                    <ChevronDown size={18} aria-hidden="true" />
                  </summary>
                  <p>{fill(item.answer)}</p>
                </details>
              ))}
            </div>
          </section>
        ) : null}

        {contact.enabled ? (
        <section className="contact-band container" aria-label="Contact Adhel Mart">
          <div className="contact-band-copy">
            {contact.kicker ? (
              <span className="section-kicker">{fill(contact.kicker)}</span>
            ) : null}
            <h2>{fill(contact.title)}</h2>
            {contact.text ? <p>{fill(contact.text)}</p> : null}
          </div>
          <div className="contact-band-actions">
            <a
              className="button button-primary"
              href={STORE_CONTACT.whatsappLink}
              target="_blank"
              rel="noopener noreferrer"
            >
              <MessageCircle size={17} aria-hidden="true" />
              WhatsApp {STORE_CONTACT.whatsapp}
            </a>
            <a
              className="button button-secondary"
              href={`mailto:${STORE_CONTACT.email}`}
            >
              <Mail size={17} aria-hidden="true" />
              {STORE_CONTACT.email}
            </a>
          </div>
        </section>
        ) : null}
      </main>
    </StoreShell>
  );
}

/* A staff-typed link. Nothing renders without both a label and a link that
   safeLinkUrl accepts, so a blank or unsafe value is "no button" rather than
   a dead one. In-site paths use the router; fragments and outside addresses
   are plain anchors. */
function ContentLink({
  text,
  url,
  className,
  children,
}: {
  text: string;
  url: string;
  className?: string;
  children: ReactNode;
}) {
  const href = safeLinkUrl(url);
  if (!text.trim() || !href) return null;
  if (href.startsWith("/")) {
    return (
      <Link className={className} href={href}>
        {children}
      </Link>
    );
  }
  const external = href.startsWith("http");
  return (
    <a
      className={className}
      href={href}
      target={external ? "_blank" : undefined}
      rel={external ? "noopener noreferrer" : undefined}
    >
      {children}
    </a>
  );
}
