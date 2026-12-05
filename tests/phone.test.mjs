import assert from "node:assert/strict";
import test from "node:test";
import {
  bdMobileTelLink,
  bdMobileWhatsAppLink,
  formatBdMobile,
  normalizeBdMobile,
  validateBdMobile,
} from "../lib/phone.ts";

test("a mobile number is stored as eleven digits however it was typed", () => {
  for (const typed of [
    "01712345678",
    "+880 1712-345678",
    "8801712345678",
    "+8801712345678",
    " 01712 345 678 ",
  ]) {
    assert.equal(normalizeBdMobile(typed), "01712345678", typed);
  }
});

test("landlines, short numbers and foreign numbers are refused", () => {
  for (const typed of ["029999999", "0171234567", "017123456789", "+1 415 555 0100", "01212345678", ""]) {
    assert.equal(normalizeBdMobile(typed), null, typed);
  }
});

test("the field message asks for a number, then for a Bangladeshi one", () => {
  assert.match(validateBdMobile("   ") ?? "", /mobile number/);
  assert.match(validateBdMobile("12345") ?? "", /Bangladeshi mobile number/);
  assert.equal(validateBdMobile("01712345678"), null);
});

test("display, call and WhatsApp forms come from the same number", () => {
  assert.equal(formatBdMobile("+8801712345678"), "01712 345678");
  assert.equal(formatBdMobile("walk-in"), "walk-in");
  assert.equal(bdMobileTelLink("01712345678"), "tel:+8801712345678");
  assert.equal(bdMobileWhatsAppLink("01712-345678"), "https://wa.me/8801712345678");
  assert.equal(bdMobileTelLink("not a number"), null);
});
