/* The promotional pop-up: a picture-only offer that opens in the middle of
   the homepage when a shopper arrives. Two or three slides that change on
   their own, a close button, and — when the shop wants one shown — a coupon
   code to copy. Staff own every part of it from the portal, so no offer ever
   needs a deploy, and none outlives its end.

   Like homepage-content.ts this module carries no "use client" directive and
   no runtime imports: app/page.tsx is a server component and reads the
   pop-up directly, and the unit tests load it the way they load app/data.ts.

   The schedule is kept in UTC ISO strings and compared as instants, so a
   window set from a phone in Dhaka and read by a server in another region
   opens and closes at the same moment for everyone. */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "./database.types";

type Client = SupabaseClient<Database>;

/* url is what the storefront renders; path is the storage object key behind
   an uploaded picture, so replacing it can also delete the file. */
export type PromoImage = { url: string; path: string | null };

export type PromoPopupSlide = {
  id: string;
  image: PromoImage;
  /* Where a tap on the picture goes. Empty means the picture is not a link. */
  linkUrl: string;
  /* Read out by a screen reader in place of the picture. */
  alt: string;
};

export type PromoPopup = {
  enabled: boolean;
  /* Both are UTC ISO 8601 instants, or null for "no bound". */
  startsAt: string | null;
  endsAt: string | null;
  /* How long each slide stays before the next one slides in. */
  intervalMs: number;
  /* A coupon code shown under the pictures with a Copy button. Empty means
     none. The storefront only prints it while the coupon itself is valid,
     so an expired code never reaches a shopper. */
  couponCode: string;
  slides: PromoPopupSlide[];
};

/* Two or three pictures is what the owner asked for; a fourth is allowed
   for a campaign that needs it, and that is the ceiling — a pop-up is not
   a catalog. */
export const promoPopupSlidesMax = 4;
export const promoPopupIntervalMin = 1000;
export const promoPopupIntervalMax = 30000;
export const promoPopupAltLimit = 120;
export const promoCouponCodeLimit = 32;

/* Off, empty, unscheduled: a shop that never saved a pop-up shows nothing. */
export const defaultPromoPopup: PromoPopup = {
  enabled: false,
  startsAt: null,
  endsAt: null,
  intervalMs: 2000,
  couponCode: "",
  slides: [],
};

/* Same rule as safeLinkUrl in homepage-content.ts, repeated here rather than
   imported so this module stays free of runtime imports: a fragment, an
   in-site path, or an http(s) address; anything else is "no link". */
export function safePromoLinkUrl(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("#")) return trimmed;
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return trimmed;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:"
      ? trimmed
      : "";
  } catch {
    return "";
  }
}

/* Where a picture may come from: an http(s) host, the site's own files, or
   the editor's not-yet-uploaded preview. */
export function safePromoImageUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("blob:")) return true;
  return safePromoLinkUrl(trimmed) !== "" && !trimmed.startsWith("#");
}

/* Coupon codes are compared case-insensitively everywhere, so they are kept
   upper-case and without surrounding space from the moment they are typed. */
export function normalizeCouponCode(value: string): string {
  return value.trim().toUpperCase().slice(0, promoCouponCodeLimit);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/* An instant, or null. Anything that does not parse as a date is treated as
   "no bound" rather than as a bound at the epoch, which would silently open
   or close the pop-up. */
function toInstant(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toISOString();
}

function toInterval(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return defaultPromoPopup.intervalMs;
  }
  return Math.min(
    Math.max(Math.round(value), promoPopupIntervalMin),
    promoPopupIntervalMax,
  );
}

function toImage(value: unknown): PromoImage | null {
  if (!isRecord(value)) return null;
  const url = typeof value.url === "string" ? value.url.trim() : "";
  if (!url) return null;
  const path = typeof value.path === "string" && value.path ? value.path : null;
  return { url, path };
}

/* A slide without a picture is dropped rather than rendered as a blank
   frame; an id it lacks is derived from its position so the storefront can
   still key it, and the editor replaces it with a real one on save. */
function toSlides(value: unknown): PromoPopupSlide[] {
  if (!Array.isArray(value)) return [];
  const slides: PromoPopupSlide[] = [];
  value.forEach((entry, index) => {
    if (!isRecord(entry)) return;
    const image = toImage(entry.image);
    if (!image) return;
    slides.push({
      id:
        typeof entry.id === "string" && entry.id.trim()
          ? entry.id.trim()
          : `slide-${index + 1}`,
      image,
      linkUrl: typeof entry.linkUrl === "string" ? entry.linkUrl.trim() : "",
      alt:
        typeof entry.alt === "string"
          ? entry.alt.slice(0, promoPopupAltLimit)
          : "",
    });
  });
  return slides.slice(0, promoPopupSlidesMax);
}

/* Fills a stored document out against the defaults, key by key. Nothing here
   throws: a malformed value falls back rather than taking the homepage down,
   and the fallback for the pop-up as a whole is "off". */
