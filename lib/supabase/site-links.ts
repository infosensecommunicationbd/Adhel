/* The shop's social media addresses and the payment methods it advertises.
 *
 * Both live in one jsonb document (public.site_links) that the portal edits
 * behind a single Save and the storefront footer reads before a session
 * exists. This module owns the shape: it fills missing keys from the
 * defaults, checks the fields the way the editor and the MCP connector both
 * do, and knows which entries are worth showing.
 *
 * Only type imports here, so the node test can load it directly.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "./database.types";

type Client = SupabaseClient<Database>;

export const socialNetworks = [
  { id: "facebook", label: "Facebook", hosts: ["facebook.com", "fb.com", "fb.me"] },
  { id: "instagram", label: "Instagram", hosts: ["instagram.com"] },
  { id: "tiktok", label: "TikTok", hosts: ["tiktok.com"] },
  { id: "youtube", label: "YouTube", hosts: ["youtube.com", "youtu.be"] },
  { id: "x", label: "X (Twitter)", hosts: ["x.com", "twitter.com"] },
  { id: "pinterest", label: "Pinterest", hosts: ["pinterest.com", "pin.it"] },
  { id: "linkedin", label: "LinkedIn", hosts: ["linkedin.com"] },
] as const;

export type SocialNetworkId = (typeof socialNetworks)[number]["id"];

export const paymentMethods = [
  { id: "cashOnDelivery", label: "Cash on delivery" },
  { id: "bkash", label: "bKash" },
  { id: "nagad", label: "Nagad" },
  { id: "rocket", label: "Rocket" },
  { id: "card", label: "Debit / credit card" },
  { id: "bank", label: "Bank transfer" },
] as const;

export type PaymentMethodId = (typeof paymentMethods)[number]["id"];

export type SiteLinks = {
  social: Record<SocialNetworkId, string>;
  payments: Record<PaymentMethodId, boolean>;
};

export const socialUrlMax = 200;

/* What the footer showed before any of this was editable: the two ways the
   checkout can actually be paid, and no social links. */
export const defaultSiteLinks: SiteLinks = {
  social: {
    facebook: "",
    instagram: "",
    tiktok: "",
    youtube: "",
    x: "",
    pinterest: "",
    linkedin: "",
  },
  payments: {
    cashOnDelivery: true,
    bkash: true,
    nagad: false,
    rocket: false,
    card: false,
    bank: false,
  },
};

/* A pasted handle or a bare domain becomes an https address; anything the
   user typed is otherwise kept for validation to judge. */
export function normalizeSocialUrl(value: string): string {
  const text = value.trim();
  if (!text) return "";
  if (/^https?:\/\//i.test(text)) return text;
  return `https://${text.replace(/^\/+/, "")}`;
}

/* Fills any missing key from the defaults, so a document written by an
   older version of the app still renders. Unknown keys are dropped. */
export function toSiteLinks(raw: unknown): SiteLinks {
  const record = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const social = record.social && typeof record.social === "object"
    ? (record.social as Record<string, unknown>)
    : {};
  const payments = record.payments && typeof record.payments === "object"
    ? (record.payments as Record<string, unknown>)
    : {};
  const result: SiteLinks = {
    social: { ...defaultSiteLinks.social },
    payments: { ...defaultSiteLinks.payments },
  };
  for (const network of socialNetworks) {
    const value = social[network.id];
    result.social[network.id] = typeof value === "string" ? value.trim().slice(0, socialUrlMax) : "";
  }
  for (const method of paymentMethods) {
    const value = payments[method.id];
    if (typeof value === "boolean") result.payments[method.id] = value;
  }
  return result;
}

export type SiteLinksErrors = Record<string, string>;

/* Field-level problems keyed by path, in the words the editor shows. */
export function validateSiteLinks(links: SiteLinks): SiteLinksErrors {
  const errors: SiteLinksErrors = {};
  for (const network of socialNetworks) {
    const value = links.social[network.id];
    if (!value) continue;
    let host: string | null = null;
    try {
      const url = new URL(value);
      if (url.protocol === "https:" || url.protocol === "http:") host = url.hostname.toLowerCase();
    } catch {
      host = null;
    }
    const matches =
      host !== null &&
      network.hosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
    if (!matches) {
      errors[`social.${network.id}`] =
        `That does not look like a ${network.label} link. Paste the full address, for example https://${network.hosts[0]}/adhelmart.`;
    }
  }
  if (!paymentMethods.some((method) => links.payments[method.id])) {
    errors.payments = "Tick at least one payment method.";
  }
  return errors;
}

export function activeSocialLinks(links: SiteLinks) {
  return socialNetworks
    .filter((network) => links.social[network.id])
    .map((network) => ({ id: network.id, label: network.label, url: links.social[network.id] }));
}

export function enabledPaymentMethods(links: SiteLinks) {
  return paymentMethods.filter((method) => links.payments[method.id]);
}

export function siteLinksEquals(a: SiteLinks, b: SiteLinks): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/* get_site_links is granted to anon so the footer is decided before a
   session exists. An empty document is the floor and maps to the defaults. */
export async function loadSiteLinks(client: Client): Promise<SiteLinks> {
  const { data, error } = await client.rpc("get_site_links");
  if (error) throw new Error(`Unable to load the site links: ${error.message}`);
  return toSiteLinks(data);
}

export async function saveSiteLinks(client: Client, links: SiteLinks): Promise<SiteLinks> {
  const { data, error } = await client.rpc("save_site_links", {
    content: links as unknown as Json,
  });
  if (error) throw new Error(`Unable to save the site links: ${error.message}`);
  return toSiteLinks(data);
}
