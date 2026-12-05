import assert from "node:assert/strict";
import test from "node:test";

import { loadAllPages } from "../lib/supabase/pagination.ts";

test("loads every PostgREST page without treating the row cap as the total", async () => {
  const source = Array.from({ length: 1_023 }, (_, index) => index);
  const ranges = [];
  const rows = await loadAllPages(
    "Rows",
    async (from, to) => {
      ranges.push([from, to]);
      return { data: source.slice(from, to + 1), error: null };
    },
    500,
  );

  assert.deepEqual(rows, source);
  assert.deepEqual(ranges, [
    [0, 499],
    [500, 999],
    [1000, 1499],
  ]);
});

test("reports the failing dataset instead of returning a partial page", async () => {
  await assert.rejects(
    () =>
      loadAllPages("Customers", async () => ({
        data: null,
        error: { message: "permission denied" },
      })),
    /Customers: permission denied/,
  );
});
