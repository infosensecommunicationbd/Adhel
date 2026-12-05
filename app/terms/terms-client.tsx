"use client";

import Link from "next/link";
import { Banknote, MapPin, PackageCheck, ShieldCheck } from "lucide-react";
import { PageHeader, StorePage } from "../store-page";
import type { Product } from "../data";
import { formatBdt, type DeliverySettings } from "../../lib/commerce-totals";
import { STORE_CONTACT } from "../../lib/store-contact";

/* Written in plain language rather than legal register, and kept to what the
   shop actually does: every rule below is one checkout, the delivery page, or
   the account page already enforces. The delivery figures are live, so a
   change in the staff portal changes this page too. */
const LAST_UPDATED = "5 September 2026";

const SECTIONS = [
  { id: "these-terms", title: "These terms" },
  { id: "orders", title: "Orders and accounts" },
  { id: "prices", title: "Prices and availability" },
  { id: "delivery", title: "Delivery" },
  { id: "payment", title: "Payment" },
  { id: "returns", title: "Returns and problems" },
  { id: "your-details", title: "Your details" },
  { id: "changes", title: "Changes and contact" },
] as const;

export default function TermsClient({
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
      {({ deliverySettings: delivery }) => (
        <main id="main-content" tabIndex={-1}>
          <PageHeader
            kicker="The fine print, kept short"
            title="Terms & Conditions"
            description="What you can expect from Adhel Mart when you shop online, and what the shop asks of you."
          />

          <section className="trust-strip" aria-label="The terms at a glance">
            <div className="container trust-grid">
              <article>
                <ShieldCheck size={22} aria-hidden="true" />
                <div>
                  <strong>Prices are live</strong>
                  <span>What you see is what the shop charges</span>
                </div>
              </article>
              <article>
                <MapPin size={22} aria-hidden="true" />
                <div>
                  <strong>Dhaka delivery</strong>
                  <span>Charge shown before you order</span>
                </div>
              </article>
              <article>
                <Banknote size={22} aria-hidden="true" />
                <div>
                  <strong>Pay on arrival</strong>
                  <span>Cash on delivery, or bKash confirmed by staff</span>
                </div>
              </article>
              <article>
                <PackageCheck size={22} aria-hidden="true" />
                <div>
                  <strong>Check at the door</strong>
                  <span>Refuse anything wrong before paying</span>
                </div>
              </article>
            </div>
          </section>

          <div className="container legal-layout">
            <nav className="legal-toc" aria-label="Sections">
              <strong>On this page</strong>
              <ol>
                {SECTIONS.map((section) => (
                  <li key={section.id}>
                    <a href={`#${section.id}`}>{section.title}</a>
                  </li>
                ))}
              </ol>
              <p className="legal-toc-meta">Last updated {LAST_UPDATED}</p>
            </nav>

            <div className="legal-articles">
              <article id="these-terms" aria-labelledby="these-terms-title">
                <h2 id="these-terms-title">
                  <span className="legal-num">1</span>These terms
                </h2>
                <p>
                  These terms apply whenever you browse or order from the Adhel
                  Mart website. Placing an order means you accept them. They are
                  written to be read, not decoded — if anything here is
                  unclear, ask the team before you order.
                </p>
              </article>

              <article id="orders" aria-labelledby="orders-title">
                <h2 id="orders-title">
                  <span className="legal-num">2</span>Orders and accounts
                </h2>
                <p>
                  You can browse without an account. Placing an order and
                  seeing your{" "}
                  <Link href="/account?tab=orders">Order history</Link> needs
                  one, which you can <Link href="/signup">create in a minute</Link>.
                </p>
                <ul>
                  <li>
                    An order is a request to buy. The shop accepts it by packing
                    and dispatching it; until then the shop may cancel it, for
                    example when an item has sold out, and will tell you.
                  </li>
                  <li>
                    Keep your sign-in details to yourself. Orders placed from
                    your account are treated as placed by you.
                  </li>
                  <li>
                    Give a correct name, phone number, and Dhaka address. The
                    delivery person relies on them to find you.
                  </li>
                </ul>
              </article>

              <article id="prices" aria-labelledby="prices-title">
                <h2 id="prices-title">
                  <span className="legal-num">3</span>Prices and availability
                </h2>
                <p>
                  Every price and stock figure on the site is read live from the
                  shop&rsquo;s own inventory. Prices are in Bangladeshi Taka. The
                  price you pay is the price shown at checkout when you place
                  the order.
                </p>
                <ul>
                  <li>
                    A product is shown as a deal only while its price is below
                    the earlier price. Deals end when the price changes.
                  </li>
                  <li>
                    Stock can change between adding to the basket and placing
                    the order. If an item cannot be supplied, the shop will
                    contact you to adjust or cancel the order.
                  </li>
                  <li>
                    An obvious mistake in a price or description does not
                    oblige the shop to sell at that price; you will be offered
                    the correct price or a cancellation.
                  </li>
                </ul>
              </article>

              <article id="delivery" aria-labelledby="delivery-title">
                <h2 id="delivery-title">
                  <span className="legal-num">4</span>Delivery
                </h2>
                <p>
                  Delivery is inside Dhaka only. Addresses outside the city
                  cannot be served at checkout yet. The delivery charge is{" "}
                  {formatBdt(delivery.deliveryFee)} per order
                  {delivery.freeDeliveryEnabled ? (
                    <>
                      , and delivery is free once your basket reaches{" "}
                      {formatBdt(delivery.freeDeliveryThreshold)} before
                      delivery.
                    </>
                  ) : (
                    <>, whatever the size of your basket.</>
                  )}{" "}
                  The charge is shown before you place the order.
                </p>
                <p>
                  Someone needs to be at the address to receive the order and
                  pay for it. If nobody can be reached, the team will contact
                  you using the details on the order. The full rules are on the{" "}
                  <Link href="/delivery">delivery page</Link>.
                </p>
              </article>

              <article id="payment" aria-labelledby="payment-title">
                <h2 id="payment-title">
                  <span className="legal-num">5</span>Payment
                </h2>
                <ul>
                  <li>
                    <strong>Cash on delivery.</strong> Nothing is charged before
                    the order arrives. Pay the delivery person the total shown
                    on your order.
                  </li>
                  <li>
                    <strong>bKash.</strong> At checkout you can send the total by
                    bKash Send Money to the number shown and enter the
                    transaction ID. The order is not treated as paid until the
                    team has matched that ID against the bKash statement; if it
                    cannot be matched, the team will contact you before
                    dispatch.
                  </li>
                  <li>
                    No card, Nagad, or other online payment is accepted at this
                    time, and the shop will never ask for card or PIN details.
                  </li>
                </ul>
              </article>

              <article id="returns" aria-labelledby="returns-title">
                <h2 id="returns-title">
                  <span className="legal-num">6</span>Returns and problems
                </h2>
                <p>
                  Check the order when it arrives. If something is missing,
                  damaged, or not what you ordered, tell the delivery person
                  before you pay. Anything you do not accept is handled as a
                  return by the store team, and you pay only for what you keep.
                </p>
                <p>
                  Food and fresh items cannot be returned once accepted, so the
                  moment of delivery is the moment to check. For anything
                  noticed later, message the team on WhatsApp or by email with
                  your order number and the team will look into it.
                </p>
              </article>

              <article id="your-details" aria-labelledby="your-details-title">
                <h2 id="your-details-title">
                  <span className="legal-num">7</span>Your details
                </h2>
                <p>
                  To deliver an order the shop needs your name, phone number,
                  delivery address, and, if you give one, your email. These are
                  used to fulfil and follow up on your orders, to show them to
                  you in your account, and to contact you about them. They are
                  kept in the shop&rsquo;s own order records and are not sold or
                  passed to advertisers.
                </p>
                <ul>
                  <li>
                    You can update your saved addresses from the{" "}
                    <Link href="/account?tab=address">Addresses</Link> tab of
                    your account.
                  </li>
                  <li>
                    A bKash transaction ID and the number you paid from are
                    kept with the order so the payment can be matched.
                  </li>
                  <li>
                    Messages you send on WhatsApp or by email are kept as part
                    of the conversation with you, in those services.
                  </li>
                </ul>
              </article>

              <article id="changes" aria-labelledby="changes-title">
                <h2 id="changes-title">
                  <span className="legal-num">8</span>Changes and contact
                </h2>
                <p>
                  The shop may update these terms; the date at the top of this
                  page shows when. Changes apply to orders placed after they are
                  published. Adhel Mart operates in Bangladesh and these terms
                  are read under the laws of Bangladesh.
                </p>
                <p>
                  Questions about any of this go to the Adhel team on WhatsApp
                  at{" "}
                  <a
                    href={STORE_CONTACT.whatsappLink}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {STORE_CONTACT.whatsapp}
                  </a>{" "}
                  or by email at{" "}
                  <a href={`mailto:${STORE_CONTACT.email}`}>{STORE_CONTACT.email}</a>.
                  The <Link href="/contact">contact page</Link> has both ready to
                  tap.
                </p>
              </article>
            </div>
          </div>
        </main>
      )}
    </StorePage>
  );
}
