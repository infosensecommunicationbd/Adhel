/* The editable homepage blocks below the product grid: the ordering steps,
   the promise banner, the delivery offer banner, the questions, and the
   contact band. Every word and picture in them is owned by the staff portal
   through one jsonb document, so a wording change never needs a deploy.

   Like hero-banner.ts this module carries no "use client" directive:
   app/page.tsx is a server component and reads the content directly so it is
   in the first HTML response. It also has no runtime imports, so the unit
   tests can load it the way they load app/data.ts.

   Delivery figures are never typed into the copy. The text carries the two
   tokens below and the storefront fills them from the delivery settings
   checkout charges from, so a fee changed in Settings > Delivery updates every
   sentence that quotes it. The built-in wording uses only the fee token: the
   shop does not offer free delivery, so nothing here may promise it. */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "./database.types";

type Client = SupabaseClient<Database>;

export const DELIVERY_FEE_TOKEN = "{delivery_fee}";
export const FREE_DELIVERY_TOKEN = "{free_delivery_threshold}";

/* url is what the storefront renders; path is the storage object key behind
   an uploaded picture, so replacing it can also delete the file. A picture
   served from the site's own /public folder or an outside host has no path. */
export type HomepageImage = { url: string; path: string | null };
export type HomepageStep = { title: string; text: string };
export type HomepageFaqItem = { question: string; answer: string };

export type HomepageStepsBlock = {
  enabled: boolean;
  kicker: string;
  title: string;
  linkText: string;
  linkUrl: string;
  items: HomepageStep[];
};

/* images empty means "use the shop's own product photos", which is what the
   block did before it was editable. */
export type HomepagePromiseBlock = {
  enabled: boolean;
  kicker: string;
  title: string;
  text: string;
  primaryText: string;
  primaryUrl: string;
  secondaryText: string;
  secondaryUrl: string;
  images: HomepageImage[];
};

export type HomepageOfferBlock = {
  enabled: boolean;
  kicker: string;
  title: string;
  text: string;
  buttonText: string;
  buttonUrl: string;
  image: HomepageImage | null;
};

export type HomepageFaqBlock = {
  enabled: boolean;
  kicker: string;
  title: string;
  items: HomepageFaqItem[];
};

/* The number and email are not here on purpose: they live in
   lib/store-contact.ts, which the assistant and the search listings read too,
   so the band can never show a number the assistant would not give. */
export type HomepageContactBlock = {
  enabled: boolean;
  kicker: string;
  title: string;
  text: string;
};

export type HomepageContent = {
  steps: HomepageStepsBlock;
  promise: HomepagePromiseBlock;
  offer: HomepageOfferBlock;
  faq: HomepageFaqBlock;
  contact: HomepageContactBlock;
};

export const homepageTextLimits = {
  kicker: 40,
  title: 120,
  text: 400,
  button: 40,
  stepTitle: 80,
  stepText: 300,
  question: 160,
  answer: 600,
} as const;

export const homepageStepsMax = 6;
export const homepageFaqMax = 12;
export const homepagePromiseImagesMax = 4;

/* What the homepage showed before any of this was editable, so an
   unconfigured database renders the same page it always did. */