export function toPromoPopup(payload: unknown): PromoPopup {
  const source = isRecord(payload) ? payload : {};
  return {
    enabled: typeof source.enabled === "boolean" ? source.enabled : false,
    startsAt: toInstant(source.startsAt),
    endsAt: toInstant(source.endsAt),
    intervalMs: toInterval(source.intervalMs),
    couponCode:
      typeof source.couponCode === "string"
        ? normalizeCouponCode(source.couponCode)
        : "",
    slides: toSlides(source.slides),
  };
}

export type PromoPopupErrors = Record<string, string>;

/* Field-level problems keyed by path, in the words the editor shows. Only a
   switched-on pop-up needs pictures: a hidden one may be half-written, but a
   window that ends before it starts is wrong either way. */
export function validatePromoPopup(popup: PromoPopup): PromoPopupErrors {
  const errors: PromoPopupErrors = {};

  if (popup.startsAt && popup.endsAt) {
    if (Date.parse(popup.endsAt) <= Date.parse(popup.startsAt)) {
      errors.endsAt = "The end has to come after the start.";
    }
  }

  if (
    popup.intervalMs < promoPopupIntervalMin ||
    popup.intervalMs > promoPopupIntervalMax
  ) {
    errors.intervalMs = "Each slide can stay between 1 and 30 seconds.";
  }

  if (popup.slides.length > promoPopupSlidesMax) {
    errors.slides = `Keep to ${promoPopupSlidesMax} pictures.`;
  }

  popup.slides.forEach((slide, index) => {
    if (!safePromoImageUrl(slide.image.url)) {
      errors[`slides.${index}.image`] = "Add a picture.";
    }
    if (slide.linkUrl.trim() && !safePromoLinkUrl(slide.linkUrl)) {
      errors[`slides.${index}.linkUrl`] =
        "The link needs to be a page on this site such as /deals, a section such as #shop, or an https:// address.";
    }
  });

  if (popup.couponCode && !/^[A-Z0-9_-]+$/.test(popup.couponCode)) {
    errors.couponCode = "A coupon code uses letters, numbers, - and _ only.";
  }

  if (popup.enabled && !popup.slides.length) {
    errors.slides = "Add at least one picture, or switch the pop-up off.";
  }

  return errors;
}

/* Whether the pop-up should open for a shopper arriving at this instant.
   Both bounds are optional; an ended window is the case the owner asked
   for — the pop-up turns itself off once the time is up. */
export function isPromoPopupLive(popup: PromoPopup, now: number): boolean {
  if (!popup.enabled || !popup.slides.length) return false;
  if (popup.startsAt && Date.parse(popup.startsAt) > now) return false;
  if (popup.endsAt && Date.parse(popup.endsAt) <= now) return false;
  return true;
}

export type PromoPopupStatus = "off" | "scheduled" | "live" | "ended";

/* The one-word state the editor shows beside the schedule. */
export function promoPopupStatus(popup: PromoPopup, now: number): PromoPopupStatus {
  if (!popup.enabled || !popup.slides.length) return "off";
  if (popup.endsAt && Date.parse(popup.endsAt) <= now) return "ended";
  if (popup.startsAt && Date.parse(popup.startsAt) > now) return "scheduled";
  return "live";
}

/* A shopper who closed the pop-up should not meet it again in the same
   visit — but a new campaign should show even if an old one was closed. The
   key changes whenever the pictures, the coupon, or the window do. */
export function promoPopupVersion(popup: PromoPopup): string {
  return [
    popup.startsAt ?? "",
    popup.endsAt ?? "",
    /* Not the coupon: the storefront blanks a lapsed code, and that must
       not reopen the pop-up for a shopper who already closed it. */
    ...popup.slides.map((slide) => slide.image.url),
  ].join("|");
}

/* Both sides are built by toPromoPopup, so their key order matches and a
   string comparison is an exact structural one. */
export function promoPopupEquals(a: PromoPopup, b: PromoPopup): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/* get_promo_popup is granted to anon so the pop-up is decided before a
   session exists. An empty document is the floor, and it maps to "off". */
export async function loadPromoPopup(client: Client): Promise<PromoPopup> {
  const { data, error } = await client.rpc("get_promo_popup");
  if (error) {
    throw new Error(`Unable to load the pop-up offer: ${error.message}`);
  }
  return toPromoPopup(data);
}

/* One call replaces the whole document, behind the editor's single Save
   button, so a shopper never sees a half-applied edit. */
export async function savePromoPopup(
  client: Client,
  popup: PromoPopup,
): Promise<PromoPopup> {
  const { data, error } = await client.rpc("save_promo_popup", {
    content: popup as unknown as Json,
  });
  if (error) {
    throw new Error(`Unable to save the pop-up offer: ${error.message}`);
  }
  return toPromoPopup(data);
}
