"use client";

/* Public brand assets are served directly because the deployed image optimizer is unavailable. */
/* eslint-disable @next/next/no-img-element */

import Link from "next/link";
import {
  ArrowRight,
  Banknote,
  Mail,
  MapPin,
  MessageCircle,
  Percent,
  ShieldCheck,
  ShoppingBasket,
  Truck,
} from "lucide-react";
import { PageHeader, StorePage } from "../store-page";
import type { Product } from "../data";
import type { DeliverySettings } from "../../lib/commerce-totals";
import { STORE_CONTACT } from "../../lib/store-contact";

/* Everything on this page restates a rule the shop already keeps elsewhere —
   the delivery page, checkout, the assistant's knowledge — so nothing here is
   a promise the shop has not made. The only figures are the live catalog
   counts, and they are hidden rather than guessed when the catalog is down. */
export default function AboutClient({
  catalog,
  deliverySettings,
}: {
  catalog: Product[];
  deliverySettings: DeliverySettings;
}) {
  return (
    <StorePage
      catalog={catalog}
      deliverySettings={deliverySettings}
      requiresCatalog={false}
      ownsSearch={false}
    >
      {({ products, categories }) => (
        <main id="main-content" tabIndex={-1}>
          <PageHeader title="About" titleHidden />

          <section className="container info-hero" aria-labelledby="about-heading">
            <div className="info-hero-copy">
              <span className="section-kicker">About Adhel Mart</span>
              <h2 id="about-heading">
                Everyday groceries for Dhaka homes, at the price on the shelf.
              </h2>
              <p>
                Adhel Mart is an online grocery shop for food, fresh items, and
                daily household needs. Every price and stock figure on this site
                is read live from the shop&rsquo;s own inventory, so what you
                see is what the team can pack today.
              </p>
              <div className="info-hero-actions">
                <Link className="button button-primary" href="/products">
                  Start shopping <ArrowRight size={17} aria-hidden="true" />
                </Link>
                <Link className="button button-secondary" href="/contact">
                  Talk to us
                </Link>
              </div>
            </div>
            <div className="about-crest" aria-label="Adhel Mart at a glance">
              <div className="about-crest-mark">
                <img src="/adhel-mark.png" width={68} height={68} alt="" />
              </div>
              <div className="about-crest-name">
                <strong>Adhel Mart</strong>
                <span lang="bn">খাবার ও নিত্যপ্রয়োজনীয় সামগ্রী</span>
              </div>
              <div className="about-crest-stats">
                {products.length > 0 ? (
                  <span>
                    <ShoppingBasket size={13} aria-hidden="true" />
                    {products.length} products
                  </span>
                ) : null}
                {categories.length > 0 ? (
                  <span>{categories.length} categories</span>
                ) : null}
                <span>
                  <MapPin size={13} aria-hidden="true" /> Dhaka delivery
                </span>
              </div>
            </div>
          </section>

          <section className="section container">
            <div className="section-heading">
              <div>
                <span className="section-kicker">What we stand for</span>
                <h2>Simple rules we shop by</h2>
              </div>
            </div>
            <div className="info-cards">
              <article>
                <ShieldCheck aria-hidden="true" />
                <strong>Live prices and stock</strong>
                <p>
                  Nothing is copied over by hand. The site reads the same
                  inventory the shop team works from, so a price here is the
                  price at the till.
                </p>
              </article>
              <article>
                <ShoppingBasket aria-hidden="true" />
                <strong>Selected for homes</strong>
                <p>
                  Food, fresh items, and the daily household needs a home runs
                  on, browsable by <Link href="/categories">category</Link> or
                  in one <Link href="/products">full list</Link>.
                </p>
              </article>
              <article>
                <Percent aria-hidden="true" />
                <strong>Deals that are real cuts</strong>
                <p>
                  A product is only shown as a deal while its price is actually
                  below the earlier one. See what is cut today on the{" "}
                  <Link href="/deals">deals page</Link>.
                </p>
              </article>
              <article>
                <Truck aria-hidden="true" />
                <strong>Delivered inside Dhaka</strong>
                <p>
                  Orders go to Dhaka addresses, with the charge shown before you
                  place the order. The rules are on the{" "}
                  <Link href="/delivery">delivery page</Link>.
                </p>
              </article>
              <article>
                <Banknote aria-hidden="true" />
                <strong>Pay when it arrives</strong>
                <p>
                  Cash on delivery is the usual way to pay. A bKash Send Money
                  payment can be entered at checkout and is matched by the team
                  before dispatch.
                </p>
              </article>
              <article>
                <MessageCircle aria-hidden="true" />
                <strong>A team you can reach</strong>
                <p>
                  Questions go straight to the shop on WhatsApp or by email, in
                  Bangla or English. Everything you need is on the{" "}
                  <Link href="/contact">contact page</Link>.
                </p>
              </article>
            </div>
          </section>

          <section className="section container about-story">
            <div className="about-story-copy">
              <span className="section-kicker">How the shop runs</span>
              <h2>One catalog, one team, one door.</h2>
              <p>
                The storefront is not a separate copy of the shop. It is the
                shop, seen from your side of the counter.
              </p>
            </div>
            <ol className="about-timeline">
              <li>
                <span className="about-timeline-dot">1</span>
                <strong>The shelf is the source</strong>
                <p>
                  When staff receive stock, change a price, or mark a product
                  out, the site follows. There is no second list that can fall
                  out of date.
                </p>
              </li>
              <li>
                <span className="about-timeline-dot">2</span>
                <strong>Picks are chosen by people</strong>
                <p>
                  Hot products and homepage rails are set by the Adhel team, not
                  by an algorithm guessing what you might like.
                </p>
              </li>
              <li>
                <span className="about-timeline-dot">3</span>
                <strong>Orders are packed by the shop</strong>
                <p>
                  Your order moves through the store&rsquo;s own workflow, and
                  its status stays visible in{" "}
                  <Link href="/account?tab=orders">Order history</Link> from
                  the moment it is placed.
                </p>
              </li>
              <li>
                <span className="about-timeline-dot">4</span>
                <strong>Problems are settled at the door</strong>
                <p>
                  Check the order when it arrives. Tell the delivery person
                  before you pay, and anything you do not accept is handled as a
                  return by the store team.
                </p>
              </li>
            </ol>
          </section>

          <section className="contact-band container" aria-label="Contact Adhel Mart">
            <div className="contact-band-copy">
              <span className="section-kicker">Need a hand?</span>
              <h2>Talk to the Adhel team</h2>
              <p>
                A question about an order, a product you cannot find, or a bulk
                purchase — message the shop directly on WhatsApp or by email.
              </p>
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
        </main>
      )}
    </StorePage>
  );
}
