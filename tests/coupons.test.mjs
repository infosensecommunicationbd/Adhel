import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  couponDiscount,
  couponStatus,
  couponStatusMessage,
  formatCouponBenefit,
  formatCouponBenefitPhrase,
  formatCouponOfferLine,
  formatCouponRules,
  normalizeCouponCode,
  toCouponCheck,
  toPromoCouponOffer,
  validateCouponInput,
} from "../lib/supabase/coupons.ts";
import { calculateCommerceTotals } from "../lib/commerce-totals.ts";

const hour = 60 * 60 * 1000;
const now = Date.parse("2026-09-05T12:00:00Z");
const iso = (offsetHours) => new Date(now + offsetHours * hour).toISOString();

const coupon = (changes = {}) => ({
  code: "SAVE10",
  kind: "percent",
  value: 10,
  minSubtotal: 0,
  startsAt: null,
  endsAt: null,
  isActive: true,
  maxUses: null,
  timesUsed: 0,
  note: "",
  firstOrderOnly: false,
  maxDiscount: null,
  ...changes,
});

test("a percentage takes its share and a flat amount takes itself, never more than the basket", () => {
  assert.equal(couponDiscount({ kind: "percent", value: 10 }, 1250), 125);
  assert.equal(couponDiscount({ kind: "flat", value: 100 }, 1250), 100);
  /* A flat coupon larger than the basket empties it and no more. */
  assert.equal(couponDiscount({ kind: "flat", value: 500 }, 320), 320);
  assert.equal(couponDiscount({ kind: "percent", value: 100 }, 320), 320);
  /* Rounded the way numeric(14,2) rounds. */
  assert.equal(couponDiscount({ kind: "percent", value: 15 }, 333.33), 50);
  assert.equal(couponDiscount({ kind: "percent", value: 12.5 }, 99.99), 12.5);
  assert.equal(couponDiscount({ kind: "percent", value: 10 }, 0), 0);
});

test("the owner's rule: a percentage cannot exceed 100", () => {
  assert.equal(
    validateCouponInput(coupon({ value: 120 })).value,
    "A percentage cannot be more than 100%.",
  );
  assert.deepEqual(validateCouponInput(coupon({ value: 100 })), {});
  /* A flat amount has no such ceiling. */
  assert.deepEqual(validateCouponInput(coupon({ kind: "flat", value: 500 })), {});
  assert.match(validateCouponInput(coupon({ value: 0 })).value, /more than zero/);
});

test("codes are upper-case, without spaces, and checked for shape", () => {
  assert.equal(normalizeCouponCode("  eid-10 "), "EID-10");
  assert.match(validateCouponInput(coupon({ code: "no spaces" })).code, /no spaces/);
  assert.match(validateCouponInput(coupon({ code: "" })).code, /Give the coupon/);
  assert.deepEqual(validateCouponInput(coupon({ code: "eid_2026" })), {});
});

test("the time limit is honoured in order: off, not yet, expired, used up, too small", () => {
  assert.equal(couponStatus(coupon(), now, 500), "ok");
  assert.equal(couponStatus(coupon({ isActive: false }), now, 500), "inactive");
  assert.equal(couponStatus(coupon({ startsAt: iso(1) }), now, 500), "not_started");
  assert.equal(couponStatus(coupon({ endsAt: iso(-1) }), now, 500), "expired");
  /* At the end instant it is already over. */
  assert.equal(couponStatus(coupon({ endsAt: iso(0) }), now, 500), "expired");
  assert.equal(couponStatus(coupon({ maxUses: 3, timesUsed: 3 }), now, 500), "exhausted");
  assert.equal(couponStatus(coupon({ minSubtotal: 1000 }), now, 500), "min_subtotal");
  /* The pop-up asks without a basket, so the minimum is not held against it. */
  assert.equal(couponStatus(coupon({ minSubtotal: 1000 }), now, null), "ok");
  assert.match(couponStatusMessage("min_subtotal", "৳1,000"), /৳1,000/);
  assert.match(couponStatusMessage("expired"), /expired/);
});

test("a window that ends before it starts is refused", () => {
  const errors = validateCouponInput(coupon({ startsAt: iso(2), endsAt: iso(1) }));
  assert.equal(errors.endsAt, "The end has to come after the start.");
  assert.match(validateCouponInput(coupon({ maxUses: 0 })).maxUses, /at least 1/);
});

