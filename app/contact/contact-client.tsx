"use client";

import Link from "next/link";
import { useId, useState } from "react";
import {
  ArrowRight,
  ChevronDown,
  ClipboardList,
  HelpCircle,
  Mail,
  MapPin,
  MessageCircle,
  Send,
  Truck,
} from "lucide-react";
import { PageHeader, StorePage } from "../store-page";
import type { Product } from "../data";
import { formatBdt, type DeliverySettings } from "../../lib/commerce-totals";
import { STORE_CONTACT } from "../../lib/store-contact";

/* There is no contact form that posts to the shop: nothing on the server
   would read it, and a form that lands nowhere is a promise broken silently.
   Instead the shopper writes here and the message opens in their own WhatsApp
   or mail app, addressed and prefilled — the same two channels the team
   actually answers. Nothing typed on this page is stored. */
const TOPICS = [
  "Order question",
  "Product request",
  "Bulk purchase",
  "Something else",
] as const;

type Topic = (typeof TOPICS)[number];

const PLACEHOLDERS: Record<Topic, string> = {
  "Order question": "Tell us the order number and what you need.",
  "Product request": "Which product are you looking for, and in what size?",
  "Bulk purchase": "What do you need, how much, and by when?",
  "Something else": "How can we help?",
};

function composeMessage(topic: Topic, body: string): string {
  const text = body.trim();
  return text ? `${topic}: ${text}` : topic;
}

function whatsappHref(message: string): string {
  return `${STORE_CONTACT.whatsappLink}?text=${encodeURIComponent(message)}`;
}

function mailHref(topic: Topic, body: string): string {
  const subject = encodeURIComponent(`${topic} — Adhel Mart`);
  const text = encodeURIComponent(body.trim());
  return `mailto:${STORE_CONTACT.email}?subject=${subject}${text ? `&body=${text}` : ""}`;
}

