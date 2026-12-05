import assert from "node:assert/strict";
import test from "node:test";
import {
  calculateCommerceTotals,
  defaultDeliverySettings,
  formatBdt,
  qualifiesForFreeDelivery,
  roundBdt,
} from "../lib/commerce-totals.ts";

/* The subject is the rounding boundary, not the price. Written against
   explicit settings, with the offer switched on, so it keeps testing the
   boundary after the shop changes its charges from the staff portal. */
test("fractional quantities are rounded before the free-delivery decision", () => {
  const settings = {
    deliveryFee: 80,
    freeDeliveryThreshold: 1500,
    freeDeliveryEnabled: true,
  };
  assert.deepEqual(
    calculateCommerceTotals([{ price: 1, quantity: 1499.996 }], settings),
    { subtotal: 1500, discount: 0, deliveryFee: 0, total: 1500 },
  );
  assert.deepEqual(
    calculateCommerceTotals([{ price: 1, quantity: 1499.994 }], settings),
    { subtotal: 1499.99, discount: 0, deliveryFee: 80, total: 1579.99 },
  );
});

/* What the shop opens on, and what every surface falls back to when the live
   delivery row cannot be read. private.delivery_fee_for carries the same
   figures and the same switch, so a change here without a matching migration
   is a real disagreement. */
test("the fallback delivery policy is 60 taka on every order, free delivery off", () => {
  assert.deepEqual(defaultDeliverySettings, {
    deliveryFee: 60,
    freeDeliveryThreshold: 0,
    freeDeliveryEnabled: false,
  });
  assert.equal(
    calculateCommerceTotals([{ price: 999, quantity: 1 }]).deliveryFee,
    60,
  );
  /* The threshold decides nothing while the switch is off. */
  assert.equal(
    calculateCommerceTotals([{ price: 1000, quantity: 1 }]).deliveryFee,
    60,
  );
  assert.equal(
    calculateCommerceTotals([{ price: 5000, quantity: 3 }]).deliveryFee,
    60,
  );
  /* An empty basket is free because there is nothing to deliver. */
  assert.equal(calculateCommerceTotals([]).deliveryFee, 0);
});

test("the threshold only waives the charge while the offer is switched on", () => {
  const off = { deliveryFee: 60, freeDeliveryThreshold: 1000, freeDeliveryEnabled: false };
  const on = { ...off, freeDeliveryEnabled: true };
  const lines = [{ price: 1000, quantity: 1 }];
  assert.equal(calculateCommerceTotals(lines, off).deliveryFee, 60);
  assert.equal(calculateCommerceTotals(lines, on).deliveryFee, 0);
  assert.equal(qualifiesForFreeDelivery(0, off), true);
  assert.equal(qualifiesForFreeDelivery(999.99, on), false);
  assert.equal(qualifiesForFreeDelivery(1000, on), true);
  /* A switch that never arrived is off, never on. */
  assert.equal(
    calculateCommerceTotals(lines, { deliveryFee: 60, freeDeliveryThreshold: 1000 })
      .deliveryFee,
    60,
  );
});

test("BDT values never expose floating-point noise", () => {
  assert.equal(roundBdt(0.1 + 0.2), 0.3);
  assert.equal(formatBdt(1234.5), "৳1,234.5");
});