test("the database's answer is read defensively", () => {
  const ok = toCouponCheck(
    { status: "ok", code: "SAVE10", kind: "percent", value: 10, discount: 125, min_subtotal: 0, ends_at: null },
    "save10",
  );
  assert.equal(ok.discount, 125);
  const junk = toCouponCheck("nonsense", "save10");
  assert.equal(junk.status, "not_found");
  assert.equal(junk.code, "SAVE10");
  /* A refused code carries no discount whatever the payload says. */
  const refused = toCouponCheck({ status: "expired", discount: 99 }, "x");
  assert.equal(refused.discount, 0);
});

test("the discount comes off the total but never decides the delivery charge", () => {
  /* The offer is switched on here so the test can show a coupon never takes
     it away; the shop itself runs with it off. */
  const settings = {
    deliveryFee: 60,
    freeDeliveryThreshold: 1000,
    freeDeliveryEnabled: true,
  };
  const lines = [{ price: 550, quantity: 2 }];
  const plain = calculateCommerceTotals(lines, settings);
  assert.equal(plain.deliveryFee, 0);
  const withCoupon = calculateCommerceTotals(lines, settings, 200);
  assert.equal(withCoupon.subtotal, 1100);
  assert.equal(withCoupon.discount, 200);
  /* Still free: the basket earned it before the coupon. */
  assert.equal(withCoupon.deliveryFee, 0);
  assert.equal(withCoupon.total, 900);
  /* A discount can never push the total below the delivery charge. */
  const small = calculateCommerceTotals([{ price: 100, quantity: 1 }], settings, 500);
  assert.equal(small.discount, 100);
  assert.equal(small.total, 60);
});

/* The rule the whole feature rests on: the database applies the coupon,
   the browser only previews it. */
test("place_order applies the coupon itself and counts its use", async () => {
  const sql = await readFile(
    new URL("../supabase/migrations/20260905000500_coupons.sql", import.meta.url),
    "utf8",
  );
  assert.match(sql, /coupon_code text default null/);
  assert.match(sql, /private\.coupon_check\(v_coupon, \(v_result ->> 'subtotal'\)::numeric\)/);
  assert.match(sql, /set times_used = times_used \+ 1/);
  assert.match(sql, /constraint coupons_percent_cap check \(kind <> 'percent' or value <= 100\)/);
  /* The replay path must not count the coupon twice. */
  assert.match(sql, /not coalesce\(\(v_result ->> 'idempotent'\)::boolean, false\)/);
});

test("benefit copy comes from the coupon record, never a hard-coded percent", () => {
  assert.equal(formatCouponBenefit({ kind: "percent", value: 10 }), "10% off");
  assert.equal(formatCouponBenefitPhrase({ kind: "percent", value: 10 }), "10% off your order");
  assert.equal(
    formatCouponOfferLine({ code: "ADHEL2026", kind: "percent", value: 10 }),
    "ADHEL2026 — 10% off",
  );
  assert.equal(formatCouponBenefit({ kind: "flat", value: 100 }), "৳100 off");
  assert.equal(formatCouponRules({ minSubtotal: 0, endsAt: null }), "");
  assert.match(
    formatCouponRules({ minSubtotal: 500, endsAt: null }),
    /Min\. basket ৳500/,
  );
  const check = toCouponCheck(
    { status: "ok", code: "ADHEL2026", kind: "percent", value: 10, discount: 0, min_subtotal: 500, ends_at: "2026-12-31T18:00:00Z" },
    "adhel2026",
  );
  const offer = toPromoCouponOffer(check);
  assert.equal(offer.code, "ADHEL2026");
  assert.equal(offer.benefit, "10% off");
  assert.match(offer.rules, /Min\. basket/);
  assert.match(offer.rules, /Ends/);
  assert.equal(toPromoCouponOffer(toCouponCheck({ status: "expired" }, "x")), null);
});

test("a percentage coupon can be capped: 10% up to ৳50", () => {
  const capped = { kind: "percent", value: 10, maxDiscount: 50 };
  /* Under the cap the percentage decides; over it the cap does. */
  assert.equal(couponDiscount(capped, 200), 20);
  assert.equal(couponDiscount(capped, 500), 50);
  assert.equal(couponDiscount(capped, 501), 50);
  assert.equal(couponDiscount(capped, 5000), 50);
  /* The cap never lifts a discount above the basket. */
  assert.equal(couponDiscount({ kind: "percent", value: 100, maxDiscount: 500 }, 320), 320);
  /* No cap, or a null one, is the old behaviour. */
  assert.equal(couponDiscount({ kind: "percent", value: 10, maxDiscount: null }, 5000), 500);
  assert.equal(couponDiscount({ kind: "percent", value: 10 }, 5000), 500);
  /* A cap is a percentage-coupon concept; a flat coupon ignores it. */
  assert.equal(couponDiscount({ kind: "flat", value: 100, maxDiscount: 50 }, 1000), 100);
});

