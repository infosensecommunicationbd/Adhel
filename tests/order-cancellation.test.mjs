import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCancellationNote,
  cancellationCommentMax,
  cancellationReasonFrom,
  cancellationReasons,
} from "../lib/order-cancellation.ts";

test("a picked reason reads as a customer-facing sentence, with the comment appended", () => {
  assert.deepEqual(buildCancellationNote("out_of_stock", ""), {
    note: "One or more items in this order are out of stock",
  });
  assert.deepEqual(buildCancellationNote("out_of_stock", "  Fresh milk   arrives\nSunday "), {
    note: "One or more items in this order are out of stock — Fresh milk arrives Sunday",
  });
});

test("other needs a comment, and the comment is the whole note", () => {
  assert.equal(buildCancellationNote("other", "   ").error, "Say why the order is being cancelled.");
  assert.deepEqual(buildCancellationNote("other", "Shop closed for Eid"), { note: "Shop closed for Eid" });
});

test("an unknown reason or an overlong comment is refused", () => {
  assert.match(buildCancellationNote("nope", "x").error, /Choose a reason/);
  assert.match(
    buildCancellationNote("payment", "x".repeat(cancellationCommentMax + 1)).error,
    /under 300 characters/,
  );
  assert.ok(buildCancellationNote("payment", "x".repeat(cancellationCommentMax)).note);
});

test("every reason has a distinct id and a label staff can read", () => {
  const ids = new Set(cancellationReasons.map((reason) => reason.id));
  assert.equal(ids.size, cancellationReasons.length);
  for (const reason of cancellationReasons) assert.ok(reason.label.length > 3);
  assert.equal(cancellationReasons.at(-1).id, "other");
});

test("the customer sees the latest cancellation note, or nothing", () => {
  assert.equal(cancellationReasonFrom([]), null);
  assert.equal(
    cancellationReasonFrom([
      { status: "pending_payment", note: "Cash on delivery selected" },
      { status: "cancelled", note: "Out of stock" },
      { status: "cancelled", note: "  Payment not received  " },
    ]),
    "Payment not received",
  );
  assert.equal(cancellationReasonFrom([{ status: "cancelled", note: null }]), null);
});
