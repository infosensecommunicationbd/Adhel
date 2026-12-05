import assert from "node:assert/strict";
import test from "node:test";
import {
  addCustomerOrderNotice,
  catchUpCustomerOrderNotices,
  clearCustomerOrderNotices,
  customerNoticeHeadline,
  customerOrderNoticeStorageKey,
  customerOrderNoticesMax,
  describeCustomerOrderNotice,
  emptyCustomerOrderNoticeStore,
  isNotifiableStatusEvent,
  markCustomerOrderNoticesRead,
  noticeFromStatusEvent,
  parseCustomerOrderNoticeStore,
  relativeCustomerNoticeTime,
  statusEventFromRow,
  unreadCustomerOrderNoticeCount,
} from "../lib/customer-order-notices.ts";

const minute = 60 * 1000;
const now = Date.parse("2026-09-06T12:00:00Z");
const iso = (offsetMinutes) => new Date(now + offsetMinutes * minute).toISOString();

const shopper = "user-shopper";
const staff = "user-staff";
const orders = new Map([
  ["o-1", "ORD-2026-010050"],
  ["o-2", "ORD-2026-010051"],
]);

const row = (changes = {}) => ({
  id: "ev-1",
  order_id: "o-1",
  status: "processing",
  note: null,
  actor_id: staff,
  created_at: iso(-1),
  ...changes,
});

const notice = (changes = {}) =>
  noticeFromStatusEvent(statusEventFromRow(row(changes)), orders);

test("the storage key is the customer's own, not the staff bell's", () => {
  assert.equal(customerOrderNoticeStorageKey, "adhel-customer-order-notices");
});

test("a realtime status event becomes an unread notice; junk does not", () => {
  assert.deepEqual(notice(), {
    id: "ev-1",
    orderId: "o-1",
    orderNumber: "ORD-2026-010050",
    status: "processing",
    note: null,
    at: iso(-1),
    readAt: null,
  });
  assert.equal(statusEventFromRow(null), null);
  assert.equal(statusEventFromRow({ id: "x" }), null);
  assert.equal(statusEventFromRow(row({ created_at: "not a date" })), null);
  /* Realtime hands timestamps over without a zone suffix sometimes; the
     notice always keeps a proper ISO instant. */
  const local = statusEventFromRow(row({ created_at: "2026-09-06T11:59:00+00:00" }));
  assert.equal(local.created_at, iso(-1));
});

test("an event for an order the shopper does not have makes no notice", () => {
  assert.equal(notice({ order_id: "o-999" }), null);
  assert.equal(notice({ status: "draft" }), null);
  assert.equal(notice({ status: "made-up" }), null);
});

test("the shopper's own actions are not news; staff and system changes are", () => {
  const own = statusEventFromRow(row({ actor_id: shopper, status: "cancelled" }));
  assert.equal(isNotifiableStatusEvent(own, shopper), false);
  const byStaff = statusEventFromRow(row());
  assert.equal(isNotifiableStatusEvent(byStaff, shopper), true);
  const bySystem = statusEventFromRow(row({ actor_id: null }));
  assert.equal(isNotifiableStatusEvent(bySystem, shopper), true);
  const draft = statusEventFromRow(row({ status: "draft" }));
  assert.equal(isNotifiableStatusEvent(draft, shopper), false);
});

test("a repeat of the same event never doubles", () => {
  const first = addCustomerOrderNotice(emptyCustomerOrderNoticeStore, notice());
  assert.equal(first.added, true);
  assert.equal(unreadCustomerOrderNoticeCount(first.store), 1);
  assert.equal(first.store.seenUntil, iso(-1));

  const again = addCustomerOrderNotice(first.store, notice());
  assert.equal(again.added, false);
  assert.equal(again.store, first.store);
});

test("two changes on one order are two notices, newest first", () => {
  let store = addCustomerOrderNotice(emptyCustomerOrderNoticeStore, notice()).store;
  store = addCustomerOrderNotice(
    store,
    notice({ id: "ev-2", status: "fulfilled", created_at: iso(0) }),
  ).store;
  assert.equal(store.notices.length, 2);
  assert.equal(store.notices[0].id, "ev-2");
  assert.equal(store.seenUntil, iso(0));
});

test("the list stays newest first and capped", () => {
  let store = emptyCustomerOrderNoticeStore;
  for (let index = 0; index < customerOrderNoticesMax + 5; index += 1) {
    store = addCustomerOrderNotice(
      store,
      notice({ id: `ev-${index}`, created_at: iso(-index) }),
    ).store;
  }
  assert.equal(store.notices.length, customerOrderNoticesMax);
  assert.equal(store.notices[0].id, "ev-0");
  assert.equal(store.notices.at(-1).id, `ev-${customerOrderNoticesMax - 1}`);
});

test("a first-ever run announces nothing and only sets the watermark", () => {
  const result = catchUpCustomerOrderNotices(
    emptyCustomerOrderNoticeStore,
    [notice()],
    iso(0),
  );
  assert.deepEqual(result.added, []);
  assert.equal(result.store.seenUntil, iso(0));
  assert.equal(result.store.notices.length, 0);
});

