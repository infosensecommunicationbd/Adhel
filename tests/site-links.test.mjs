import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  activeSocialLinks,
  defaultSiteLinks,
  enabledPaymentMethods,
  normalizeSocialUrl,
  paymentMethods,
  socialNetworks,
  toSiteLinks,
  validateSiteLinks,
} from "../lib/supabase/site-links.ts";

test("an empty or foreign document maps to the defaults", () => {
  assert.deepEqual(toSiteLinks({}), defaultSiteLinks);
  assert.deepEqual(toSiteLinks(null), defaultSiteLinks);
  assert.deepEqual(toSiteLinks({ social: "nope", payments: 3, extra: true }), defaultSiteLinks);
  assert.equal(defaultSiteLinks.payments.cashOnDelivery, true);
  assert.equal(defaultSiteLinks.payments.bkash, true);
  assert.equal(activeSocialLinks(defaultSiteLinks).length, 0);
});

test("known keys are kept, trimmed, and capped; unknown ones dropped", () => {
  const links = toSiteLinks({
    social: { facebook: "  https://facebook.com/adhelmart  ", myspace: "x", tiktok: 42 },
    payments: { nagad: true, card: "yes", cashOnDelivery: false },
  });
  assert.equal(links.social.facebook, "https://facebook.com/adhelmart");
  assert.equal(links.social.tiktok, "");
  assert.equal("myspace" in links.social, false);
  assert.equal(links.payments.nagad, true);
  assert.equal(links.payments.card, false);
  assert.equal(links.payments.cashOnDelivery, false);
  assert.equal(toSiteLinks({ social: { x: "a".repeat(500) } }).social.x.length, 200);
});

test("a handle or bare domain becomes an https address", () => {
  assert.equal(normalizeSocialUrl("  instagram.com/adhelmart "), "https://instagram.com/adhelmart");
  assert.equal(normalizeSocialUrl("https://x.com/adhel"), "https://x.com/adhel");
  assert.equal(normalizeSocialUrl("http://fb.com/adhel"), "http://fb.com/adhel");
  assert.equal(normalizeSocialUrl("   "), "");
});

test("each social link must point at its own network", () => {
  const good = toSiteLinks({
    social: {
      facebook: "https://www.facebook.com/adhelmart",
      instagram: "https://instagram.com/adhelmart",
      tiktok: "https://www.tiktok.com/@adhelmart",
      youtube: "https://youtu.be/abc",
      x: "https://twitter.com/adhel",
      pinterest: "https://pin.it/xyz",
      linkedin: "https://bd.linkedin.com/company/adhel",
    },
  });
  assert.deepEqual(validateSiteLinks(good), {});
  assert.equal(activeSocialLinks(good).length, socialNetworks.length);

  const bad = toSiteLinks({
    social: { facebook: "https://instagram.com/adhel", tiktok: "not a url", x: "ftp://x.com/a" },
  });
  const errors = validateSiteLinks(bad);
  assert.match(errors["social.facebook"], /Facebook link/);
  assert.match(errors["social.tiktok"], /TikTok link/);
  assert.match(errors["social.x"], /X \(Twitter\) link/);
  assert.equal(errors["social.instagram"], undefined);

  /* A lookalike host does not pass. */
  assert.match(
    validateSiteLinks(toSiteLinks({ social: { facebook: "https://facebook.com.evil.example/x" } }))["social.facebook"],
    /Facebook/,
  );
});

test("at least one payment method must stay ticked", () => {
  const none = toSiteLinks({ payments: { cashOnDelivery: false, bkash: false } });
  assert.match(validateSiteLinks(none).payments, /at least one/);
  assert.equal(enabledPaymentMethods(none).length, 0);
  assert.deepEqual(
    enabledPaymentMethods(defaultSiteLinks).map((method) => method.id),
    ["cashOnDelivery", "bkash"],
  );
  assert.equal(paymentMethods.length, 6);
});

test("the migration updates the singleton by id, not with a bare UPDATE", async () => {
  const sql = await readFile(new URL("../supabase/migrations/20260906001000_site_links.sql", import.meta.url), "utf8");
  assert.match(sql, /update public\.site_links set content = p_content where id = v_id/);
  assert.match(sql, /grant execute on function public\.get_site_links\(\) to anon, authenticated/);
  assert.doesNotMatch(sql, /grant execute on function public\.save_site_links\(jsonb\) to anon/);
});