test("benefit copy states the first-order rule and the cap", () => {
  const coupon = { code: "ADHEL2026", kind: "percent", value: 10, firstOrderOnly: true, maxDiscount: 50 };
  assert.equal(formatCouponOfferLine(coupon), "ADHEL2026 — 10% off your first order, up to ৳50");
  assert.equal(formatCouponBenefit(coupon), "10% off your first order, up to ৳50");
  assert.equal(formatCouponBenefitPhrase(coupon), "10% off your first order, up to ৳50");
  assert.equal(formatCouponBenefit({ kind: "percent", value: 10, maxDiscount: 50 }), "10% off, up to ৳50");
  assert.equal(formatCouponBenefitPhrase({ kind: "percent", value: 10, maxDiscount: 50 }), "10% off your order, up to ৳50");
  assert.equal(formatCouponBenefit({ kind: "percent", value: 10, firstOrderOnly: true }), "10% off your first order");
  /* Nothing changes for a coupon with neither. */
  assert.equal(formatCouponBenefit({ kind: "percent", value: 10 }), "10% off");
  assert.equal(formatCouponBenefit({ kind: "flat", value: 100, maxDiscount: 50 }), "৳100 off");
});

test("the database's first-order and cap fields reach the shopper's offer", () => {
  const check = toCouponCheck(
    { status: "ok", code: "ADHEL2026", kind: "percent", value: 10, discount: 0, min_subtotal: 0, ends_at: null, max_discount: 50, first_order_only: true },
    "adhel2026",
  );
  assert.equal(check.maxDiscount, 50);
  assert.equal(check.firstOrderOnly, true);
  assert.equal(toPromoCouponOffer(check).benefit, "10% off your first order, up to ৳50");
  const plain = toCouponCheck({ status: "ok", code: "X", kind: "percent", value: 10 }, "x");
  assert.equal(plain.maxDiscount, null);
  assert.equal(plain.firstOrderOnly, false);
  assert.match(couponStatusMessage("not_first_order"), /first order only/);
  assert.equal(toCouponCheck({ status: "not_first_order", discount: 40 }, "x").discount, 0);
});

test("the staff form refuses a cap that makes no sense", () => {
  assert.deepEqual(validateCouponInput(coupon({ maxDiscount: 50, firstOrderOnly: true })), {});
  assert.match(validateCouponInput(coupon({ maxDiscount: 0 })).maxDiscount, /more than zero/);
  assert.match(validateCouponInput(coupon({ maxDiscount: -5 })).maxDiscount, /more than zero/);
  assert.match(
    validateCouponInput(coupon({ kind: "flat", value: 100, maxDiscount: 50 })).maxDiscount,
    /percentage coupon/,
  );
});

test("first-order-only and max_discount are enforced by the database, at check and at order", async () => {
  const sql = await readFile(
    new URL("../supabase/migrations/20260929000100_coupon_first_order_and_max_discount.sql", import.meta.url),
    "utf8",
  );
  assert.match(sql, /add column if not exists first_order_only boolean not null default false/);
  assert.match(sql, /add column if not exists max_discount numeric\(14, 2\)/);
  assert.match(sql, /max_discount is null or \(kind = 'percent' and max_discount > 0\)/);
  /* Cancelled and draft orders do not count as a first order having happened. */
  assert.match(sql, /o\.status not in \('cancelled', 'draft'\)/);
  /* Matched on the signed-in account and on the phone's last ten digits. */
  assert.match(sql, /o\.customer_id = v_customer_id/);
  assert.match(sql, /right\(v_digits, 10\)/);
  /* The cap applies to percentages, before the basket ceiling. */
  assert.match(sql, /least\(v_raw, v_coupon\.max_discount\)/);
  assert.match(sql, /v_discount := least\(p_subtotal, v_raw\)/);
  /* place_order checks with the phone, and re-checks excluding its own order. */
  assert.match(sql, /private\.coupon_check\(v_coupon, null, phone, null\)/);
  assert.match(sql, /phone,\s+v_order_id\s+\)/);
  assert.match(sql, /when 'not_first_order' then/);
  /* The row lock and use-limit guard from checkout hardening survive. */
  assert.match(sql, /from public\.coupons where code = v_coupon for update/);
  assert.match(sql, /and \(max_uses is null or times_used < max_uses\)/);
  assert.match(sql, /not coalesce\(\(v_result ->> 'idempotent'\)::boolean, false\)/);
  /* Old signatures are dropped, not left as overloads. */
  assert.match(sql, /drop function if exists public\.check_coupon\(text, numeric\)/);
  assert.match(sql, /drop function if exists private\.coupon_check\(text, numeric\)/);
});