export const defaultHomepageContent: HomepageContent = {
  steps: {
    enabled: true,
    kicker: "From basket to doorstep",
    title: "How ordering works",
    linkText: "Delivery details",
    linkUrl: "/delivery",
    items: [
      {
        title: "Fill your basket",
        text: "Prices and stock come straight from the shop’s live catalog, so what you see is what is on the shelf.",
      },
      {
        title: "Give your Dhaka address",
        text: `Delivery is ${DELIVERY_FEE_TOKEN} per order. The charge is shown before you place the order.`,
      },
      {
        title: "The shop packs it",
        text: "Your order moves through the store’s own workflow, and its status stays visible in your order history.",
      },
      {
        title: "Pay on delivery",
        text: "Pay cash when your order is in your hands, or pay with bKash at checkout.",
      },
    ],
  },
  promise: {
    enabled: true,
    kicker: "The Adhel promise",
    title: "Honest essentials. Clear prices. Better everyday shopping.",
    text: "Fresh groceries and household needs, stocked and priced from the same catalog your Adhel team manages in the staff portal.",
    primaryText: "Start shopping",
    primaryUrl: "#shop",
    secondaryText: "See all deals",
    secondaryUrl: "/deals",
    images: [],
  },
  /* The shop does not offer free delivery, so the built-in banner sells the
     flat charge rather than a threshold. Staff can still write
     {free_delivery_threshold} into this copy from Settings > Page content if
     the offer is ever switched back on in Settings > Delivery. */
  offer: {
    enabled: true,
    kicker: "Dhaka delivery",
    title: `Delivered to your door for ${DELIVERY_FEE_TOKEN} per order`,
    text: `One flat delivery charge inside Dhaka, whatever the size of your basket. Pay in cash on arrival or by bKash at checkout.`,
    buttonText: "Shop the deals",
    buttonUrl: "/deals",
    image: { url: "/banners/aci-pure-promo.webp", path: null },
  },
  faq: {
    enabled: true,
    kicker: "Good to know",
    title: "Questions shoppers ask",
    items: [
      {
        question: "Where do you deliver?",
        answer: "Inside Dhaka. Addresses outside the city cannot be served at checkout yet.",
      },
      {
        question: "How much is delivery?",
        answer: `${DELIVERY_FEE_TOKEN} per order, inside Dhaka, whatever the size of your basket. The charge is shown before you place the order.`,
      },
      {
        question: "How do I pay?",
        answer: "Cash on delivery or bKash. With cash, nothing is charged before the order arrives; with bKash, you send the amount and enter the transaction ID at checkout. No card or Nagad payment at this time.",
      },
      {
        question: "Are the prices and stock up to date?",
        answer: "Yes. Every price and stock figure is read live from the shop’s own inventory, so what the site shows is what is on the shelf.",
      },
      {
        question: "Do I need an account to order?",
        answer: "You can browse and order without one. Seeing your order history needs an account, which takes a minute to create.",
      },
      {
        question: "What if something is wrong when it arrives?",
        answer: "Tell the delivery person before you pay. Anything you do not accept is handled as a return by the store team.",
      },
    ],
  },
  contact: {
    enabled: true,
    kicker: "Need a hand?",
    title: "Talk to the Adhel team",
    text: "A question about an order, a product you cannot find, or a bulk purchase — message the shop directly on WhatsApp or by email.",
  },
};

/* Same rule as safeHeroButtonUrl in hero-banner.ts, repeated here rather
   than imported so this module stays loadable by the unit tests: a fragment,
   an in-site path, or an http(s) address; anything else is "no link". */
export function safeLinkUrl(value: string): string {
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

/* Where a picture may come from: the site's own files, an http(s) host, or
   the editor's not-yet-uploaded preview. */
export function safeImageUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("blob:")) return true;
  return safeLinkUrl(trimmed) !== "" && !trimmed.startsWith("#");
}

/* The figures are handed in already formatted so this module needs no
   runtime import of the money formatter. */
