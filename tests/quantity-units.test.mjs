import assert from "node:assert/strict";
import test from "node:test";
import {
  clampStoredQuantity,
  compatibleQuantityUnits,
  convertQuantity,
  fromStoredQuantity,
  maxStoredLineQuantity,
  preferredQuantityUnit,
  quantityButtonStep,
  toStoredQuantity,
} from "../lib/quantity-units.ts";

test("weight quantities convert to and from the stored unit", () => {
  assert.equal(toStoredQuantity(304, "g", "kg"), 0.304);
  assert.equal(fromStoredQuantity(0.304, "kg", "g"), 304);
  assert.deepEqual(compatibleQuantityUnits("kilogram"), ["kg", "g"]);
});

test("volume aliases convert litres and millilitres", () => {
  assert.equal(toStoredQuantity(750, "ml", "litre"), 0.75);
  assert.equal(fromStoredQuantity(1.25, "ltr", "ml"), 1250);
  assert.deepEqual(compatibleQuantityUnits("ml"), ["ltr", "ml"]);
});

test("pieces and dozens share the count family", () => {
  assert.equal(toStoredQuantity(18, "piece", "dozen"), 1.5);
  assert.equal(toStoredQuantity(1, "piece", "dozen"), 0.083);
  assert.equal(fromStoredQuantity(0.083, "dozen", "piece"), 1);
  assert.equal(convertQuantity(2, "dozen", "piece"), 24);
  assert.deepEqual(compatibleQuantityUnits("pcs"), ["piece", "dozen"]);
});

test("incompatible unit families are rejected", () => {
  assert.throws(
    () => convertQuantity(1, "kg", "ltr"),
    /kg cannot be converted to ltr/,
  );
});

test("stored quantities stay at three decimals and never exceed stock", () => {
  assert.equal(toStoredQuantity(333.3333, "g", "kg"), 0.333);
  assert.equal(clampStoredQuantity(2.3458, 2.345), 2.345);
  assert.equal(clampStoredQuantity(0.0006, 1), 0.001);
  assert.equal(maxStoredLineQuantity("kg"), 999);
  assert.equal(maxStoredLineQuantity("g"), 999_000);
  assert.equal(maxStoredLineQuantity("ml"), 999_000);
  assert.equal(maxStoredLineQuantity("piece"), 999);
});

test("small major-unit lines default to the easier minor unit", () => {
  assert.equal(preferredQuantityUnit("kg", 0.304), "g");
  assert.equal(preferredQuantityUnit("ltr", 0.5), "ml");
  assert.equal(quantityButtonStep("g", "kg"), 100);
  assert.equal(quantityButtonStep("kg", "kg"), 1);
});
