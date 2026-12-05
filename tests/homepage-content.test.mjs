import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  DELIVERY_FEE_TOKEN,
  FREE_DELIVERY_TOKEN,
  defaultHomepageContent,
  fillHomepageText,
  homepageContentEquals,
  homepageStepsMax,
  safeImageUrl,
  safeLinkUrl,
  toHomepageContent,
  validateHomepageContent,
} from "../lib/supabase/homepage-content.ts";

/* The editable blocks below the homepage grid. The document is the staff's
   words, so these tests are about what survives a partial or hand-edited
   save, and what the editor and the connector refuse. */

test("the built-in wording is complete and valid", () => {
  assert.deepEqual(validateHomepageContent(defaultHomepageContent), {});
  /* An empty document — a shop that never saved — is the built-in wording. */
  assert.ok(homepageContentEquals(toHomepageContent({}), defaultHomepageContent));
  assert.ok(homepageContentEquals(toHomepageContent(null), defaultHomepageContent));
});

test("a partial document keeps the built-in wording for what it leaves out", () => {
  const content = toHomepageContent({
    promise: { title: "Our word", images: [{ url: "https://cdn.example/a.jpg", path: "homepage/a.jpg" }] },
    contact: { enabled: false },
  });
  assert.equal(content.promise.title, "Our word");
  assert.equal(content.promise.text, defaultHomepageContent.promise.text);
  assert.deepEqual(content.promise.images, [
    { url: "https://cdn.example/a.jpg", path: "homepage/a.jpg" },
  ]);
  assert.equal(content.contact.enabled, false);
  assert.equal(content.contact.title, defaultHomepageContent.contact.title);
  assert.deepEqual(content.steps, defaultHomepageContent.steps);
});

test("a malformed value falls back instead of breaking the page", () => {
  const content = toHomepageContent({
    steps: { title: 42, items: [{ title: "Only me" }, "junk", null] },
    offer: { image: null },
    faq: { items: "not a list" },
  });
  assert.equal(content.steps.title, defaultHomepageContent.steps.title);
  assert.deepEqual(content.steps.items, [{ title: "Only me", text: "" }]);
  /* An explicit null removes the offer picture; an absent key would keep it. */
  assert.equal(content.offer.image, null);
  assert.deepEqual(content.faq.items, defaultHomepageContent.faq.items);
});

test("delivery figures are filled from tokens, never typed in", () => {
  assert.match(defaultHomepageContent.offer.title, /\{delivery_fee\}/);
  /* Free delivery is switched off, so the built-in wording must not promise
     it in any block — not even through the threshold token. */
  assert.doesNotMatch(
    JSON.stringify(defaultHomepageContent),
    /free deliver|free from|becomes free|\{free_delivery_threshold\}/i,
  );
  const filled = fillHomepageText(
    `Pay ${DELIVERY_FEE_TOKEN}, free from ${FREE_DELIVERY_TOKEN}. ${DELIVERY_FEE_TOKEN} again.`,
    { deliveryFee: "৳60", freeDeliveryThreshold: "৳1,500" },
  );
  assert.equal(filled, "Pay ৳60, free from ৳1,500. ৳60 again.");
});

test("a shown block needs its heading, its items, and safe links", () => {
  const broken = toHomepageContent({
    steps: { title: " ", linkText: "More", linkUrl: "javascript:alert(1)", items: [{ title: "", text: "x" }] },
    faq: { items: [{ question: "Q?", answer: " " }] },
    offer: { buttonText: "Go", buttonUrl: "//evil.example", image: { url: "#nope", path: null } },
  });
  const errors = validateHomepageContent(broken);
  assert.ok(errors["steps.title"]);
  assert.ok(errors["steps.linkUrl"]);
  assert.ok(errors["steps.items.0.title"]);
  assert.ok(errors["faq.items.0.answer"]);
  assert.ok(errors["offer.buttonUrl"]);
  assert.ok(errors["offer.image"]);
});

test("a hidden block is not checked, and an empty list is refused only when shown", () => {
  const hidden = toHomepageContent({
    steps: { enabled: false, title: "", items: [] },
    faq: { enabled: true, items: [] },
  });
  const errors = validateHomepageContent(hidden);
  assert.equal(errors["steps.title"], undefined);
  assert.equal(errors["steps.items"], undefined);
  assert.ok(errors["faq.items"]);
});

test("lists are capped at the limits the editor enforces", () => {
  const many = toHomepageContent({
    steps: {
      items: Array.from({ length: homepageStepsMax + 3 }, (_, i) => ({ title: `S${i}`, text: "" })),
    },
  });
  assert.equal(many.steps.items.length, homepageStepsMax);
});

test("links and pictures accept the site, a section, or https, and nothing else", () => {
  assert.equal(safeLinkUrl("/deals"), "/deals");
  assert.equal(safeLinkUrl("#shop"), "#shop");
  assert.equal(safeLinkUrl("https://example.com/x"), "https://example.com/x");
  assert.equal(safeLinkUrl("javascript:alert(1)"), "");
  assert.equal(safeLinkUrl("//host/path"), "");
  assert.equal(safeImageUrl("/banners/aci-pure-promo.png"), true);
  assert.equal(safeImageUrl("https://cdn.example/a.jpg"), true);
  assert.equal(safeImageUrl("blob:http://localhost/abc"), true);
  assert.equal(safeImageUrl("#shop"), false);
  assert.equal(safeImageUrl("data:image/png;base64,AAAA"), false);
});

test("the homepage content editor is wired into the administration shell", async () => {
  const [source, section, storefront, tools] = await Promise.all([
    readFile(new URL("../app/staff-portal/page.tsx", import.meta.url), "utf8"),
    readFile(
      new URL("../app/staff-portal/homepage-content-section.tsx", import.meta.url),
      "utf8",
    ),
    readFile(new URL("../app/storefront.tsx", import.meta.url), "utf8"),
    readFile(new URL("../lib/mcp/tools.ts", import.meta.url), "utf8"),
  ]);

  assert.match(source, /label: "Page content"/);
  assert.match(source, /<HomepageContentSection/);
  assert.match(source, /Discard unsaved homepage content changes\?/);
  assert.match(source, /Homepage content has nothing to export/);

  assert.match(section, /loadHomepageContent/);
  assert.match(section, /saveHomepageContent/);
  assert.match(section, /validateHomepageContent/);
  assert.match(section, /uploadHomepageImage/);

  /* The storefront renders the document, not a copy of the wording. */
  assert.match(storefront, /fillHomepageText/);
  assert.doesNotMatch(storefront, /Questions shoppers ask/);

  /* The connector keeps step with the portal. */
  assert.match(tools, /name: "get_homepage_content"/);
  assert.match(tools, /name: "save_homepage_content"/);
  /* Pictures too: the portal uploads them, so the connector must be able to. */
  assert.match(tools, /name: "set_homepage_offer_image"/);
  assert.match(tools, /name: "add_homepage_promise_image"/);
  assert.match(tools, /name: "remove_homepage_promise_image"/);
  assert.match(tools, /name: "set_hero_slide_image"/);
  assert.match(tools, /name: "add_hero_slide"/);
});