test("a later run announces only what is newer than the watermark", () => {
  const seen = { seenUntil: iso(-10), notices: [] };
  const result = catchUpCustomerOrderNotices(
    seen,
    [
      notice({ id: "old", created_at: iso(-30) }),
      notice({ id: "edge", created_at: iso(-10) }),
      notice({ id: "new-1", created_at: iso(-5) }),
      notice({ id: "new-2", order_id: "o-2", status: "cancelled", created_at: iso(-2) }),
    ],
    iso(0),
  );
  assert.deepEqual(
    result.added.map((entry) => entry.id),
    ["new-2", "new-1"],
  );
  assert.equal(result.store.seenUntil, iso(0));
  assert.equal(unreadCustomerOrderNoticeCount(result.store), 2);

  /* Running again with the same rows changes nothing. */
  const repeat = catchUpCustomerOrderNotices(result.store, [notice({ id: "new-1", created_at: iso(-5) })], iso(1));
  assert.deepEqual(repeat.added, []);
  assert.equal(repeat.store.notices.length, 2);
});

test("marking read and clearing", () => {
  let store = addCustomerOrderNotice(emptyCustomerOrderNoticeStore, notice()).store;
  store = addCustomerOrderNotice(
    store,
    notice({ id: "ev-2", created_at: iso(0) }),
  ).store;
  const one = markCustomerOrderNoticesRead(store, ["ev-1"], iso(1));
  assert.equal(unreadCustomerOrderNoticeCount(one), 1);
  assert.equal(one.notices.find((entry) => entry.id === "ev-1").readAt, iso(1));
  const all = markCustomerOrderNoticesRead(one, "all", iso(2));
  assert.equal(unreadCustomerOrderNoticeCount(all), 0);
  /* Nothing left to mark: the same store comes back, so nothing re-renders. */
  assert.equal(markCustomerOrderNoticesRead(all, "all", iso(3)), all);

  const cleared = clearCustomerOrderNotices(all);
  assert.equal(cleared.notices.length, 0);
  /* Clearing the list keeps the watermark: the next sweep must not replay
     what was just cleared. */
  assert.equal(cleared.seenUntil, all.seenUntil);
  assert.equal(clearCustomerOrderNotices(cleared), cleared);
});

test("the store survives a round trip and shrugs off garbage", () => {
  const store = addCustomerOrderNotice(
    emptyCustomerOrderNoticeStore,
    notice({ status: "cancelled", note: "  Out of stock  " }),
  ).store;
  assert.equal(store.notices[0].note, "Out of stock");
  const parsed = parseCustomerOrderNoticeStore(JSON.stringify(store));
  assert.deepEqual(parsed, store);

  assert.deepEqual(parseCustomerOrderNoticeStore(null), emptyCustomerOrderNoticeStore);
  assert.deepEqual(parseCustomerOrderNoticeStore("{not json"), emptyCustomerOrderNoticeStore);
  assert.deepEqual(parseCustomerOrderNoticeStore("[]"), emptyCustomerOrderNoticeStore);
  const partly = parseCustomerOrderNoticeStore(
    JSON.stringify({
      seenUntil: "nope",
      notices: [store.notices[0], { id: "bad" }, { ...store.notices[0], id: "x", status: "draft" }],
    }),
  );
  assert.equal(partly.seenUntil, null);
  assert.equal(partly.notices.length, 1);
});

test("the wording per status is the customer's, and a cancellation shows its reason", () => {
  assert.equal(customerNoticeHeadline("pending_payment"), "Order received");
  assert.equal(customerNoticeHeadline("paid"), "Payment confirmed");
  assert.equal(customerNoticeHeadline("processing"), "Your order is being prepared");
  assert.equal(customerNoticeHeadline("fulfilled"), "Delivered / handed over");
  assert.equal(customerNoticeHeadline("cancelled"), "Your order was cancelled");

  const cancelled = describeCustomerOrderNotice(
    notice({ status: "cancelled", note: "The item is out of stock today" }),
  );
  assert.equal(cancelled.title, "Your order was cancelled — ORD-2026-010050");
  assert.equal(cancelled.body, "Reason: The item is out of stock today");

  const noReason = describeCustomerOrderNotice(notice({ status: "cancelled" }));
  assert.match(noReason.body, /Contact us/);

  const prepared = describeCustomerOrderNotice(notice());
  assert.equal(prepared.title, "Your order is being prepared — ORD-2026-010050");
  assert.match(prepared.body, /ORD-2026-010050/);
});

test("relative time reads naturally and never counts days", () => {
  assert.equal(relativeCustomerNoticeTime(iso(0), now), "just now");
  assert.equal(relativeCustomerNoticeTime(iso(-3), now), "3 min ago");
  assert.equal(relativeCustomerNoticeTime(iso(-120), now), "2 h ago");
  assert.match(relativeCustomerNoticeTime(iso(-60 * 50), now), /\d+ \w{3}/);
  assert.equal(relativeCustomerNoticeTime("garbage", now), "");
});
