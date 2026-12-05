import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  defaultPromoPopup,
  isPromoPopupLive,
  promoPopupEquals,
  promoPopupStatus,
  promoPopupVersion,
  toPromoPopup,
  validatePromoPopup,
} from "../lib/supabase/promo-popup.ts";

/* The pop-up offer. These tests are about the window — the owner's rule is
   that it turns itself off once the time is up — and about what survives a
   partial or hand-edited document. */

const picture = (n) => ({
  id: `s${n}`,
  image: { url: `https://cdn.example/${n}.jpg`, path: `popup/${n}.jpg` },
  linkUrl: "",
  alt: "",
});

const hour = 60 * 60 * 1000;
const now = Date.parse("2026-09-05T12:00:00Z");
const iso = (offsetHours) => new Date(now + offsetHours * hour).toISOString();

test("a shop that never saved a pop-up shows nothing", () => {
  assert.ok(promoPopupEquals(toPromoPopup({}), defaultPromoPopup));
  assert.ok(promoPopupEquals(toPromoPopup(null), defaultPromoPopup));
  assert.equal(isPromoPopupLive(defaultPromoPopup, now), false);
  assert.equal(promoPopupStatus(defaultPromoPopup, now), "off");
});

test("the pop-up opens inside its window and turns itself off after it", () => {
  const popup = toPromoPopup({
    enabled: true,
    startsAt: iso(-1),
    endsAt: iso(2),
    slides: [picture(1), picture(2)],
  });
  assert.equal(isPromoPopupLive(popup, now), true);
  assert.equal(promoPopupStatus(popup, now), "live");
  /* Before the start: scheduled, not shown. */
  assert.equal(isPromoPopupLive(popup, now - 2 * hour), false);
  assert.equal(promoPopupStatus(popup, now - 2 * hour), "scheduled");
  /* At and after the end: gone, with nothing switched off by hand. */
  assert.equal(isPromoPopupLive(popup, now + 2 * hour), false);
  assert.equal(promoPopupStatus(popup, now + 2 * hour), "ended");
  assert.equal(isPromoPopupLive(popup, now + 3 * hour), false);
});

test("either bound is optional and a switched-off pop-up never shows", () => {
  const open = toPromoPopup({ enabled: true, slides: [picture(1)] });
  assert.equal(isPromoPopupLive(open, now), true);
  const off = toPromoPopup({ enabled: false, slides: [picture(1)] });
  assert.equal(isPromoPopupLive(off, now), false);
  const empty = toPromoPopup({ enabled: true, slides: [] });
  assert.equal(isPromoPopupLive(empty, now), false);
});

test("a malformed document falls back instead of breaking the homepage", () => {
  const popup = toPromoPopup({
    enabled: "yes",
    startsAt: "not a date",
    intervalMs: 50,
    couponCode: "  save10 ",
    slides: [picture(1), "junk", { image: { url: "" } }, null, { image: { url: "https://cdn.example/x.jpg" } }],
  });
  assert.equal(popup.enabled, false);
  assert.equal(popup.startsAt, null);
  /* Too fast to read is clamped to the floor, not honoured. */
  assert.equal(popup.intervalMs, 1000);
  assert.equal(popup.couponCode, "SAVE10");
  assert.equal(popup.slides.length, 2);
  assert.equal(popup.slides[1].id, "slide-5");
});

test("the editor refuses a window that ends before it starts and a live pop-up with no pictures", () => {
  const backwards = toPromoPopup({
    enabled: true,
    startsAt: iso(2),
    endsAt: iso(1),
    slides: [picture(1)],
  });
  assert.equal(validatePromoPopup(backwards).endsAt, "The end has to come after the start.");

  const bare = toPromoPopup({ enabled: true });
  assert.match(validatePromoPopup(bare).slides, /at least one picture/);

  /* Switched off, a half-written pop-up is fine to save. */
  assert.deepEqual(validatePromoPopup(toPromoPopup({ enabled: false })), {});

  const badLink = toPromoPopup({
    enabled: true,
    slides: [{ ...picture(1), linkUrl: "javascript:alert(1)" }],
  });
  assert.match(validatePromoPopup(badLink)["slides.0.linkUrl"], /needs to be a page/);
});

test("a shopper who closed one campaign still sees the next", () => {
  const first = toPromoPopup({ enabled: true, slides: [picture(1)] });
  const same = toPromoPopup({ enabled: true, slides: [picture(1)] });
  const next = toPromoPopup({ enabled: true, slides: [picture(2)] });
  const rescheduled = toPromoPopup({ enabled: true, startsAt: iso(-1), slides: [picture(1)] });
  const withCoupon = toPromoPopup({ enabled: true, couponCode: "EID10", slides: [picture(1)] });
  assert.equal(promoPopupVersion(first), promoPopupVersion(same));
  assert.notEqual(promoPopupVersion(first), promoPopupVersion(next));
  assert.notEqual(promoPopupVersion(first), promoPopupVersion(rescheduled));
  /* A coupon coming or going is not a new campaign: the storefront blanks a
     lapsed code, and that must not reopen the pop-up for a shopper who
     already closed it. */
  assert.equal(promoPopupVersion(first), promoPopupVersion(withCoupon));
});

/* The storefront must never put the pop-up in the server HTML: whether it
   opens depends on the clock and on what this shopper already closed. */
test("the pop-up is decided in the browser, after the page settles", async () => {
  const source = await readFile(new URL("../app/promo-popup.tsx", import.meta.url), "utf8");
  assert.match(source, /if \(!open \|\| !count\) return null;/);
  assert.match(source, /sessionStorage/);
  assert.match(source, /Escape/);
  assert.match(source, /scroll-locked/);
  /* The slide timer and the end-of-offer timer are both there. */
  assert.match(source, /setInterval/);
  assert.match(source, /popup\.endsAt/);
});
