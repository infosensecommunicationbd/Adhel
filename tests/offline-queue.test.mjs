import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  ownedOutboxEntries,
  resetFailedOutboxEntries,
} from "../lib/offline/store.ts";

const rows = [
  {
    id: 4,
    ownerId: "staff-a",
    kind: "staff_sale",
    payload: {},
    attempts: 0,
    status: "pending",
    createdAt: "2026-08-07T10:04:00Z",
  },
  {
    id: 2,
    ownerId: "staff-b",
    kind: "staff_sale",
    payload: {},
    attempts: 5,
    status: "failed",
    lastError: "Rejected",
    createdAt: "2026-08-07T10:02:00Z",
  },
  {
    id: 3,
    kind: "staff_sale",
    payload: {},
    attempts: 0,
    status: "pending",
    createdAt: "2026-08-07T10:03:00Z",
  },
  {
    id: 1,
    ownerId: "staff-a",
    kind: "staff_sale",
    payload: {},
    attempts: 5,
    status: "failed",
    lastError: "Invalid product",
    createdAt: "2026-08-07T10:01:00Z",
  },
];

test("outbox ownership excludes legacy and other employees' work", () => {
  assert.deepEqual(
    ownedOutboxEntries(rows, "staff-a").map((entry) => entry.id),
    [1, 4],
  );
  assert.throws(
    () => ownedOutboxEntries(rows, "  "),
    /authenticated staff owner/i,
  );
});

test("retry reset only touches failed entries owned by the same employee", () => {
  const [reset] = resetFailedOutboxEntries(rows, "staff-a");
  assert.equal(reset.id, 1);
  assert.equal(reset.status, "pending");
  assert.equal(reset.attempts, 0);
  assert.equal("lastError" in reset, false);
  assert.equal(rows[3].status, "failed");
  assert.equal(rows[1].ownerId, "staff-b");
});

test("offline checkout persists the owned queue and workspace atomically", async () => {
  const [storeSource, portalSource] = await Promise.all([
    readFile(new URL("../lib/offline/store.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/staff-portal/page.tsx", import.meta.url), "utf8"),
  ]);

  assert.match(
    storeSource,
    /transaction\(\["outbox", "kv"\], "readwrite"\)/,
  );
  assert.match(portalSource, /enqueueOutboxWithWorkspace\(/);
  assert.match(portalSource, /listOutbox\(ownerId\)/);
  assert.doesNotMatch(portalSource, /listOutbox\(\)/);
  assert.match(portalSource, /Retry failed/);
});
