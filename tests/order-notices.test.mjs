import assert from "node:assert/strict";
import test from "node:test";
import {
  addOrderNotice,
  catchUpOrderNotices,
  clearOrderNotices,
  describeOrderNotice,
  emptyOrderNoticeStore,
  markOrderNoticesRead,
  noticeFromOrderRow,
  orderNoticesMax,
  parseOrderNoticeStore,
  relativeOrderTime,
  unreadOrderNoticeCount,
} from "../lib/order-notices.ts";

const minute = 60 * 1000;
const now = Date.parse("2026-09-05T12:00:00Z");
const iso = (offsetMinutes) => new Date(now + offsetMinutes * minute).toISOString();

const row = (changes = {}) => ({
  id: "o-1",
  order_number: "ORD-2026-010050",
  total: "1250.00",
  created_at: iso(-1),
  order_source: "storefront",
  ...changes,
});

test("a realtime order row becomes an unread notice; junk does not", () => {
  const notice = noticeFromOrderRow(row());
  assert.deepEqual(notice, {
    id: "o-1",
    orderNumber: "ORD-2026-010050",
    total: 1250,
    placedAt: iso(-1),
    source: "storefront",
    readAt: null,
  });
  assert.equal(noticeFromOrderRow(null), null);
  assert.equal(noticeFromOrderRow({ id: "x" }), null);
  assert.equal(noticeFromOrderRow(row({ created_at: "not a date" })), null);
  assert.equal(noticeFromOrderRow(row({ total: "abc" })).total, 0);
});

test("counter sales never ring the bell and a repeat never doubles", () => {
  const staff = noticeFromOrderRow(row({ order_source: "staff" }));
  assert.equal(addOrderNotice(emptyOrderNoticeStore, staff).added, false);

  const first = addOrderNotice(emptyOrderNoticeStore, noticeFromOrderRow(row()));
  assert.equal(first.added, true);
  assert.equal(unreadOrderNoticeCount(first.store), 1);
  assert.equal(first.store.seenUntil, iso(-1));

  const again = addOrderNotice(first.store, noticeFromOrderRow(row()));
  assert.equal(again.added, false);
  assert.equal(again.store, first.store);
});

test("the list stays newest first and capped", () => {
  let store = emptyOrderNoticeStore;
  for (let index = 0; index < orderNoticesMax + 5; index += 1) {
    store = addOrderNotice(
      store,
      noticeFromOrderRow(row({ id: `o-${index}`, created_at: iso(-index) })),
    ).store;
  }
  assert.equal(store.notices.length, orderNoticesMax);
  assert.equal(store.notices[0].id, "o-0");
  assert.equal(store.notices.at(-1).id, `o-${orderNoticesMax - 1}`);
});

test("a first-ever run announces nothing and only sets the watermark", () => {
  const result = catchUpOrderNotices(
    emptyOrderNoticeStore,
    [noticeFromOrderRow(row())],
    iso(0),
  );
  assert.deepEqual(result.added, []);
  assert.equal(result.store.seenUntil, iso(0));
  assert.equal(result.store.notices.length, 0);
});

test("catch-up adds only storefront orders newer than the watermark", () => {
  const store = { seenUntil: iso(-30), notices: [] };
  const result = catchUpOrderNotices(
    store,
    [
      noticeFromOrderRow(row({ id: "old", created_at: iso(-45) })),
      noticeFromOrderRow(row({ id: "edge", created_at: iso(-30) })),
      noticeFromOrderRow(row({ id: "new-a", created_at: iso(-20) })),
      noticeFromOrderRow(row({ id: "counter", created_at: iso(-10), order_source: "staff" })),
      noticeFromOrderRow(row({ id: "new-b", created_at: iso(-5) })),
    ],
    iso(0),
  );
  assert.deepEqual(
    result.added.map((entry) => entry.id),
    ["new-b", "new-a"],
  );
  assert.equal(result.store.seenUntil, iso(0));
  assert.equal(unreadOrderNoticeCount(result.store), 2);

  /* The same rows again: already listed, nothing new. */
  const repeat = catchUpOrderNotices(
    result.store,
    [noticeFromOrderRow(row({ id: "new-b", created_at: iso(-5) }))],
    iso(1),
  );
  assert.deepEqual(repeat.added, []);
});

test("marking read and clearing", () => {
  let store = addOrderNotice(emptyOrderNoticeStore, noticeFromOrderRow(row({ id: "a" }))).store;
  store = addOrderNotice(store, noticeFromOrderRow(row({ id: "b", created_at: iso(-2) }))).store;
  assert.equal(unreadOrderNoticeCount(store), 2);

  const one = markOrderNoticesRead(store, ["b"], iso(0));
  assert.equal(unreadOrderNoticeCount(one), 1);
  assert.equal(one.notices.find((entry) => entry.id === "b").readAt, iso(0));
  assert.equal(markOrderNoticesRead(one, ["b"], iso(1)), one);

  const all = markOrderNoticesRead(one, "all", iso(0));
  assert.equal(unreadOrderNoticeCount(all), 0);
  assert.equal(all.seenUntil, store.seenUntil);

  assert.equal(clearOrderNotices(all).notices.length, 0);
  assert.equal(clearOrderNotices(emptyOrderNoticeStore), emptyOrderNoticeStore);
});

test("the stored document round-trips and survives garbage", () => {
  const store = addOrderNotice(emptyOrderNoticeStore, noticeFromOrderRow(row())).store;
  assert.deepEqual(parseOrderNoticeStore(JSON.stringify(store)), store);
  assert.deepEqual(parseOrderNoticeStore(null), emptyOrderNoticeStore);
  assert.deepEqual(parseOrderNoticeStore("{not json"), emptyOrderNoticeStore);
  assert.deepEqual(parseOrderNoticeStore("[]"), emptyOrderNoticeStore);
  const partial = parseOrderNoticeStore(
    JSON.stringify({ seenUntil: "bogus", notices: [{ id: "x" }, store.notices[0]] }),
  );
  assert.equal(partial.seenUntil, null);
  assert.deepEqual(partial.notices, store.notices);
});

test("the notification wording carries the amount and the customer", () => {
  const notice = noticeFromOrderRow(row());
  const money = (value) => `BDT ${value.toLocaleString("en-US")}`;
  assert.deepEqual(describeOrderNotice(notice, money, "  Rahim  "), {
    title: "New order ORD-2026-010050",
    body: "BDT 1,250 · Rahim · placed on the website",
  });
  assert.equal(
    describeOrderNotice(notice, money, null).body,
    "BDT 1,250 · placed on the website",
  );
});

test("relative times read naturally", () => {
  assert.equal(relativeOrderTime(iso(0), now), "just now");
  assert.equal(relativeOrderTime(iso(-4), now), "4 min ago");
  assert.equal(relativeOrderTime(iso(-180), now), "3 h ago");
  assert.match(relativeOrderTime(iso(-60 * 48), now), /^\d{1,2} \w{3,4}$/);
  assert.equal(relativeOrderTime("nope", now), "");
});
