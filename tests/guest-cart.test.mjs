import assert from "node:assert/strict";
import test from "node:test";
import {
  guestCartStorageKey,
  parseGuestCart,
  planGuestCartMerge,
  serializeGuestCart,
  setGuestCartLine,
} from "../lib/guest-cart.ts";

/* The key is what a browser that shopped before an upgrade still holds; a
   rename here silently empties every open guest basket. */
test("the guest basket lives under one stable storage key", () => {
  assert.equal(guestCartStorageKey, "adhel-guest-cart-v1");
});

test("parsing tolerates whatever storage hands back", () => {
  assert.deepEqual(parseGuestCart(null), []);
  assert.deepEqual(parseGuestCart(""), []);
  assert.deepEqual(parseGuestCart("not json"), []);
  assert.deepEqual(parseGuestCart('{"sku":"A","quantity":1}'), []);
  assert.deepEqual(parseGuestCart("null"), []);
  assert.deepEqual(
    parseGuestCart(
      JSON.stringify([
        null,
        "string entry",
        { sku: "RICE-1KG", quantity: 2 },
        { sku: "", quantity: 1 },
        { sku: 42, quantity: 1 },
        { sku: "NEG", quantity: -1 },
        { sku: "ZERO", quantity: 0 },
        { sku: "NAN", quantity: Number.NaN },
        { sku: "STRING", quantity: "3" },
        { sku: "MISSING" },
      ]),
    ),
    [{ sku: "RICE-1KG", quantity: 2 }],
  );
});

/* Two writes for one SKU can land in storage from two tabs; the later one is
   the shopper's latest intent. SKUs differing only in case are two products
   as far as the catalog is concerned. */
test("parsing dedupes SKUs case-sensitively, keeping the last quantity", () => {
  assert.deepEqual(
    parseGuestCart(
      JSON.stringify([
        { sku: "a", quantity: 1 },
        { sku: "A", quantity: 5 },
        { sku: "b", quantity: 2 },
        { sku: "a", quantity: 3 },
      ]),
    ),
    [
      { sku: "a", quantity: 3 },
      { sku: "A", quantity: 5 },
      { sku: "b", quantity: 2 },
    ],
  );
});

test("serialize and parse round-trip, dropping anything unusable", () => {
  const lines = [
    { sku: "A", quantity: 1.5 },
    { sku: "B", quantity: 0 },
    { sku: "C", quantity: 2 },
  ];
  assert.deepEqual(parseGuestCart(serializeGuestCart(lines)), [
    { sku: "A", quantity: 1.5 },
    { sku: "C", quantity: 2 },
  ]);
  assert.equal(serializeGuestCart([]), "[]");
});

test("setting a line appends, replaces, or removes without mutating", () => {
  const start = [{ sku: "A", quantity: 1 }];
  const added = setGuestCartLine(start, "B", 2);
  assert.deepEqual(added, [
    { sku: "A", quantity: 1 },
    { sku: "B", quantity: 2 },
  ]);
  assert.deepEqual(start, [{ sku: "A", quantity: 1 }]);

  assert.deepEqual(setGuestCartLine(added, "A", 4), [
    { sku: "A", quantity: 4 },
    { sku: "B", quantity: 2 },
  ]);
  assert.deepEqual(setGuestCartLine(added, "A", 0), [{ sku: "B", quantity: 2 }]);
  assert.deepEqual(setGuestCartLine(added, "B", -3), [{ sku: "A", quantity: 1 }]);
  assert.deepEqual(setGuestCartLine(added, "B", Number.NaN), [
    { sku: "A", quantity: 1 },
  ]);
  assert.deepEqual(setGuestCartLine([], "Z", 0), []);
});

test("merge takes the larger of server and guest, clamped to the limit", () => {
  const writes = planGuestCartMerge(
    [
      { sku: "SERVER-ONLY", quantity: 3 },
      { sku: "BOTH-SERVER-BIGGER", quantity: 5 },
      { sku: "BOTH-GUEST-BIGGER", quantity: 1 },
      { sku: "OVER-LIMIT", quantity: 2 },
    ],
    [
      { sku: "BOTH-SERVER-BIGGER", quantity: 2 },
      { sku: "BOTH-GUEST-BIGGER", quantity: 4 },
      { sku: "GUEST-ONLY", quantity: 2 },
      { sku: "OVER-LIMIT", quantity: 50 },
    ],
    (sku) => (sku === "OVER-LIMIT" ? 10 : 999),
  );
  assert.deepEqual(writes, [
    { sku: "BOTH-GUEST-BIGGER", quantity: 4 },
    { sku: "GUEST-ONLY", quantity: 2 },
    { sku: "OVER-LIMIT", quantity: 10 },
  ]);
});

/* A server line that already exceeds today's stock is brought down when the
   guest touches the same SKU: the limit is live stock, not the old quantity. */
test("merge clamps a server quantity that no longer fits the limit", () => {
  assert.deepEqual(
    planGuestCartMerge(
      [{ sku: "A", quantity: 10 }],
      [{ sku: "A", quantity: 3 }],
      () => 5,
    ),
    [{ sku: "A", quantity: 5 }],
  );
});

test("merge skips SKUs with no limit and lines already in place", () => {
  assert.deepEqual(
    planGuestCartMerge(
      [{ sku: "SAME", quantity: 2 }],
      [
        { sku: "SAME", quantity: 2 },
        { sku: "SAME", quantity: 1 },
        { sku: "GONE", quantity: 3 },
        { sku: "OUT-OF-STOCK", quantity: 1 },
        { sku: "BAD-LIMIT", quantity: 1 },
        { sku: "ZERO-GUEST", quantity: 0 },
      ],
      (sku) => {
        if (sku === "GONE") return 0;
        if (sku === "OUT-OF-STOCK") return -1;
        if (sku === "BAD-LIMIT") return Number.NaN;
        return 999;
      },
    ),
    [],
  );
});

/* Running the plan twice against the result of the first must produce no
   writes: the merge is what runs when auth events repeat. */
test("a merge applied once leaves nothing to do the second time", () => {
  const server = [{ sku: "A", quantity: 1 }];
  const guest = [
    { sku: "A", quantity: 3 },
    { sku: "B", quantity: 2 },
  ];
  const first = planGuestCartMerge(server, guest, () => 999);
  const after = new Map(server.map((line) => [line.sku, line.quantity]));
  for (const write of first) after.set(write.sku, write.quantity);
  assert.deepEqual(
    planGuestCartMerge(
      Array.from(after, ([sku, quantity]) => ({ sku, quantity })),
      guest,
      () => 999,
    ),
    [],
  );
});
