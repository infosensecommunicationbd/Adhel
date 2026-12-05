"use client";

import Link from "next/link";
import {
  Banknote,
  ClipboardList,
  MapPin,
  PackageCheck,
  Percent,
  ShieldCheck,
  Truck,
} from "lucide-react";
import { PageHeader, StorePage } from "../store-page";
import type { Product } from "../data";
import { formatBdt, type DeliverySettings } from "../../lib/commerce-totals";

/* Delivery is an information page, so it keeps its content even when the live
   catalog cannot be read — the shopper came here for the rules, not the shelf.
   Every figure is imported from the module checkout charges from, so the page
   cannot quote a fee the basket will not apply. */
export default function DeliveryClient({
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
          {/* Breadcrumb plus an sr-only h1 — the delivery cards say the rest. */}
          <PageHeader title="Delivery" titleHidden />

          <section className="trust-strip" aria-label="Delivery at a glance">
            <div className="container trust-grid">
              <article>
                <MapPin size={22} aria-hidden="true" />
                <div>
                  <strong>Dhaka only</strong>
                  <span>Delivery addresses inside Dhaka</span>
                </div>
              </article>
              <article>
                <Truck size={22} aria-hidden="true" />
                <div>
                  {delivery.freeDeliveryEnabled ? (
                    <>
                      <strong>
                        Free over {formatBdt(delivery.freeDeliveryThreshold)}
                      </strong>
                      <span>
                        Otherwise {formatBdt(delivery.deliveryFee)} per order
                      </span>
                    </>
                  ) : (
                    <>
                      <strong>{formatBdt(delivery.deliveryFee)} per order</strong>
                      <span>One flat delivery charge</span>
                    </>
                  )}
                </div>
              </article>
              <article>
                <Banknote size={22} aria-hidden="true" />
                <div>
                  <strong>Cash on delivery</strong>
                  <span>Cash on delivery or bKash</span>
                </div>
              </article>
              <article>
                <ShieldCheck size={22} aria-hidden="true" />
                <div>
                  <strong>Live availability</strong>
                  <span>Stock checked against current inventory</span>
                </div>
              </article>
            </div>
          </section>

          <section className="section container">
            <div className="section-heading">
              <div>
                <span className="section-kicker">Step by step</span>
                <h2>How an order reaches you</h2>
              </div>
            </div>
            <ol className="delivery-steps">
              <li>
                <span className="delivery-step-mark">1</span>
                <div>
                  <strong>Fill your basket</strong>
                  <p>
                    Prices and stock come straight from the shop&rsquo;s live
                    catalog, so what you see is what is on the shelf.
                  </p>
                </div>
              </li>
              <li>
                <span className="delivery-step-mark">2</span>
                <div>
                  <strong>Give your Dhaka address</strong>
                  <p>
                    You enter and confirm the delivery address at checkout, and
                    the delivery charge is shown before you place the order.
                  </p>
                </div>
              </li>
              <li>
                <span className="delivery-step-mark">3</span>
                <div>
                  <strong>The shop packs it</strong>
                  <p>
                    Your order moves through the store&rsquo;s own workflow, and
                    its current status stays visible in{" "}
                    <Link href="/account?tab=orders">Order history</Link>.
                  </p>
                </div>
              </li>
              <li>
                <span className="delivery-step-mark">4</span>
                <div>
                  <strong>Pay on delivery</strong>
                  <p>
                    Pay cash when your order is in your hands, or pay with
                    bKash at checkout and enter the transaction ID.
                  </p>
                </div>
              </li>
            </ol>
          </section>

          <section className="section container">
            <div className="section-heading">
              <div>
                <span className="section-kicker">The details</span>
                <h2>Charges and coverage</h2>
              </div>
            </div>
            <div className="delivery-facts">
              <article>
                <Percent size={20} aria-hidden="true" />
                <div>
                  <strong>Delivery charge</strong>
                  <p>
                    {formatBdt(delivery.deliveryFee)} per order.{" "}
                    {delivery.freeDeliveryEnabled ? (
                      <>
                        It becomes free once your basket reaches{" "}
                        {formatBdt(delivery.freeDeliveryThreshold)} before
                        delivery.
                      </>
                    ) : (
                      <>
                        The same charge applies whatever the size of your
                        basket, and it is shown before you place the order.
                      </>
                    )}
                  </p>
                </div>
              </article>
              <article>
                <MapPin size={20} aria-hidden="true" />
                <div>
                  <strong>Where we deliver</strong>
                  <p>
                    Inside Dhaka. Addresses outside the city cannot be served at
                    checkout yet.
                  </p>
                </div>
              </article>
              <article>
                <ClipboardList size={20} aria-hidden="true" />
                <div>
                  <strong>Following your order</strong>
                  <p>
                    Sign in and open <Link href="/account?tab=orders">Order history</Link>{" "}
                    to see every order you have placed and where it stands.
                  </p>
                </div>
              </article>
              <article>
                <PackageCheck size={20} aria-hidden="true" />
                <div>
                  <strong>If something is wrong</strong>
                  <p>
                    Tell the delivery person before you pay. Anything you do not
                    accept is handled as a return by the store team.
                  </p>
                </div>
              </article>
            </div>
          </section>

          <section className="container value-banner">
            <div>
              <span className="section-kicker">Ready when you are</span>
              <h2>Fill the basket, we will bring it to your door.</h2>
              <p>
                Fresh groceries and household needs, stocked and priced from the
                same catalog your Adhel team manages every day.
              </p>
            </div>
            <div className="value-banner-actions">
              <Link className="button button-primary" href="/products">
                Start shopping
              </Link>
              <Link className="button button-secondary" href="/deals">
                See deals
              </Link>
            </div>
          </section>
        </main>
      )}
    </StorePage>
  );
}