export function fillHomepageText(
  text: string,
  figures: { deliveryFee: string; freeDeliveryThreshold: string },
): string {
  return text
    .replaceAll(DELIVERY_FEE_TOKEN, figures.deliveryFee)
    .replaceAll(FREE_DELIVERY_TOKEN, figures.freeDeliveryThreshold);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function str(value: unknown, fallback: string, limit: number): string {
  return typeof value === "string" ? value.slice(0, limit) : fallback;
}

function flag(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function toImage(value: unknown): HomepageImage | null {
  if (!isRecord(value)) return null;
  const url = typeof value.url === "string" ? value.url.trim() : "";
  if (!url) return null;
  const path = typeof value.path === "string" && value.path ? value.path : null;
  return { url, path };
}

function toImages(value: unknown, fallback: HomepageImage[]): HomepageImage[] {
  if (!Array.isArray(value)) return fallback;
  return value
    .map(toImage)
    .filter((image): image is HomepageImage => image !== null)
    .slice(0, homepagePromiseImagesMax);
}

function toSteps(value: unknown, fallback: HomepageStep[]): HomepageStep[] {
  if (!Array.isArray(value)) return fallback;
  return value
    .filter(isRecord)
    .map((item) => ({
      title: str(item.title, "", homepageTextLimits.stepTitle),
      text: str(item.text, "", homepageTextLimits.stepText),
    }))
    .slice(0, homepageStepsMax);
}

function toFaqItems(
  value: unknown,
  fallback: HomepageFaqItem[],
): HomepageFaqItem[] {
  if (!Array.isArray(value)) return fallback;
  return value
    .filter(isRecord)
    .map((item) => ({
      question: str(item.question, "", homepageTextLimits.question),
      answer: str(item.answer, "", homepageTextLimits.answer),
    }))
    .slice(0, homepageFaqMax);
}

/* Fills a stored document out against the defaults, key by key. A document
   saved by an older editor, or edited by hand, still renders every block;
   a key it did not carry keeps the built-in wording. Nothing here throws:
   a malformed value falls back rather than taking the homepage down. */
export function toHomepageContent(payload: unknown): HomepageContent {
  const source = isRecord(payload) ? payload : {};
  const d = defaultHomepageContent;
  const L = homepageTextLimits;

  const steps = isRecord(source.steps) ? source.steps : {};
  const promise = isRecord(source.promise) ? source.promise : {};
  const offer = isRecord(source.offer) ? source.offer : {};
  const faq = isRecord(source.faq) ? source.faq : {};
  const contact = isRecord(source.contact) ? source.contact : {};

  return {
    steps: {
      enabled: flag(steps.enabled, d.steps.enabled),
      kicker: str(steps.kicker, d.steps.kicker, L.kicker),
      title: str(steps.title, d.steps.title, L.title),
      linkText: str(steps.linkText, d.steps.linkText, L.button),
      linkUrl: str(steps.linkUrl, d.steps.linkUrl, 2048),
      items: toSteps(steps.items, d.steps.items),
    },
    promise: {
      enabled: flag(promise.enabled, d.promise.enabled),
      kicker: str(promise.kicker, d.promise.kicker, L.kicker),
      title: str(promise.title, d.promise.title, L.title),
      text: str(promise.text, d.promise.text, L.text),
      primaryText: str(promise.primaryText, d.promise.primaryText, L.button),
      primaryUrl: str(promise.primaryUrl, d.promise.primaryUrl, 2048),
      secondaryText: str(
        promise.secondaryText,
        d.promise.secondaryText,
        L.button,
      ),
      secondaryUrl: str(promise.secondaryUrl, d.promise.secondaryUrl, 2048),
      images: toImages(promise.images, d.promise.images),
    },
    offer: {
      enabled: flag(offer.enabled, d.offer.enabled),
      kicker: str(offer.kicker, d.offer.kicker, L.kicker),
      title: str(offer.title, d.offer.title, L.title),
      text: str(offer.text, d.offer.text, L.text),
      buttonText: str(offer.buttonText, d.offer.buttonText, L.button),
      buttonUrl: str(offer.buttonUrl, d.offer.buttonUrl, 2048),
      /* An explicit null means "no picture"; an absent key keeps the default. */
      image: "image" in offer ? toImage(offer.image) : d.offer.image,
    },
    faq: {
      enabled: flag(faq.enabled, d.faq.enabled),
      kicker: str(faq.kicker, d.faq.kicker, L.kicker),
      title: str(faq.title, d.faq.title, L.title),
      items: toFaqItems(faq.items, d.faq.items),
    },
    contact: {
      enabled: flag(contact.enabled, d.contact.enabled),
      kicker: str(contact.kicker, d.contact.kicker, L.kicker),
      title: str(contact.title, d.contact.title, L.title),
      text: str(contact.text, d.contact.text, L.text),
    },
  };
}

export type HomepageContentErrors = Record<string, string>;

/* Field-level problems keyed by path, in the words the editor shows. Only a
   block that is switched on is checked: a hidden block may be half-written. */
export function validateHomepageContent(
  content: HomepageContent,
): HomepageContentErrors {
  const errors: HomepageContentErrors = {};
  const need = (key: string, value: string, label: string) => {
    if (!value.trim()) errors[key] = `${label} is required.`;
  };
  const link = (key: string, text: string, url: string, label: string) => {
    if (text.trim() && !safeLinkUrl(url)) {
      errors[key] =
        `${label} needs a link: a page on this site such as /deals, a section such as #shop, or an https:// address.`;
    }
  };

  const { steps, promise, offer, faq, contact } = content;

  if (steps.enabled) {
    need("steps.title", steps.title, "The steps heading");
    link("steps.linkUrl", steps.linkText, steps.linkUrl, "The steps link");
    if (!steps.items.length) {
      errors["steps.items"] = "Add at least one step, or hide the block.";
    } else if (steps.items.length > homepageStepsMax) {
      errors["steps.items"] = `Keep to ${homepageStepsMax} steps.`;
    }
    steps.items.forEach((item, index) => {
      need(`steps.items.${index}.title`, item.title, `Step ${index + 1} title`);
    });
  }

  if (promise.enabled) {
    need("promise.title", promise.title, "The promise heading");
    link(
      "promise.primaryUrl",
      promise.primaryText,
      promise.primaryUrl,
      "The first button",
    );
    link(
      "promise.secondaryUrl",
      promise.secondaryText,
      promise.secondaryUrl,
      "The second button",
    );
    if (promise.images.length > homepagePromiseImagesMax) {
      errors["promise.images"] =
        `Keep to ${homepagePromiseImagesMax} pictures.`;
    } else if (!promise.images.every((image) => safeImageUrl(image.url))) {
      errors["promise.images"] = "A picture needs an https:// image address.";
    }
  }

  if (offer.enabled) {
    need("offer.title", offer.title, "The offer heading");
    link("offer.buttonUrl", offer.buttonText, offer.buttonUrl, "The button");
    if (offer.image && !safeImageUrl(offer.image.url)) {
      errors["offer.image"] = "The picture needs an https:// image address.";
    }
  }

  if (faq.enabled) {
    need("faq.title", faq.title, "The questions heading");
    if (!faq.items.length) {
      errors["faq.items"] = "Add at least one question, or hide the block.";
    } else if (faq.items.length > homepageFaqMax) {
      errors["faq.items"] = `Keep to ${homepageFaqMax} questions.`;
    }
    faq.items.forEach((item, index) => {
      need(`faq.items.${index}.question`, item.question, `Question ${index + 1}`);
      need(`faq.items.${index}.answer`, item.answer, `Answer ${index + 1}`);
    });
  }

  if (contact.enabled) {
    need("contact.title", contact.title, "The contact heading");
  }

  return errors;
}

/* Both sides are built by toHomepageContent, so their key order matches and a
   string comparison is an exact structural one. */
export function homepageContentEquals(
  a: HomepageContent,
  b: HomepageContent,
): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/* get_homepage_content is granted to anon so the blocks render before a
   session exists. An empty document is the floor, and it maps to the
   built-in wording. */
export async function loadHomepageContent(
  client: Client,
): Promise<HomepageContent> {
  const { data, error } = await client.rpc("get_homepage_content");
  if (error) {
    throw new Error(`Unable to load the homepage content: ${error.message}`);
  }
  return toHomepageContent(data);
}

/* One call replaces the whole document, behind the editor's single Save
   button, so a shopper never sees a half-applied edit. */
export async function saveHomepageContent(
  client: Client,
  content: HomepageContent,
): Promise<HomepageContent> {
  const { data, error } = await client.rpc("save_homepage_content", {
    content: content as unknown as Json,
  });
  if (error) {
    throw new Error(`Unable to save the homepage content: ${error.message}`);
  }
  return toHomepageContent(data);
}