export default function ContactClient({
  catalog,
  deliverySettings,
}: {
  catalog: Product[];
  deliverySettings: DeliverySettings;
}) {
  const [topic, setTopic] = useState<Topic>(TOPICS[0]);
  const [body, setBody] = useState("");
  const messageId = useId();
  const message = composeMessage(topic, body);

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
            kicker="We're here"
            title="Contact"
            description="WhatsApp and email go straight to the Adhel team, in Bangla or English."
          />

          <section className="container contact-layout" aria-label="Ways to reach Adhel Mart">
            <div className="contact-card-dark">
              <span className="section-kicker">Talk to the Adhel team</span>
              <h2>Two ways to reach a real person.</h2>
              <p>
                A question about an order, a product you cannot find, a bulk
                purchase, or something that went wrong — message the shop and
                the team answers directly.
              </p>
              <ul className="contact-channels">
                <li>
                  <a
                    href={STORE_CONTACT.whatsappLink}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <span className="contact-channel-icon">
                      <MessageCircle size={20} aria-hidden="true" />
                    </span>
                    <span className="contact-channel-text">
                      <strong>WhatsApp {STORE_CONTACT.whatsapp}</strong>
                      <span>Chat or call the shop on WhatsApp</span>
                    </span>
                    <ArrowRight size={17} aria-hidden="true" />
                  </a>
                </li>
                <li>
                  <a href={`mailto:${STORE_CONTACT.email}`}>
                    <span className="contact-channel-icon">
                      <Mail size={20} aria-hidden="true" />
                    </span>
                    <span className="contact-channel-text">
                      <strong>{STORE_CONTACT.email}</strong>
                      <span>Best for anything with detail or attachments</span>
                    </span>
                    <ArrowRight size={17} aria-hidden="true" />
                  </a>
                </li>
              </ul>
              <div className="contact-card-foot">
                <MapPin size={15} aria-hidden="true" />
                <span>Online shop delivering inside Dhaka, Bangladesh</span>
              </div>
            </div>

            <div className="contact-compose">
              <h2>Write your message here</h2>
              <p>
                Pick a topic, type your message, and send it from your own
                WhatsApp or email app. Nothing is stored on this site.
              </p>
              <div
                className="contact-topics"
                role="group"
                aria-label="Message topic"
              >
                {TOPICS.map((item) => (
                  <button
                    key={item}
                    type="button"
                    aria-pressed={item === topic}
                    onClick={() => setTopic(item)}
                  >
                    {item}
                  </button>
                ))}
              </div>
              <label className="sr-only" htmlFor={messageId}>
                Your message
              </label>
              <textarea
                id={messageId}
                value={body}
                onChange={(event) => setBody(event.target.value)}
                placeholder={PLACEHOLDERS[topic]}
                rows={5}
              />
              <div className="contact-compose-actions">
                <a
                  className="button button-primary"
                  href={whatsappHref(message)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <Send size={16} aria-hidden="true" /> Send on WhatsApp
                </a>
                <a className="button button-secondary" href={mailHref(topic, body)}>
                  <Mail size={16} aria-hidden="true" /> Send by email
                </a>
              </div>
              <p className="contact-compose-note">
                Asking about an order? Include the order number from{" "}
                <Link href="/account?tab=orders">Order history</Link> so the
                team can find it straight away.
              </p>
            </div>
          </section>

          <section className="section container">
            <div className="section-heading">
              <div>
                <span className="section-kicker">Before you message</span>
                <h2>Some answers are already here</h2>
              </div>
            </div>
            <div className="info-cards">
              <article>
                <ClipboardList aria-hidden="true" />
                <strong>Where is my order?</strong>
                <p>
                  Sign in and open{" "}
                  <Link href="/account?tab=orders">Order history</Link> to see
                  every order you have placed and where it stands right now.
                </p>
              </article>
              <article>
                <Truck aria-hidden="true" />
                <strong>Delivery and charges</strong>
                <p>
                  Coverage, the delivery charge, when it is free, and what to do
                  if something is wrong are all on the{" "}
                  <Link href="/delivery">delivery page</Link>.
                </p>
              </article>
              <article>
                <HelpCircle aria-hidden="true" />
                <strong>Common questions</strong>
                <p>
                  Payment, accounts, and stock are covered in the{" "}
                  <Link href="/#faq">questions shoppers ask</Link> on the
                  homepage, and in the shorter list below.
                </p>
              </article>
            </div>
          </section>

          <section className="section container faq-section" aria-label="Quick answers">
            <div className="section-heading">
              <div>
                <span className="section-kicker">Quick answers</span>
                <h2>The questions we hear most</h2>
              </div>
            </div>
            <div className="faq-list">
              <details className="faq-item">
                <summary>
                  Where do you deliver?
                  <ChevronDown size={18} aria-hidden="true" />
                </summary>
                <p>
                  Inside Dhaka. Addresses outside the city cannot be served at
                  checkout yet.
                </p>
              </details>
              <details className="faq-item">
                <summary>
                  How much is delivery?
                  <ChevronDown size={18} aria-hidden="true" />
                </summary>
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
                      The same charge applies whatever the size of your basket,
                      and it is shown before you place the order.
                    </>
                  )}
                </p>
              </details>
              <details className="faq-item">
                <summary>
                  Can I order in bulk?
                  <ChevronDown size={18} aria-hidden="true" />
                </summary>
                <p>
                  Message the team with what you need and how much. Bulk
                  purchases are arranged directly rather than through the
                  basket.
                </p>
              </details>
              <details className="faq-item">
                <summary>
                  What if something is wrong when it arrives?
                  <ChevronDown size={18} aria-hidden="true" />
                </summary>
                <p>
                  Tell the delivery person before you pay. Anything you do not
                  accept is handled as a return by the store team.
                </p>
              </details>
            </div>
          </section>
        </main>
      )}
    </StorePage>
  );
}
